import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate unit test SQLite database away from the live application database
const tempDbPath = path.join(os.tmpdir(), `pipelinemedic-unit-${process.pid}.db`);
process.env.SQLITE_DB_PATH = tempDbPath;

import type { CicdPlatform } from '../src/types/investigation.ts';
import { parseAndIsolateLog } from '../server/services/logParser.ts';
import { validateLogPayload } from '../server/services/validation.ts';
import {
  LOG_GH_CODE_DEFECT,
  LOG_GH_DEPENDENCY,
  LOG_GITLAB_FLAKY_TEST,
  LOG_GITLAB_MULTI_FAILURE,
  LOG_INCOMPLETE_CUTOFF,
  LOG_JENKINS_CONFIGURATION,
  LOG_JENKINS_INFRASTRUCTURE,
  LOG_JSON_GITHUB_ACTIONS,
  LOG_NO_FAILURE_MARKERS,
  LOG_REPEATED_ERRORS,
  LOG_WARNINGS_MIXED_WITH_ERROR,
  LOG_WARNINGS_ONLY_HEALTHY,
  buildVeryLargeLog,
} from './fixtures/sampleCiLogs.ts';

interface ParserCase {
  name: string;
  filename: string;
  rawLog: string;
  expectedPlatform: CicdPlatform;
  expectedHasExplicitFailure: boolean;
  expectedBlockCount: number;
  expectIncomplete?: boolean;
  expectChunked?: boolean;
  minWarningsIgnored?: number;
  minDuplicatesDeduped?: number;
  verify?: (res: ReturnType<typeof parseAndIsolateLog>) => string[];
}

