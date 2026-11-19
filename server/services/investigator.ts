import crypto from 'node:crypto';
import type {
  AnalysisProgressEvent,
  FailureCategory,
  HistoricalMatch,
  Investigation,
  IsolatedFailure,
  SeverityLevel,
} from '../../src/types/investigation.ts';
import {
  saveInvestigation,
  updateInvestigationChromaStatus,
} from '../db/sqlite.ts';
import {
  indexIncidentInChroma,
  searchSimilarIncidentsInChroma,
} from './chromaService.ts';
import { analyzeFailureWithGemini } from './geminiService.ts';
import { parseAndIsolateLog } from './logParser.ts';

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

export interface RunInvestigationInput {
  filename: string;
  sourceType: 'upload' | 'paste' | 'sample';
  platformOverride?: string;
  rawLog: string;
  onProgress?: (event: AnalysisProgressEvent) => void;
}

export async function runInvestigationPipeline(
  input: RunInvestigationInput
): Promise<Investigation> {
  const emit = (event: AnalysisProgressEvent): void => {
    input.onProgress?.(event);
  };

  if (!input.rawLog || input.rawLog.trim().length === 0) {
    throw new Error('Log content cannot be empty.');
  }

  emit({
    stage: 'parsing',
    progress: 12,
    message: 'Parsing log structure & detecting CI/CD platform',
    detail: `Processing ${input.filename}`,
  });

  const parsed = parseAndIsolateLog(
    input.rawLog,
    input.filename,
    input.platformOverride
  );

  emit({
    stage: 'isolating',
    progress: 28,
    message: `Isolated ${parsed.blocks.length} failure cluster${parsed.blocks.length === 1 ? '' : 's'}`,
    detail: `Filtered ${parsed.warningsIgnoredCount} non-fatal warning line${parsed.warningsIgnoredCount === 1 ? '' : 's'} · Platform: ${parsed.platform}`,
  });

  const investigationId = `inv_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const analyzedFailures: Array<
    Omit<IsolatedFailure, 'historicalMatches'> & { historicalMatches: HistoricalMatch[] }
  > = [];

  const memoryStatusNotes: string[] = [];
  const embeddingsByFailureId = new Map<string, number[]>();

  for (let i = 0; i < parsed.blocks.length; i++) {
    const block = parsed.blocks[i];
    const failureId = `fail_${crypto.randomUUID().slice(0, 12)}`;

    emit({
      stage: 'memory_search',
      progress: Math.min(60, 35 + Math.round(((i + 0.3) / parsed.blocks.length) * 25)),
      message: `Searching ChromaDB vector memory (Failure ${i + 1} of ${parsed.blocks.length})`,
      detail: block.errorSignature,
    });

    const memoryQuery = [
      `Platform: ${parsed.platform}`,
      `Stage: ${block.failedStage}`,
      `Step: ${block.failedStep}`,
      `Signature: ${block.errorSignature}`,
      `Error: ${block.primaryErrorLine}`,
    ].join('\n');

    const memoryResult = await searchSimilarIncidentsInChroma(memoryQuery, 4);
    memoryStatusNotes.push(memoryResult.statusMessage);
    if (memoryResult.embedding) {
      embeddingsByFailureId.set(failureId, memoryResult.embedding);
    }

    emit({
      stage: 'ai_analysis',
      progress: Math.min(82, 55 + Math.round(((i + 0.8) / parsed.blocks.length) * 28)),
      message: `Classifying root cause with Gemini (Failure ${i + 1} of ${parsed.blocks.length})`,
      detail: `Stage: ${block.failedStage}`,
    });

    const aiResult = await analyzeFailureWithGemini({
      platform: parsed.platform,
      filename: input.filename,
      block,
      historicalMatches: memoryResult.matches,
      totalFailuresInRun: parsed.blocks.length,
      isIncompleteLog: parsed.isIncompleteLog,
    });

    const historicalMatches: HistoricalMatch[] = memoryResult.matches.map((m) => ({
      id: `match_${crypto.randomUUID().slice(0, 10)}`,
      failureId,
      chromaDocumentId: m.chromaDocumentId,
      similarityScore: m.similarityScore,
      matchSource: m.matchSource,
      verified: m.verified,
      matchedTitle: m.matchedTitle,
      matchedCategory: m.matchedCategory,
      matchedSignature: m.matchedSignature,
      matchedRootCause: m.matchedRootCause,
      matchedResolution: m.matchedResolution,
      matchedPlatform: m.matchedPlatform,
    }));

    analyzedFailures.push({
      id: failureId,
      investigationId,
      sequenceIndex: block.sequenceIndex,
      failedStage: block.failedStage,
      failedStep: aiResult.failed_step || block.failedStep,
      jobName: block.jobName,
      timestamp: block.timestamp,
      exitCode: block.exitCode,
      stackTrace: block.stackTrace,
      occurrenceCount: block.occurrenceCount,
      fileReferences: block.fileReferences,
      extractedBlock: block.extractedBlock,
      errorSignature: block.errorSignature,
      failureCategory: aiResult.failure_category,
      failureTitle: aiResult.failure_title,
      errorMessage: aiResult.error_message,
      rootCause: aiResult.root_cause,
      supportingEvidence: aiResult.supporting_evidence,
      confidenceScore: aiResult.confidence_score,
      severity: aiResult.severity,
      recommendedAction: aiResult.recommended_action,
      suggestedFix: aiResult.suggested_fix,
      retryRecommended: aiResult.retry_recommended,
      reasoning: aiResult.reasoning,
      resolutionSummary: null,
      historicalMatches,
    });
  }

  emit({
    stage: 'saving',
    progress: 88,
    message: 'Persisting investigation record to SQLite',
    detail: `${analyzedFailures.length} failure diagnosis record${analyzedFailures.length === 1 ? '' : 's'}`,
  });

  const primaryCategory: FailureCategory | null =
    analyzedFailures[0]?.failureCategory ?? null;

  const highestSeverity: SeverityLevel | null =
    analyzedFailures.reduce<SeverityLevel | null>((acc, cur) => {
      if (!acc) return cur.severity;
      return SEVERITY_RANK[cur.severity] > SEVERITY_RANK[acc] ? cur.severity : acc;
    }, null);

  let saved = saveInvestigation({
    id: investigationId,
    filename: input.filename,
    sourceType: input.sourceType,
    platform: parsed.platform,
    status: 'completed',
    rawLog: input.rawLog,
    totalFailures: analyzedFailures.length,
    primaryCategory,
    highestSeverity,
    approvalStatus: 'pending',
    humanNotes: null,
    chromaIndexed: false,
    chromaStatusMessage: memoryStatusNotes[0] ?? null,
    createdAt: now,
    updatedAt: now,
    failures: analyzedFailures,
  });

  emit({
    stage: 'indexing',
    progress: 94,
    message: 'Indexing failure embeddings into ChromaDB memory',
    detail: 'Syncing searchable root-cause vector',
  });

  let anyIndexed = false;
  let lastIndexMessage = memoryStatusNotes[0] ?? 'ChromaDB indexing skipped.';

  for (let i = 0; i < analyzedFailures.length; i++) {
    const f = analyzedFailures[i];
    const searchableDocument = [
      `Platform: ${parsed.platform}`,
      `Stage: ${f.failedStage}`,
      `Step: ${f.failedStep}`,
      `Category: ${f.failureCategory}`,
      `Title: ${f.failureTitle}`,
      `Signature: ${f.errorSignature}`,
      `Error: ${f.errorMessage}`,
      `Root Cause: ${f.rootCause}`,
    ].join('\n');

    const idxRes = await indexIncidentInChroma({
      id: f.id,
      failedStage: f.failedStage,
      failureTitle: f.failureTitle,
      failureCategory: f.failureCategory,
      errorSignature: f.errorSignature,
      errorMessage: f.errorMessage,
      rootCause: f.rootCause,
      platform: parsed.platform,
      severity: f.severity,
      searchableDocument,
      embedding: embeddingsByFailureId.get(f.id),
    });

    if (idxRes.indexed) {
      anyIndexed = true;
    }
    lastIndexMessage = idxRes.message;
  }

  updateInvestigationChromaStatus(investigationId, anyIndexed, lastIndexMessage);
  saved = {
    ...saved,
    chromaIndexed: anyIndexed,
    chromaStatusMessage: lastIndexMessage,
  };

  emit({
    stage: 'complete',
    progress: 100,
    message: 'Investigation complete',
    detail: `Classified ${analyzedFailures.length} failure${analyzedFailures.length === 1 ? '' : 's'}`,
    investigation: saved,
  });

  return saved;
}
