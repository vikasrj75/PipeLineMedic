import 'dotenv/config';
import assert from 'node:assert/strict';
import type { CicdPlatform, FailureCategory, Investigation } from '../src/types/investigation.ts';
import { deleteInvestigation, getInvestigationById } from '../server/db/sqlite.ts';
import { runInvestigationPipeline } from '../server/services/investigator.ts';
import { GeminiUpstreamError } from '../server/services/geminiService.ts';
import {
  LOG_GH_CODE_DEFECT,
  LOG_GH_DEPENDENCY,
  LOG_GITLAB_FLAKY_TEST,
  LOG_GITLAB_MULTI_FAILURE,
  LOG_JENKINS_CONFIGURATION,
  LOG_JENKINS_INFRASTRUCTURE,
  LOG_NO_FAILURE_MARKERS,
} from './fixtures/sampleCiLogs.ts';

type ScenarioId =
  | 'CODE_DEFECT'
  | 'FLAKY_TEST'
  | 'DEPENDENCY'
  | 'INFRASTRUCTURE'
  | 'CONFIGURATION'
  | 'MULTIPLE_FAILURES'
  | 'AMBIGUOUS_LOGS';

interface LiveScenario {
  id: ScenarioId;
  title: string;
  filename: string;
  rawLog: string;
  expectedPlatform: CicdPlatform;
  expectedCategories: FailureCategory[];
  mustNotRetryIndices?: number[];
  expectLowConfidence?: boolean;
}

const SCENARIOS: LiveScenario[] = [
  {
    id: 'CODE_DEFECT',
    title: 'CODE_DEFECT (GitHub Actions TypeError)',
    filename: 'live-code-defect.log',
    rawLog: LOG_GH_CODE_DEFECT,
    expectedPlatform: 'github_actions',
    expectedCategories: ['CODE_DEFECT'],
    mustNotRetryIndices: [0],
  },
  {
    id: 'FLAKY_TEST',
    title: 'FLAKY_TEST (GitLab CI Redis Lock Timeout)',
    filename: 'live-flaky-test.log',
    rawLog: LOG_GITLAB_FLAKY_TEST,
    expectedPlatform: 'gitlab_ci',
    expectedCategories: ['FLAKY_TEST'],
  },
  {
    id: 'DEPENDENCY',
    title: 'DEPENDENCY (GitHub Actions npm ERESOLVE)',
    filename: 'live-dependency.log',
    rawLog: LOG_GH_DEPENDENCY,
    expectedPlatform: 'github_actions',
    expectedCategories: ['DEPENDENCY'],
    mustNotRetryIndices: [0],
  },
  {
    id: 'INFRASTRUCTURE',
    title: 'INFRASTRUCTURE (Jenkins Disk Full / OOMKilled 137)',
    filename: 'live-infrastructure.log',
    rawLog: LOG_JENKINS_INFRASTRUCTURE,
    expectedPlatform: 'jenkins',
    expectedCategories: ['INFRASTRUCTURE'],
  },
  {
    id: 'CONFIGURATION',
    title: 'CONFIGURATION (Jenkins Expired OIDC Kubeconfig)',
    filename: 'live-configuration.log',
    rawLog: LOG_JENKINS_CONFIGURATION,
    expectedPlatform: 'jenkins',
    expectedCategories: ['CONFIGURATION'],
    mustNotRetryIndices: [0],
  },
  {
    id: 'MULTIPLE_FAILURES',
    title: 'MULTIPLE_FAILURES (GitLab CI Dependency + Code Defect)',
    filename: 'live-multi-failure.log',
    rawLog: LOG_GITLAB_MULTI_FAILURE,
    expectedPlatform: 'gitlab_ci',
    expectedCategories: ['DEPENDENCY', 'CODE_DEFECT'],
    mustNotRetryIndices: [0, 1],
  },
  {
    id: 'AMBIGUOUS_LOGS',
    title: 'AMBIGUOUS_LOGS (No Recognizable Failure Markers)',
    filename: 'live-ambiguous.log',
    rawLog: LOG_NO_FAILURE_MARKERS,
    expectedPlatform: 'unknown',
    expectedCategories: ['CODE_DEFECT', 'FLAKY_TEST', 'DEPENDENCY', 'INFRASTRUCTURE', 'CONFIGURATION'],
    mustNotRetryIndices: [0],
    expectLowConfidence: true,
  },
];