function cleanupTempDb(): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${tempDbPath}${suffix}`;
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }
}

async function runDeterministicTests(): Promise<void> {
  console.log('================================================================');
  console.log('PipelineMedic — Deterministic Unit & Parser Test Suite (No AI)');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;
  let platformCorrect = 0;
  let falsePositives = 0;
  let falseNegatives = 0;

  const LOG_LARGE_65K = buildVeryLargeLog(65_000);

  const parserCases: ParserCase[] = [
    {
      name: 'GitHub Actions — Code Defect + Stack Trace + Exit Code',
      filename: 'gh-code-defect.log',
      rawLog: LOG_GH_CODE_DEFECT,
      expectedPlatform: 'github_actions',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      minWarningsIgnored: 1,
      verify: (res) => {
        const errs: string[] = [];
        const b = res.blocks[0];
        if (!b.jobName.includes('test-backend-api') && !b.jobName.includes('payments-api')) {
          errs.push(`Unexpected jobName: ${b.jobName}`);
        }
        if (b.failedStage !== 'Unit Tests') errs.push(`Expected stage 'Unit Tests', got '${b.failedStage}'`);
        if (!b.failedStep.includes('vitest run')) errs.push(`Expected step to include 'vitest run', got '${b.failedStep}'`);
        if (b.exitCode !== 1) errs.push(`Expected exitCode 1, got ${b.exitCode}`);
        if (!b.stackTrace || !b.stackTrace.includes('calculateProratedRefund')) errs.push('Missing stackTrace');
        if (!b.timestamp || !b.timestamp.startsWith('2026-11-18T09:14:05')) errs.push(`Bad timestamp: ${b.timestamp}`);
        if (!b.fileReferences.some((r) => r.includes('refundCalculator.ts'))) errs.push('Missing file reference');
        return errs;
      },
    },
    {
      name: 'GitLab CI — Flaky Test + Python Traceback + Epoch Fallback Timestamp',
      filename: 'gitlab-flaky.log',
      rawLog: LOG_GITLAB_FLAKY_TEST,
      expectedPlatform: 'gitlab_ci',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      verify: (res) => {
        const errs: string[] = [];
        const b = res.blocks[0];
        if (b.jobName !== 'e2e-checkout-integration') errs.push(`Expected jobName e2e-checkout-integration, got ${b.jobName}`);
        if (b.failedStage !== 'integration_tests') errs.push(`Expected stage integration_tests, got ${b.failedStage}`);
        if (!b.failedStep.includes('pytest')) errs.push(`Expected pytest step, got ${b.failedStep}`);
        if (b.exitCode !== 1) errs.push(`Expected exitCode 1, got ${b.exitCode}`);
        if (!b.stackTrace || !b.stackTrace.includes('Traceback')) errs.push('Missing Python traceback');
        if (!b.timestamp) errs.push('Expected epoch timestamp fallback');
        return errs;
      },
    },
    {
      name: 'GitHub Actions — Dependency ERESOLVE + Warning Filtering',
      filename: 'gh-dependency.log',
      rawLog: LOG_GH_DEPENDENCY,
      expectedPlatform: 'github_actions',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      minWarningsIgnored: 2,
      verify: (res) => {
        const errs: string[] = [];
        const b = res.blocks[0];
        if (b.failedStage !== 'Install Dependencies') errs.push(`Bad stage: ${b.failedStage}`);
        if (b.exitCode !== 1) errs.push(`Expected exitCode 1, got ${b.exitCode}`);
        if (!b.errorSignature.includes('ERESOLVE')) errs.push(`Bad signature: ${b.errorSignature}`);
        return errs;
      },
    },
    {
      name: 'Jenkins — Infrastructure Disk/OOM + DD-Mon-YYYY Timestamp + Exit 137',
      filename: 'jenkins-infra.log',
      rawLog: LOG_JENKINS_INFRASTRUCTURE,
      expectedPlatform: 'jenkins',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      minWarningsIgnored: 1,
      verify: (res) => {
        const errs: string[] = [];
        const b = res.blocks[0];
        if (b.jobName !== 'ml-inference-worker') errs.push(`Bad jobName: ${b.jobName}`);
        if (b.failedStage !== 'Container Build') errs.push(`Bad stage: ${b.failedStage}`);
        if (!b.failedStep.includes('docker build')) errs.push(`Bad step: ${b.failedStep}`);
        if (b.exitCode !== 137) errs.push(`Expected exitCode 137, got ${b.exitCode}`);
        if (b.timestamp !== '18-Nov-2026 14:22:49') errs.push(`Bad timestamp: ${b.timestamp}`);
        return errs;
      },
    },
    {
      name: 'Jenkins — Configuration Auth Expiry + Slash Timestamp',
      filename: 'jenkins-config.log',
      rawLog: LOG_JENKINS_CONFIGURATION,
      expectedPlatform: 'jenkins',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      minWarningsIgnored: 1,
      verify: (res) => {
        const errs: string[] = [];
        const b = res.blocks[0];
        if (b.jobName !== 'orders-service-prod') errs.push(`Bad jobName: ${b.jobName}`);
        if (b.failedStage !== 'Helm Canary Deploy') errs.push(`Bad stage: ${b.failedStage}`);
        if (b.exitCode !== 1) errs.push(`Expected exitCode 1, got ${b.exitCode}`);
        if (b.timestamp !== '2026/11/18 16:40:06') errs.push(`Bad slash timestamp: ${b.timestamp}`);
        return errs;
      },
    },
    {
      name: 'GitLab CI — Multi-Failure Isolation (2 Distinct Failures Across Stages)',
      filename: 'gitlab-multi.log',
      rawLog: LOG_GITLAB_MULTI_FAILURE,
      expectedPlatform: 'gitlab_ci',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 2,
      verify: (res) => {
        const errs: string[] = [];
        if (res.blocks[0]?.failedStage !== 'install_deps') {
          errs.push(`Block 0 expected install_deps, got ${res.blocks[0]?.failedStage}`);
        }
        if (res.blocks[1]?.failedStage !== 'compile_and_test') {
          errs.push(`Block 1 expected compile_and_test, got ${res.blocks[1]?.failedStage}`);
        }
        if (!res.blocks[1]?.stackTrace) errs.push('Block 1 expected stackTrace');
        if (res.blocks[1]?.exitCode !== 2) errs.push(`Block 1 expected exitCode 2, got ${res.blocks[1]?.exitCode}`);
        return errs;
      },
    },
    {
      name: 'Repeated Errors — Deduplication Without Duplicate Diagnoses',
      filename: 'repeated-db-error.log',
      rawLog: LOG_REPEATED_ERRORS,
      expectedPlatform: 'github_actions',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      minDuplicatesDeduped: 2,
      verify: (res) => {
        const errs: string[] = [];
        if (res.blocks[0]?.occurrenceCount !== 3) {
          errs.push(`Expected occurrenceCount 3, got ${res.blocks[0]?.occurrenceCount}`);
        }
        if (res.blocks[0]?.exitCode !== 1) {
          errs.push(`Expected exitCode 1 preserved after dedup, got ${res.blocks[0]?.exitCode}`);
        }
        return errs;
      },
    },
    {
      name: 'Warnings-Only Healthy Log — Zero False Positives',
      filename: 'warnings-only-pass.log',
      rawLog: LOG_WARNINGS_ONLY_HEALTHY,
      expectedPlatform: 'jenkins',
      expectedHasExplicitFailure: false,
      expectedBlockCount: 1,
      minWarningsIgnored: 4,
      verify: (res) => {
        const errs: string[] = [];
        if (res.explicitFailureCount !== 0) {
          errs.push(`Expected 0 explicit failures, got ${res.explicitFailureCount}`);
        }
        if (res.blocks[0]?.errorSignature !== 'NO_EXPLICIT_FAILURE_MARKER') {
          errs.push(`Expected NO_EXPLICIT_FAILURE_MARKER, got ${res.blocks[0]?.errorSignature}`);
        }
        return errs;
      },
    },
    {
      name: 'Warnings Mixed With Real TypeScript Error',
      filename: 'mixed-warnings-error.log',
      rawLog: LOG_WARNINGS_MIXED_WITH_ERROR,
      expectedPlatform: 'github_actions',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      minWarningsIgnored: 4,
      verify: (res) => {
        const errs: string[] = [];
        const b = res.blocks[0];
        if (!b.errorSignature.includes('error TS2345')) errs.push(`Bad signature: ${b.errorSignature}`);
        if (b.exitCode !== 2) errs.push(`Expected exitCode 2, got ${b.exitCode}`);
        return errs;
      },
    },
    {
      name: 'Incomplete Truncated Log — Detects Incompleteness & Keeps Stack Trace',
      filename: 'incomplete-cutoff.log',
      rawLog: LOG_INCOMPLETE_CUTOFF,
      expectedPlatform: 'github_actions',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      expectIncomplete: true,
      verify: (res) => {
        const errs: string[] = [];
        if (!res.blocks[0]?.stackTrace) errs.push('Expected stack trace extracted from incomplete log');
        if (res.blocks[0]?.exitCode !== null) errs.push('Incomplete log should have null exitCode');
        return errs;
      },
    },
    {
      name: 'No Recognizable Failure Markers + Syslog Timestamp',
      filename: 'no-failure-markers.log',
      rawLog: LOG_NO_FAILURE_MARKERS,
      expectedPlatform: 'unknown',
      expectedHasExplicitFailure: false,
      expectedBlockCount: 1,
      verify: (res) => {
        const errs: string[] = [];
        if (!res.blocks[0]?.timestamp?.startsWith('Nov 18')) {
          errs.push(`Expected syslog timestamp, got ${res.blocks[0]?.timestamp}`);
        }
        if (res.blocks[0]?.errorSignature !== 'NO_EXPLICIT_FAILURE_MARKER') {
          errs.push(`Unexpected signature: ${res.blocks[0]?.errorSignature}`);
        }
        return errs;
      },
    },
    {
      name: 'Very Large Log (65,000+ Lines) — Safe Chunking Without Losing Buried Fatal Error',
      filename: 'large-65k.log',
      rawLog: LOG_LARGE_65K,
      expectedPlatform: 'github_actions',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      expectChunked: true,
      verify: (res) => {
        const errs: string[] = [];
        const b = res.blocks[0];
        if (!b.errorSignature.includes('JavaScript heap out of memory')) {
          errs.push(`Lost buried fatal error! Signature: ${b.errorSignature}`);
        }
        if (b.exitCode !== 134) errs.push(`Expected exitCode 134, got ${b.exitCode}`);
        if (b.extractedBlock.length > 7000) {
          errs.push(`Extracted block exceeded max cap: ${b.extractedBlock.length}`);
        }
        return errs;
      },
    },
    {
      name: 'Structured JSON CI/CD Log Normalization & Extraction',
      filename: 'gh-actions-run.json',
      rawLog: LOG_JSON_GITHUB_ACTIONS,
      expectedPlatform: 'github_actions',
      expectedHasExplicitFailure: true,
      expectedBlockCount: 1,
      verify: (res) => {
        const errs: string[] = [];
        const b = res.blocks[0];
        if (!b.errorSignature.includes("Cannot find module '@acme/mdx-compiler'")) {
          errs.push(`Unexpected JSON signature: ${b.errorSignature}`);
        }
        if (b.exitCode !== 1) errs.push(`Expected exitCode 1, got ${b.exitCode}`);
        if (!b.stackTrace) errs.push('Expected stack trace from JSON payload');
        return errs;
      },
    },
  ];

  console.log('--- 1. PARSER & ADVANCED LOG INTELLIGENCE ---');
  for (const tc of parserCases) {
    const start = performance.now();
    const res = parseAndIsolateLog(tc.rawLog, tc.filename);
    const elapsedMs = Math.round(performance.now() - start);
    const issues: string[] = [];

    if (res.platform === tc.expectedPlatform) {
      platformCorrect++;
    } else {
      issues.push(`Platform mismatch: expected ${tc.expectedPlatform}, got ${res.platform}`);
    }

    if (res.hasExplicitFailure !== tc.expectedHasExplicitFailure) {
      if (res.hasExplicitFailure && !tc.expectedHasExplicitFailure) falsePositives++;
      if (!res.hasExplicitFailure && tc.expectedHasExplicitFailure) falseNegatives++;
      issues.push(`hasExplicitFailure mismatch: expected ${tc.expectedHasExplicitFailure}, got ${res.hasExplicitFailure}`);
    }

    if (res.blocks.length !== tc.expectedBlockCount) {
      issues.push(`Block count mismatch: expected ${tc.expectedBlockCount}, got ${res.blocks.length}`);
    }
    if (tc.expectIncomplete !== undefined && res.isIncompleteLog !== tc.expectIncomplete) {
      issues.push(`isIncompleteLog mismatch: expected ${tc.expectIncomplete}, got ${res.isIncompleteLog}`);
    }
    if (tc.expectChunked !== undefined && res.wasChunkedOrTruncated !== tc.expectChunked) {
      issues.push(`wasChunkedOrTruncated mismatch: expected ${tc.expectChunked}, got ${res.wasChunkedOrTruncated}`);
    }
    if (tc.minWarningsIgnored !== undefined && res.warningsIgnoredCount < tc.minWarningsIgnored) {
      issues.push(`warningsIgnoredCount ${res.warningsIgnoredCount} < ${tc.minWarningsIgnored}`);
    }
    if (tc.minDuplicatesDeduped !== undefined && res.duplicatesDeduplicatedCount < tc.minDuplicatesDeduped) {
      issues.push(`duplicatesDeduplicatedCount ${res.duplicatesDeduplicatedCount} < ${tc.minDuplicatesDeduped}`);
    }
    if (tc.verify) issues.push(...tc.verify(res));

    if (issues.length === 0) {
      passed++;
      console.log(`[PASS] ${tc.name} (${elapsedMs}ms)`);
    } else {
      failed++;
      console.error(`[FAIL] ${tc.name} (${elapsedMs}ms):`);
      for (const issue of issues) console.error(`       - ${issue}`);
    }
  }

  console.log('\n--- 2. PAYLOAD VALIDATION ---');
  const validationCases = [
    {
      name: 'Reject unsupported .png file extension',
      run: () => assert.match(validateLogPayload('screenshot.png', 'hello') || '', /Unsupported file format/),
    },
    {
      name: 'Reject empty log payload',
      run: () => assert.match(validateLogPayload('ci.log', '   \n  ') || '', /empty/i),
    },
    {
      name: 'Reject binary null-byte payload',
      run: () => assert.match(validateLogPayload('ci.log', 'abc\u0000def') || '', /binary/i),
    },
    {
      name: 'Reject malformed .json file',
      run: () => assert.match(validateLogPayload('broken.json', '{ "broken": ') || '', /Malformed JSON/),
    },
    {
      name: 'Accept valid .log, .txt, and .json payloads',
      run: () => {
        assert.equal(validateLogPayload('build.log', 'error: exit code 1'), null);
        assert.equal(validateLogPayload('build.txt', 'plain log line'), null);
        assert.equal(validateLogPayload('build.json', LOG_JSON_GITHUB_ACTIONS), null);
      },
    },
  ];

  for (const vc of validationCases) {
    try {
      vc.run();
      passed++;
      console.log(`[PASS] ${vc.name}`);
    } catch (err) {
      failed++;
      console.error(`[FAIL] ${vc.name}:`, err);
    }
  }

  console.log('\n--- 3. SQLITE PERSISTENCE, ANALYTICS & CHROMADB FALLBACK ---');
  try {
    const {
      deleteInvestigation,
      getAnalyticsSummary,
      getInvestigationById,
      getStoredChromaConfig,
      listInvestigations,
      resetStoredChromaConfig,
      saveInvestigation,
      saveStoredChromaConfig,
      updateInvestigationDecision,
    } = await import('../server/db/sqlite.ts');
    const {
      buildMetadataWhereFilter,
      computeIncidentFingerprint,
      getDualCollectionNames,
      getMinSimilarityThreshold,
      searchSimilarIncidentsInChroma,
      testChromaConnection,
    } = await import('../server/services/chromaService.ts');
    const now = new Date().toISOString();
    const invId = 'inv_unit_test_001';
    const saved = saveInvestigation({
      id: invId,
      filename: 'unit-test-multi.log',
      sourceType: 'upload',
      platform: 'gitlab_ci',
      status: 'completed',
      rawLog: LOG_GITLAB_MULTI_FAILURE,
      totalFailures: 2,
      primaryCategory: 'DEPENDENCY',
      highestSeverity: 'HIGH',
      approvalStatus: 'pending',
      humanNotes: null,
      chromaIndexed: false,
      chromaStatusMessage: 'ChromaDB is not configured.',
      createdAt: now,
      updatedAt: now,
      failures: [
        {
          id: 'fail_unit_1',
          investigationId: invId,
          sequenceIndex: 0,
          failedStage: 'install_deps',
          failedStep: 'npm ci --workspace=packages/core',
          jobName: 'build-and-verify-monorepo',
          timestamp: now,
          exitCode: 1,
          stackTrace: null,
          occurrenceCount: 1,
          fileReferences: [],
          extractedBlock: 'npm error code E404',
          errorSignature: 'npm:E404',
          failureCategory: 'DEPENDENCY',
          failureTitle: 'Registry 404 for @acme/internal-crypto@9.9.9',
          errorMessage: "404 '@acme/internal-crypto@9.9.9' is not in this registry.",
          rootCause: 'Unpublished package version referenced in lockfile.',
          supportingEvidence: ["ERROR: npm ERR! 404 '@acme/internal-crypto@9.9.9' is not in this registry."],
          confidenceScore: 0.96,
          severity: 'HIGH',
          recommendedAction: 'Publish package or fix version in package.json.',
          suggestedFix: 'npm install @acme/internal-crypto@9.9.8',
          retryRecommended: false,
          reasoning: 'Deterministic registry 404.',
          resolutionSummary: null,
          historicalMatches: [
            {
              id: 'match_unit_res_1',
              failureId: 'fail_unit_1',
              chromaDocumentId: 'res_abc123',
              similarityScore: 0.91,
              matchSource: 'verified_resolution',
              verified: true,
              matchedTitle: 'Previous E404 Registry Package Issue',
              matchedCategory: 'DEPENDENCY',
              matchedSignature: 'npm:E404',
              matchedRootCause: 'Lockfile pinned unpublished version.',
              matchedResolution: 'Pin published minor version in package.json.',
              matchedPlatform: 'gitlab_ci',
            },
            {
              id: 'match_unit_inc_2',
              failureId: 'fail_unit_1',
              chromaDocumentId: 'fp_def456',
              similarityScore: 0.78,
              matchSource: 'prior_incident',
              verified: false,
              matchedTitle: 'Earlier Transient Registry 404',
              matchedCategory: 'DEPENDENCY',
              matchedSignature: 'npm:E404',
              matchedRootCause: 'Mirror sync lag.',
              matchedResolution: 'Awaiting human-verified resolution',
              matchedPlatform: 'gitlab_ci',
            },
          ],
        },
        {
          id: 'fail_unit_2',
          investigationId: invId,
          sequenceIndex: 1,
          failedStage: 'compile_and_test',
          failedStep: 'npx tsc --noEmit && vitest run',
          jobName: 'build-and-verify-monorepo',
          timestamp: now,
          exitCode: 2,
          stackTrace: 'at validateJwtPayload (src/auth/tokenValidator.ts:58:12)',
          occurrenceCount: 1,
          fileReferences: ['src/auth/tokenValidator.ts:58:12'],
          extractedBlock: 'error TS2345',
          errorSignature: 'error TS2345',
          failureCategory: 'CODE_DEFECT',
          failureTitle: 'TS2345 nullable string passed to validateJwtPayload',
          errorMessage: "Argument of type 'string | undefined' is not assignable to parameter of type 'string'.",
          rootCause: 'Missing undefined guard on token input.',
          supportingEvidence: ['src/auth/tokenValidator.ts(58,12): error TS2345'],
          confidenceScore: 0.98,
          severity: 'HIGH',
          recommendedAction: 'Add undefined check before calling validateJwtPayload.',
          suggestedFix: 'if (!token) throw new Error("Missing token");',
          retryRecommended: false,
          reasoning: 'Deterministic TypeScript compiler error.',
          resolutionSummary: null,
          historicalMatches: [],
        },
      ],
    });

    const fetched = getInvestigationById(invId);
    assert.ok(fetched);
    assert.equal(fetched.rawLog, LOG_GITLAB_MULTI_FAILURE);
    assert.equal(fetched.failures.length, 2);
    assert.equal(fetched.failures[1].exitCode, 2);
    assert.equal(fetched.failures[1].stackTrace, 'at validateJwtPayload (src/auth/tokenValidator.ts:58:12)');
    assert.equal(fetched.failures[0].occurrenceCount, 1);
    assert.equal(fetched.failures[0].historicalMatches.length, 2);
    assert.equal(fetched.failures[0].historicalMatches[0].matchSource, 'verified_resolution');
    assert.equal(fetched.failures[0].historicalMatches[0].verified, true);
    assert.equal(fetched.failures[0].historicalMatches[1].matchSource, 'prior_incident');
    assert.equal(fetched.failures[0].historicalMatches[1].verified, false);

    const listed = listInvestigations({ platform: 'gitlab_ci', q: 'TS2345' });
    assert.equal(listed.length, 1);

    const decided = updateInvestigationDecision({
      id: invId,
      approvalStatus: 'approved',
      humanNotes: 'Verified in unit test.',
      failureResolutions: { fail_unit_1: 'Pinned valid version' },
    });
    assert.equal(decided?.approvalStatus, 'approved');
    assert.equal(decided?.failures[0].resolutionSummary, 'Pinned valid version');

    const analytics = getAnalyticsSummary();
    assert.equal(analytics.totalInvestigations, 1);
    assert.equal(analytics.totalFailuresIsolated, 2);
    assert.equal(analytics.approvedCount, 1);

    saveStoredChromaConfig({ mode: 'http', chromaUrl: 'http://localhost:8000', collectionName: 'test_col' });
    assert.equal(getStoredChromaConfig().collectionName, 'test_col');
    resetStoredChromaConfig();

    // Phase 3 deterministic ChromaDB memory helpers
    const fpA = computeIncidentFingerprint({
      platform: 'github_actions',
      failedStage: 'Unit Tests',
      errorSignature: 'error TS2345',
      errorMessage: '2026-11-18T09:14:05Z run 550e8400-e29b-41d4-a716-446655440000 at src/auth.ts:42:9',
    });
    const fpB = computeIncidentFingerprint({
      platform: 'github_actions',
      failedStage: 'Unit Tests',
      errorSignature: 'error TS2345',
      errorMessage: '2026-11-19T11:22:33Z run 123e4567-e89b-12d3-a456-426614174000 at src/auth.ts:88:3',
    });
    const fpC = computeIncidentFingerprint({
      platform: 'jenkins',
      failedStage: 'Unit Tests',
      errorSignature: 'error TS2345',
      errorMessage: '2026-11-19T11:22:33Z run 123e4567-e89b-12d3-a456-426614174000 at src/auth.ts:88:3',
    });
    assert.match(fpA, /^fp_[0-9a-f]{24}$/);
    assert.equal(fpA, fpB, 'Identical errors across timestamps/UUIDs/lines must share fingerprint');
    assert.notEqual(fpA, fpC, 'Different platforms must produce distinct fingerprints');

    const dualCols = getDualCollectionNames({
      mode: 'http',
      chromaUrl: 'https://chroma.example.com',
      tenant: '',
      database: '',
      collectionName: 'pipelinemedic_incidents',
    });
    assert.equal(dualCols.baseName, 'pipelinemedic');
    assert.equal(dualCols.incidentsCollection, 'pipelinemedic_incidents');
    assert.equal(dualCols.resolutionsCollection, 'pipelinemedic_resolutions');

    assert.equal(getMinSimilarityThreshold(), 0.75);
    assert.equal(getMinSimilarityThreshold(0.82), 0.82);
    assert.equal(getMinSimilarityThreshold(1.5), 0.99);

    assert.equal(buildMetadataWhereFilter({ failureCategory: 'ALL', platform: 'ALL' }), undefined);
    assert.deepEqual(buildMetadataWhereFilter({ failureCategory: 'DEPENDENCY', platform: 'ALL' }), {
      failureCategory: 'DEPENDENCY',
    });
    assert.deepEqual(buildMetadataWhereFilter({ failureCategory: 'DEPENDENCY', platform: 'jenkins' }), {
      $and: [{ failureCategory: 'DEPENDENCY' }, { platform: 'jenkins' }],
    });

    const chromaStatus = await testChromaConnection();
    assert.equal(chromaStatus.configured, false);
    assert.equal(chromaStatus.connected, false);
    assert.equal(chromaStatus.minSimilarityThreshold, 0.75);
    const chromaSearch = await searchSimilarIncidentsInChroma('npm E404', 3);
    assert.equal(chromaSearch.matches.length, 0);

    assert.equal(deleteInvestigation(invId), true);
    assert.equal(getInvestigationById(invId), null);
    assert.ok(saved.id === invId);

    passed += 4;
    console.log('[PASS] SQLite multi-failure & verified/unverified historical_matches roundtrip (isolated temp DB)');
    console.log('[PASS] Analytics aggregation & Chroma runtime settings roundtrip');
    console.log('[PASS] Phase 3 SHA-256 fingerprint deduplication, dual collection naming, 0.75 threshold & metadata filters');
    console.log('[PASS] Disconnected ChromaDB adapter returns honest unconfigured status & 0 fake matches');
  } catch (err) {
    failed++;
    console.error('[FAIL] SQLite / ChromaDB persistence checks:', err);
  } finally {
    cleanupTempDb();
  }

  console.log('\n================================================================');
  console.log('DETERMINISTIC TEST REPORT');
  console.log('================================================================');
  console.log(`  Passed Tests:                ${passed}`);
  console.log(`  Failed Tests:                ${failed}`);
  console.log(`  Platform Detection Accuracy: ${platformCorrect}/${parserCases.length} (${Math.round((platformCorrect / parserCases.length) * 100)}%)`);
  console.log(`  Parser False Positives:      ${falsePositives}`);
  console.log(`  Parser False Negatives:      ${falseNegatives}`);
  console.log('  Gemini API Requests Used:    0');

  assert.equal(failed, 0, 'All deterministic tests must pass');
}

runDeterministicTests().catch((err) => {
  cleanupTempDb();
  console.error('\nDeterministic test suite failed:', err);
  process.exit(1);
});
