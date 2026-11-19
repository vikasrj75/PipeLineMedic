import { GoogleGenAI, Type } from '@google/genai';
import type {
  CicdPlatform,
  FailureCategory,
  SeverityLevel,
} from '../../src/types/investigation.ts';
import type { IsolatedLogBlock } from './logParser.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is missing. Please configure GEMINI_API_KEY in the Settings > Secrets panel.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export class GeminiUpstreamError extends Error {
  statusCode: number;
  retryAfterSeconds?: number;
  isQuotaExhausted: boolean;

  constructor(
    message: string,
    options: { statusCode: number; retryAfterSeconds?: number; isQuotaExhausted?: boolean }
  ) {
    super(message);
    this.name = 'GeminiUpstreamError';
    this.statusCode = options.statusCode;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.isQuotaExhausted = Boolean(options.isQuotaExhausted);
  }
}

function extractRetryAfterSeconds(rawMessage: string): number | undefined {
  const retryDelayMatch = rawMessage.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (retryDelayMatch) {
    return Math.ceil(Number(retryDelayMatch[1]));
  }
  const retryInMatch = rawMessage.match(/retry(?:\s+after|\s+in)\s+(\d+(?:\.\d+)?)\s*s/i);
  if (retryInMatch) {
    return Math.ceil(Number(retryInMatch[1]));
  }
  return undefined;
}

function isHardQuotaExhaustion(rawMessage: string): boolean {
  return /GenerateRequestsPerDay|PerDay|limit:\s*0|daily limit|quota exceeded/i.test(rawMessage);
}

function formatGeminiError(err: unknown): Error {
  if (err instanceof GeminiUpstreamError) {
    return err;
  }

  const rawMessage = err instanceof Error ? err.message : String(err);

  if (/GEMINI_API_KEY is missing/i.test(rawMessage)) {
    return new GeminiUpstreamError(rawMessage, { statusCode: 500 });
  }

  if (/PERMISSION_DENIED|API_KEY_INVALID|403|401/i.test(rawMessage)) {
    return new GeminiUpstreamError(
      'Gemini API key was rejected or is invalid. Verify GEMINI_API_KEY in Settings > Secrets.',
      { statusCode: 401 }
    );
  }

  if (/503|UNAVAILABLE|high demand/i.test(rawMessage)) {
    return new GeminiUpstreamError(
      'Gemini AI service is temporarily experiencing high demand (503). Please retry in a few moments.',
      { statusCode: 503, retryAfterSeconds: extractRetryAfterSeconds(rawMessage) ?? 5 }
    );
  }

  if (/429|RESOURCE_EXHAUSTED/i.test(rawMessage)) {
    const retryAfterSeconds = extractRetryAfterSeconds(rawMessage);
    const quotaExhausted = isHardQuotaExhaustion(rawMessage);
    return new GeminiUpstreamError(
      quotaExhausted
        ? 'Gemini API quota exhausted (429). Halting retries until quota resets.'
        : 'Gemini API rate or quota limit reached (429). Please wait briefly and try again.',
      {
        statusCode: 429,
        retryAfterSeconds,
        isQuotaExhausted: quotaExhausted,
      }
    );
  }

  try {
    const parsed = JSON.parse(rawMessage) as { error?: { message?: string; code?: number } };
    if (parsed?.error?.message) {
      return new GeminiUpstreamError(
        `Gemini API error (${parsed.error.code ?? 'upstream'}): ${parsed.error.message}`,
        { statusCode: parsed.error.code ?? 502 }
      );
    }
  } catch {
    // Plain string error
  }

  return new Error(rawMessage);
}

const MAX_RETRY_WAIT_MS = 20_000;

async function withGeminiRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRateLimit = /429|RESOURCE_EXHAUSTED/i.test(msg);
      const isTransient = isRateLimit || /503|UNAVAILABLE|500|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);

      // Immediately halt retries if hard/daily quota is exhausted
      if (isHardQuotaExhaustion(msg) || !isTransient || attempt === maxAttempts) {
        throw formatGeminiError(err);
      }

      const retryAfterSec = extractRetryAfterSeconds(msg);
      if (retryAfterSec && retryAfterSec * 1000 > MAX_RETRY_WAIT_MS) {
        // Retry window exceeds bounded server wait; surface Retry-After immediately
        throw formatGeminiError(err);
      }

      const baseDelay = isRateLimit ? 3000 : 800;
      const expDelay = retryAfterSec
        ? retryAfterSec * 1000
        : baseDelay * Math.pow(2, attempt - 1);
      const jitter = Math.floor(Math.random() * 600);
      const delayMs = Math.min(MAX_RETRY_WAIT_MS, expDelay + jitter);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw formatGeminiError(lastError);
}

export interface GeminiFailureAnalysis {
  failure_category: FailureCategory;
  failure_title: string;
  failed_step: string;
  error_message: string;
  root_cause: string;
  supporting_evidence: string[];
  confidence_score: number;
  severity: SeverityLevel;
  recommended_action: string;
  suggested_fix: string;
  retry_recommended: boolean;
  reasoning: string;
}