function parseCliArgs(): { selectedIds: ScenarioId[]; listOnly: boolean } {
  const args = process.argv.slice(2);
  if (args.includes('--list') || args.includes('--help')) {
    return { selectedIds: [], listOnly: true };
  }

  let scenarioArg = process.env.SCENARIO || '';
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--scenario=')) {
      scenarioArg = args[i].slice('--scenario='.length);
    } else if (args[i] === '--scenario' && args[i + 1]) {
      scenarioArg = args[i + 1];
    }
  }

  if (!scenarioArg.trim()) {
    return { selectedIds: SCENARIOS.map((s) => s.id), listOnly: false };
  }

  const requested = scenarioArg
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  const validSet = new Set<string>(SCENARIOS.map((s) => s.id));
  const invalid = requested.filter((r) => !validSet.has(r));
  if (invalid.length > 0) {
    throw new Error(
      `Unknown scenario(s): ${invalid.join(', ')}. Valid scenarios: ${SCENARIOS.map((s) => s.id).join(', ')}`
    );
  }

  return { selectedIds: requested as ScenarioId[], listOnly: false };
}

function parseRetryAfterHeader(headerVal: string | null, fallbackSeconds?: number): number {
  if (headerVal) {
    const num = Number(headerVal);
    if (!Number.isNaN(num) && num > 0) return Math.ceil(num);
  }
  return fallbackSeconds && fallbackSeconds > 0 ? fallbackSeconds : 0;
}

function isQuotaExhaustedError(message: string, quotaFlag?: boolean): boolean {
  return Boolean(
    quotaFlag || /quota exhausted|GenerateRequestsPerDay|PerDay|daily limit|limit:\s*0/i.test(message)
  );
}

function verifyEvidenceGrounding(supportingEvidence: string[], rawLog: string): {
  verified: boolean;
  matchedCount: number;
  totalLines: number;
} {
  if (supportingEvidence.length === 0) {
    return { verified: false, matchedCount: 0, totalLines: 0 };
  }
  const normalizedLog = rawLog.replace(/\s+/g, ' ');
  let matchedCount = 0;
  for (const line of supportingEvidence) {
    const clean = line.replace(/\s+/g, ' ').trim();
    if (clean.length > 0 && normalizedLog.includes(clean)) {
      matchedCount++;
    }
  }
  return {
    verified: matchedCount > 0,
    matchedCount,
    totalLines: supportingEvidence.length,
  };
}

interface HttpCallOutcome {
  investigation?: Investigation;
  blocked?: boolean;
  quotaExhausted?: boolean;
  apiError?: string;
}

const MAX_TEST_RETRY_WAIT_MS = 45_000;

async function runHttpScenarioSequential(
  baseUrl: string,
  scenario: LiveScenario
): Promise<HttpCallOutcome> {
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch(`${baseUrl}/api/investigations/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: scenario.filename,
        sourceType: 'sample',
        rawLog: scenario.rawLog,
      }),
    });

    const body = (await res.json()) as {
      investigation?: Investigation;
      error?: string;
      retryAfterSeconds?: number;
      quotaExhausted?: boolean;
    };

    if (res.status === 201 && body.investigation) {
      return { investigation: body.investigation };
    }

    const errMsg = body.error || `HTTP ${res.status}`;
    const isRateLimit = res.status === 429 || /\(429\)|rate or quota limit|quota exhausted/i.test(errMsg);
    const quotaExhausted = isQuotaExhaustedError(errMsg, body.quotaExhausted);

    if (isRateLimit) {
      if (quotaExhausted || attempt === maxAttempts) {
        return { blocked: true, quotaExhausted, apiError: errMsg };
      }

      const retryAfterSec = parseRetryAfterHeader(res.headers.get('Retry-After'), body.retryAfterSeconds);
      const expBackoffMs = 4000 * Math.pow(2, attempt - 1);
      const jitterMs = Math.floor(Math.random() * 1200);
      const waitMs = Math.min(
        MAX_TEST_RETRY_WAIT_MS,
        (retryAfterSec > 0 ? retryAfterSec * 1000 : expBackoffMs) + jitterMs
      );
      console.log(
        `       [429 BACKOFF] Respecting ${retryAfterSec > 0 ? `Retry-After=${retryAfterSec}s` : 'bounded backoff'} (${Math.round(waitMs / 1000)}s with jitter) before retry ${attempt + 1}/${maxAttempts}...`
      );
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }

    return { apiError: errMsg };
  }

  return { blocked: true, apiError: 'Exceeded bounded retries' };
}

async function runDirectScenarioSequential(scenario: LiveScenario): Promise<HttpCallOutcome> {
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const investigation = await runInvestigationPipeline({
        filename: scenario.filename,
        sourceType: 'sample',
        rawLog: scenario.rawLog,
      });
      return { investigation };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const upstream = err instanceof GeminiUpstreamError ? err : null;
      const isRateLimit = upstream?.statusCode === 429 || /429|RESOURCE_EXHAUSTED/i.test(msg);
      const quotaExhausted = isQuotaExhaustedError(msg, upstream?.isQuotaExhausted);

      if (isRateLimit) {
        if (quotaExhausted || attempt === maxAttempts) {
          return { blocked: true, quotaExhausted, apiError: msg };
        }
        const retrySec = upstream?.retryAfterSeconds ?? 0;
        const expMs = 4000 * Math.pow(2, attempt - 1);
        const jitterMs = Math.floor(Math.random() * 1200);
        const waitMs = Math.min(
          MAX_TEST_RETRY_WAIT_MS,
          (retrySec > 0 ? retrySec * 1000 : expMs) + jitterMs
        );
        console.log(
          `       [429 BACKOFF] Waiting ${Math.round(waitMs / 1000)}s before retry ${attempt + 1}/${maxAttempts}...`
        );
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }

      return { apiError: msg };
    }
  }

  return { blocked: true, apiError: 'Exceeded bounded retries' };
}

async function main(): Promise<void> {
  const { selectedIds, listOnly } = parseCliArgs();

  if (listOnly) {
    console.log('Available PipelineMedic Live Gemini Integration Scenarios:');
    for (const s of SCENARIOS) {
      console.log(`  - ${s.id.padEnd(18)} ${s.title}`);
    }
    console.log('\nUsage:');
    console.log('  npm run test:integration');
    console.log('  npm run test:integration -- --scenario=CODE_DEFECT');
    console.log('  npm run test:integration -- --scenario=CODE_DEFECT,DEPENDENCY');
    return;
  }

  const selectedScenarios = SCENARIOS.filter((s) => selectedIds.includes(s.id));

  console.log('================================================================');
  console.log('PipelineMedic — Live Gemini Integration Suite (Sequential)');
  console.log('================================================================');
  console.log(`Selected Scenarios (${selectedScenarios.length}): ${selectedScenarios.map((s) => s.id).join(', ')}\n`);

  const hasDirectKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const baseUrl = process.env.PIPELINEMEDIC_TEST_URL || 'http://127.0.0.1:3000';
  let useHttpServer = false;

  if (!hasDirectKey) {
    try {
      const healthRes = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2500) });
      if (healthRes.ok) {
        const health = (await healthRes.json()) as { geminiConfigured?: boolean };
        if (health.geminiConfigured) useHttpServer = true;
      }
    } catch {
      // Server offline
    }
  }

  if (!hasDirectKey && !useHttpServer) {
    console.log('[BLOCKED] Neither GEMINI_API_KEY nor a running Gemini-configured PipelineMedic server is available.');
    console.log('\n=== INTEGRATION TEST REPORT ===');
    console.log(`Passed Tests:            0`);
    console.log(`Failed Tests:            0`);
    console.log(`Blocked Tests:           ${selectedScenarios.length}`);
    console.log(`Gemini API Errors:       GEMINI_API_KEY missing / server unavailable`);
    console.log(`Classification Accuracy: N/A (0 executed)`);
    console.log(`Evidence Verification:   N/A (0 executed)`);
    return;
  }

  const passedTests: string[] = [];
  const failedTests: Array<{ id: string; reason: string }> = [];
  const blockedTests: Array<{ id: string; reason: string }> = [];
  const geminiApiErrors: string[] = [];

  let evaluatedClassifications = 0;
  let matchedClassifications = 0;
  let evidenceChecks = 0;
  let evidenceGrounded = 0;
  const createdIds: string[] = [];
  let haltForQuotaExhaustion = false;

  try {
    for (let idx = 0; idx < selectedScenarios.length; idx++) {
      const scenario = selectedScenarios[idx];

      if (haltForQuotaExhaustion) {
        blockedTests.push({
          id: scenario.id,
          reason: 'Skipped after upstream Gemini quota exhaustion (429)',
        });
        console.log(`[BLOCKED] ${scenario.id} — Halted remaining calls due to quota exhaustion`);
        continue;
      }

      // Sequential spacing between consecutive live Gemini calls
      if (idx > 0) {
        await new Promise((r) => setTimeout(r, 3000));
      }

      const outcome = useHttpServer
        ? await runHttpScenarioSequential(baseUrl, scenario)
        : await runDirectScenarioSequential(scenario);

      if (outcome.apiError) {
        geminiApiErrors.push(`${scenario.id}: ${outcome.apiError}`);
      }

      if (outcome.blocked) {
        blockedTests.push({
          id: scenario.id,
          reason: outcome.apiError || 'HTTP 429 rate-limit / quota exhausted',
        });
        console.log(`[BLOCKED] ${scenario.id} -> ${outcome.apiError}`);
        if (outcome.quotaExhausted) {
          haltForQuotaExhaustion = true;
        }
        continue;
      }

      if (!outcome.investigation) {
        failedTests.push({
          id: scenario.id,
          reason: outcome.apiError || 'No investigation returned',
        });
        console.error(`[FAIL]    ${scenario.id} -> ${outcome.apiError}`);
        continue;
      }

      const inv = outcome.investigation;
      createdIds.push(inv.id);

      // Verify SQLite persistence roundtrip
      let persisted: Investigation | null = null;
      if (useHttpServer) {
        const getRes = await fetch(`${baseUrl}/api/investigations/${inv.id}`);
        if (getRes.ok) {
          const payload = (await getRes.json()) as { investigation: Investigation };
          persisted = payload.investigation;
        }
      } else {
        persisted = getInvestigationById(inv.id);
      }

      if (!persisted) {
        failedTests.push({ id: scenario.id, reason: 'Saved investigation missing from SQLite' });
        console.error(`[FAIL]    ${scenario.id} -> Missing from SQLite`);
        continue;
      }

      const expectedCount = scenario.expectLowConfidence ? 1 : scenario.expectedCategories.length;
      const failureReasons: string[] = [];

      if (persisted.platform !== scenario.expectedPlatform) {
        failureReasons.push(`Platform mismatch: expected ${scenario.expectedPlatform}, got ${persisted.platform}`);
      }
      if (persisted.failures.length !== expectedCount) {
        failureReasons.push(`Expected ${expectedCount} isolated failures, got ${persisted.failures.length}`);
      }

      for (let i = 0; i < Math.min(persisted.failures.length, expectedCount); i++) {
        const f = persisted.failures[i];
        const expectedCat = scenario.expectedCategories[i];

        if (!scenario.expectLowConfidence) {
          evaluatedClassifications++;
          if (f.failureCategory === expectedCat) {
            matchedClassifications++;
          } else {
            failureReasons.push(`Failure #${i + 1}: expected ${expectedCat}, got ${f.failureCategory}`);
          }
        }

        if (!f.rootCause || !f.recommendedAction || !f.suggestedFix || !f.reasoning) {
          failureReasons.push(`Failure #${i + 1}: missing required diagnosis text field`);
        }

        const ev = verifyEvidenceGrounding(f.supportingEvidence, scenario.rawLog);
        evidenceChecks++;
        if (ev.verified) {
          evidenceGrounded++;
        } else {
          failureReasons.push(
            `Failure #${i + 1}: supportingEvidence could not be grounded verbatim in rawLog (${ev.matchedCount}/${ev.totalLines})`
          );
        }

        if (scenario.mustNotRetryIndices?.includes(i) && f.retryRecommended !== false) {
          failureReasons.push(`Failure #${i + 1}: expected conservative retryRecommended=false for ${f.failureCategory}`);
        }

        if (scenario.expectLowConfidence && f.confidenceScore > 0.55) {
          failureReasons.push(`Expected conservative confidence <= 0.55 on ambiguous log, got ${f.confidenceScore}`);
        }
      }

      if (failureReasons.length === 0) {
        passedTests.push(scenario.id);
        console.log(
          `[PASS]    ${scenario.id} -> [${persisted.failures.map((f) => `${f.failureCategory} ${Math.round(f.confidenceScore * 100)}% retry=${f.retryRecommended}`).join(', ')}]`
        );
      } else {
        failedTests.push({ id: scenario.id, reason: failureReasons.join('; ') });
        console.error(`[FAIL]    ${scenario.id} -> ${failureReasons.join('; ')}`);
      }
    }
  } finally {
    for (const id of createdIds) {
      if (useHttpServer) {
        await fetch(`${baseUrl}/api/investigations/${id}`, { method: 'DELETE' }).catch(() => {});
      } else {
        deleteInvestigation(id);
      }
    }
  }

  console.log('\n================================================================');
  console.log('LIVE GEMINI INTEGRATION TEST REPORT');
  console.log('================================================================');
  console.log(`  Passed Tests (${passedTests.length}):            ${passedTests.join(', ') || 'None'}`);
  console.log(
    `  Failed Tests (${failedTests.length}):            ${failedTests.map((f) => `${f.id} (${f.reason})`).join(' | ') || 'None'}`
  );
  console.log(
    `  Blocked Tests (${blockedTests.length}):           ${blockedTests.map((b) => b.id).join(', ') || 'None'}`
  );
  console.log(
    `  Gemini API Errors (${geminiApiErrors.length}):       ${geminiApiErrors.join(' | ') || 'None'}`
  );
  console.log(
    `  Classification Accuracy: ${
      evaluatedClassifications > 0
        ? `${matchedClassifications}/${evaluatedClassifications} (${Math.round((matchedClassifications / evaluatedClassifications) * 100)}%)`
        : 'N/A (0 executed)'
    }`
  );
  console.log(
    `  Evidence Verification:   ${
      evidenceChecks > 0
        ? `${evidenceGrounded}/${evidenceChecks} verbatim-grounded (${Math.round((evidenceGrounded / evidenceChecks) * 100)}%)`
        : 'N/A (0 executed)'
    }`
  );

  // Only fail exit code on genuine classification/verification failures — NEVER treat 429 BLOCKED as a failure
  assert.equal(failedTests.length, 0, 'Executed live Gemini integration tests had failures');
}

main().catch((err) => {
  console.error('\nLive integration runner failed:', err);
  process.exit(1);
});