export interface HistoricalMatchSummary {
  chromaDocumentId: string;
  similarityScore: number;
  matchSource: 'verified_resolution' | 'prior_incident';
  verified: boolean;
  occurrenceCount?: number;
  matchedTitle: string;
  matchedCategory: string;
  matchedSignature: string;
  matchedRootCause: string;
  matchedResolution: string;
  matchedPlatform: string;
}

export async function generateFailureEmbedding(text: string): Promise<number[]> {
  const ai = getGeminiClient();
  const response = await withGeminiRetry(() =>
    ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: text.slice(0, 8000),
    })
  );

  const values = response.embeddings?.[0]?.values;
  if (!values || values.length === 0) {
    throw new Error('Gemini embedding model returned an empty vector.');
  }
  return values;
}

export async function analyzeFailureWithGemini(params: {
  platform: CicdPlatform;
  filename: string;
  block: IsolatedLogBlock;
  historicalMatches: HistoricalMatchSummary[];
  totalFailuresInRun: number;
  isIncompleteLog?: boolean;
}): Promise<GeminiFailureAnalysis> {
  const ai = getGeminiClient();

  const verifiedMatches = params.historicalMatches.filter((m) => m.verified);
  const unverifiedMatches = params.historicalMatches.filter((m) => !m.verified);

  const verifiedSection =
    verifiedMatches.length > 0
      ? verifiedMatches
          .map(
            (m, i) =>
              `Verified Fix #${i + 1} (${Math.round(m.similarityScore * 100)}% cosine similarity):
- Title: ${m.matchedTitle}
- Category: ${m.matchedCategory}
- Signature: ${m.matchedSignature}
- Root Cause: ${m.matchedRootCause}
- Engineer-Verified Resolution: ${m.matchedResolution}`
          )
          .join('\n\n')
      : 'No verified historical resolutions retrieved (>= similarity threshold).';

  const priorSection =
    unverifiedMatches.length > 0
      ? unverifiedMatches
          .map(
            (m, i) =>
              `Prior Occurrence #${i + 1} (${Math.round(m.similarityScore * 100)}% cosine similarity, seen ${m.occurrenceCount ?? 1}x — UNVERIFIED):
- Title: ${m.matchedTitle}
- Category: ${m.matchedCategory}
- Signature: ${m.matchedSignature}
- Previously Diagnosed Root Cause: ${m.matchedRootCause}
- Resolution Status: Pending human verification (do not present as a proven fix)`
          )
          .join('\n\n')
      : 'No unverified prior incident matches above threshold.';

  const historyContext = `VERIFIED HUMAN RESOLUTIONS:\n${verifiedSection}\n\nSIMILAR PRIOR INCIDENTS (UNVERIFIED RECURRENCES):\n${priorSection}`;

  const stackSection = params.block.stackTrace
    ? `\nEXTRACTED STACK TRACE:\n\`\`\`\n${params.block.stackTrace}\n\`\`\`\n`
    : '';

  const prompt = `Analyze this isolated CI/CD failure block and classify it strictly based on observed evidence.

CONTEXT:
- Original Filename: ${params.filename}
- CI/CD Platform: ${params.platform}
- Failure Sequence: ${params.block.sequenceIndex + 1} of ${params.totalFailuresInRun}
- Detected Stage: ${params.block.failedStage}
- Detected Step: ${params.block.failedStep}
- Job / Runner: ${params.block.jobName}
- Timestamp: ${params.block.timestamp ?? 'Not present in log'}
- Exit Code: ${params.block.exitCode !== null ? params.block.exitCode : 'Not explicitly reported'}
- Repeated Occurrences in Log: ${params.block.occurrenceCount}
- Log Completeness: ${params.isIncompleteLog ? 'Incomplete or truncated mid-execution' : 'Standard or complete run log'}
- Detected File References: ${params.block.fileReferences.join(', ') || 'None detected'}
- Extracted Signature: ${params.block.errorSignature}

ISOLATED LOG EVIDENCE:
\`\`\`
${params.block.extractedBlock}
\`\`\`
${stackSection}
HISTORICAL SIMILAR INCIDENTS (FROM CHROMADB):
${historyContext}

INSTRUCTIONS:
1. Classify into EXACTLY ONE primary category:
   - CODE_DEFECT: application/test syntax errors, type errors, assertion failures, null dereferences, logic bugs
   - FLAKY_TEST: intermittent race conditions, shared lock/state contention, non-deterministic timing flakes in tests
   - DEPENDENCY: package manager conflicts (ERESOLVE, pip, maven, go mod), missing packages, lockfile mismatches, registry 404s
   - INFRASTRUCTURE: runner OOMKilled/exit 137, disk exhaustion (ENOSPC), network/DNS timeouts, cluster/container daemon outages
   - CONFIGURATION: expired credentials/tokens, missing env vars/secrets, invalid YAML/Helm/pipeline config, 401/403 permission denied
2. Never fabricate log lines or file paths not present in the isolated log evidence.
3. If the log evidence is incomplete, cut off, or lacks an explicit failure marker, explicitly state uncertainty in root_cause and reasoning, and assign a lower confidence_score (e.g. 0.25–0.55).
4. CONSERVATIVE RETRY POLICY (CRITICAL):
   - NEVER set retry_recommended to true for deterministic CODE_DEFECT, CONFIGURATION, or DEPENDENCY failures unless the log contains explicit transient upstream 502/503/504 or rate-limit evidence.
   - Only set retry_recommended to true when a controlled rerun is genuinely justified (such as FLAKY_TEST contention/race or transient INFRASTRUCTURE network hiccup).
5. Tailor recommended_action and suggested_fix as human-reviewed guidance:
   - Flaky test -> recommend one controlled rerun plus stabilizing the race/lock.
   - Dependency error -> name the exact package/version conflict and resolution command.
   - Infrastructure error -> recommend investigating runner resources/disk/network availability.
   - Configuration error -> identify the exact missing/expired secret, token, or config key.
   - Code defect -> explain the bug in the referenced file/line and suggest the exact fix.
6. In supporting_evidence, quote 2 to 5 exact verbatim lines from the isolated log block.`;

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'You are PipelineMedic, a senior SRE and CI/CD failure investigation engine. Output strictly factual, structured JSON diagnoses grounded verbatim in the provided log evidence. Follow a conservative retry policy.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            failure_category: {
              type: Type.STRING,
              enum: ['CODE_DEFECT', 'FLAKY_TEST', 'DEPENDENCY', 'INFRASTRUCTURE', 'CONFIGURATION'],
              description: 'Primary failure classification category.',
            },
            failure_title: {
              type: Type.STRING,
              description: 'Concise engineering title summarizing the failure (max 100 chars).',
            },
            failed_step: {
              type: Type.STRING,
              description: 'Specific workflow step or command that failed.',
            },
            error_message: {
              type: Type.STRING,
              description: 'Primary verbatim or closely summarized error message from the log.',
            },
            root_cause: {
              type: Type.STRING,
              description: 'Clear technical explanation of why the failure occurred, noting uncertainty if evidence is incomplete.',
            },
            supporting_evidence: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Exact verbatim lines from the isolated log supporting this diagnosis.',
            },
            confidence_score: {
              type: Type.NUMBER,
              description: 'Diagnostic confidence between 0.0 and 1.0.',
            },
            severity: {
              type: Type.STRING,
              enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'],
              description: 'Operational severity of the failure.',
            },
            recommended_action: {
              type: Type.STRING,
              description: 'Actionable human-approved next step (e.g., controlled rerun, credential rotation, pin dependency).',
            },
            suggested_fix: {
              type: Type.STRING,
              description: 'Concrete code, command, or configuration patch the engineer can apply.',
            },
            retry_recommended: {
              type: Type.BOOLEAN,
              description: 'Conservative flag: true only if a controlled rerun is justified for non-deterministic or transient failures.',
            },
            reasoning: {
              type: Type.STRING,
              description: 'Step-by-step analytical reasoning connecting log evidence and historical matches to the diagnosis.',
            },
          },
          required: [
            'failure_category',
            'failure_title',
            'failed_step',
            'error_message',
            'root_cause',
            'supporting_evidence',
            'confidence_score',
            'severity',
            'recommended_action',
            'suggested_fix',
            'retry_recommended',
            'reasoning',
          ],
        },
      },
    })
  );

  const rawJson = (response.text ?? '').trim();
  if (!rawJson) {
    throw new Error('Gemini returned an empty diagnostic payload.');
  }

  const parsed = JSON.parse(rawJson) as GeminiFailureAnalysis;
  parsed.confidence_score = Math.max(0, Math.min(1, Number(parsed.confidence_score) || 0.5));
  if (!Array.isArray(parsed.supporting_evidence)) {
    parsed.supporting_evidence = [];
  }

  // Deterministic conservative retry guardrail
  const combinedEvidence = `${params.block.extractedBlock}\n${parsed.error_message}`;
  const hasTransientUpstreamEvidence =
    /\b(?:502|503|504|ETIMEDOUT|ECONNRESET|EAI_AGAIN|rate limit|temporarily unavailable)\b/i.test(
      combinedEvidence
    );

  if (parsed.failure_category === 'CODE_DEFECT') {
    parsed.retry_recommended = false;
  } else if (parsed.failure_category === 'DEPENDENCY' && !hasTransientUpstreamEvidence) {
    parsed.retry_recommended = false;
  } else if (params.block.errorSignature === 'NO_EXPLICIT_FAILURE_MARKER') {
    parsed.retry_recommended = false;
    parsed.confidence_score = Math.min(parsed.confidence_score, 0.55);
  }

  return parsed;
}
