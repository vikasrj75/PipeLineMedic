import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { getStoredChromaConfig } from '../server/db/sqlite.ts';
import {
  deleteProbeDocumentsInChroma,
  getDualCollectionNames,
  indexIncidentInChroma,
  indexVerifiedResolutionInChroma,
  searchSimilarIncidentsInChroma,
  semanticSearchKnowledgeBase,
  testChromaConnection,
} from '../server/services/chromaService.ts';
import { generateFailureEmbedding } from '../server/services/geminiService.ts';

dotenv.config();

async function runLiveChromaVerification(): Promise<void> {
  console.log('================================================================');
  console.log('PipelineMedic — Live Railway ChromaDB Integration Verification');
  console.log('================================================================\n');

  const cfg = getStoredChromaConfig();
  const names = getDualCollectionNames(cfg);
  const status = await testChromaConnection(cfg);

  if (!status.configured || !status.connected) {
    console.log('[BLOCKED] Remote ChromaDB is not configured or unreachable.');
    console.log(`          Endpoint: ${status.endpointLabel}`);
    console.log(`          Details:  ${status.message}`);
    console.log('\nConfigure Railway URL & token in .env (CHROMA_MODE="http", CHROMA_URL, CHROMA_API_KEY) or Settings, then re-run: npm run test:chroma');
    process.exit(1);
  }

  console.log(`[PASS] Connected to ChromaDB at ${status.endpointLabel}`);
  console.log(
    `       Collections verified: ${names.incidentsCollection} (${status.incidentCount ?? 0}), ${names.resolutionsCollection} (${status.resolutionCount ?? 0})`
  );

  // If HTTP mode with auth token, verify /health is open and /api/v2/heartbeat rejects unauthenticated callers
  if (cfg.mode === 'http' && cfg.chromaUrl && cfg.apiKey) {
    const base = cfg.chromaUrl.replace(/\/+$/, '');
    const healthRes = await fetch(`${base}/health`, { signal: AbortSignal.timeout(8000) });
    assert.equal(healthRes.status, 200, `Expected GET /health -> 200, got ${healthRes.status}`);
    console.log('[PASS] Railway /health readiness probe returned HTTP 200');

    const unauthRes = await fetch(`${base}/api/v2/heartbeat`, { signal: AbortSignal.timeout(8000) });
    assert.equal(
      unauthRes.status,
      401,
      `Expected unauthenticated /api/v2/heartbeat -> 401, got ${unauthRes.status}`
    );
    console.log('[PASS] Auth proxy rejected unauthenticated /api/v2/heartbeat with HTTP 401');
  }

  if (!process.env.GEMINI_API_KEY?.trim()) {
    console.log('[BLOCKED] GEMINI_API_KEY missing; cannot generate live gemini-embedding-2 vector.');
    process.exit(1);
  }

  const probeSuffix = crypto.randomUUID().slice(0, 8);
  const probeStage = `railway_probe_${probeSuffix}`;
  const probeTitle = `Railway ChromaDB Probe Error ${probeSuffix}`;
  const probeSignature = `ERR_RAILWAY_PROBE_${probeSuffix}`;
  const probeDoc = [
    'Platform: github_actions',
    `Stage: ${probeStage}`,
    'Category: DEPENDENCY',
    `Title: ${probeTitle}`,
    `Signature: ${probeSignature}`,
    'Error: Cannot resolve private registry dependency during npm ci',
    'Root Cause: Missing registry auth token in CI workflow environment.',
  ].join('\n');

  let probeFingerprint: string | undefined;
  let probeResolutionId: string | undefined;

  try {
    // 1. Generate real Gemini embedding once (reused across index + search assertions)
    const embedding = await generateFailureEmbedding(probeDoc);
    assert.ok(embedding.length > 0, 'Expected non-empty Gemini embedding vector');
    console.log(`[PASS] Generated live gemini-embedding-2 vector (${embedding.length} dimensions)`);

    // 2. Insert incident into <prefix>_incidents
    const idx1 = await indexIncidentInChroma({
      id: `fail_probe_${probeSuffix}_1`,
      failedStage: probeStage,
      failureTitle: probeTitle,
      failureCategory: 'DEPENDENCY',
      errorSignature: probeSignature,
      errorMessage: 'Cannot resolve private registry dependency during npm ci',
      rootCause: 'Missing registry auth token in CI workflow environment.',
      platform: 'github_actions',
      severity: 'HIGH',
      searchableDocument: probeDoc,
      embedding,
    });
    assert.equal(idx1.indexed, true, idx1.message);
    assert.equal(idx1.deduplicated, false, 'First probe insert should not be flagged duplicate');
    probeFingerprint = idx1.fingerprint;
    console.log(`[PASS] Indexed probe incident into ${names.incidentsCollection} (${probeFingerprint})`);

    // 3. Re-index identical incident at different line/timestamp to verify SHA-256 deduplication
    const idx2 = await indexIncidentInChroma({
      id: `fail_probe_${probeSuffix}_2`,
      failedStage: probeStage,
      failureTitle: probeTitle,
      failureCategory: 'DEPENDENCY',
      errorSignature: probeSignature,
      errorMessage: '2026-11-19T12:00:00Z Cannot resolve private registry dependency during npm ci',
      rootCause: 'Missing registry auth token in CI workflow environment.',
      platform: 'github_actions',
      severity: 'HIGH',
      searchableDocument: probeDoc,
      embedding,
    });
    assert.equal(idx2.indexed, true, idx2.message);
    assert.equal(idx2.deduplicated, true, 'Repeated identical error must deduplicate via fingerprint');
    console.log('[PASS] Verified SHA-256 fingerprint deduplication (occurrenceCount incremented)');

    // 4. Semantic query against <prefix>_incidents (>= 0.75 cosine similarity)
    const search1 = await searchSimilarIncidentsInChroma(probeDoc, 4, {
      failureCategory: 'DEPENDENCY',
      platform: 'github_actions',
    }, embedding);
    assert.equal(search1.available, true, search1.statusMessage);
    const incHit = search1.matches.find((m) => m.chromaDocumentId === probeFingerprint);
    assert.ok(incHit, 'Expected probe incident in semantic search results');
    assert.equal(incHit.verified, false);
    assert.ok(incHit.similarityScore >= 0.75, `Expected score >= 0.75, got ${incHit.similarityScore}`);
    console.log(`[PASS] Recalled prior_incident with ${Math.round(incHit.similarityScore * 100)}% cosine match`);

    // 5. Promote human-verified resolution into <prefix>_resolutions
    const promoted = await indexVerifiedResolutionInChroma({
      id: `fail_probe_${probeSuffix}_1`,
      incidentFingerprint: probeFingerprint,
      failedStage: probeStage,
      failureTitle: probeTitle,
      failureCategory: 'DEPENDENCY',
      errorSignature: probeSignature,
      rootCause: 'Missing registry auth token in CI workflow environment.',
      resolution: 'Set NODE_AUTH_TOKEN in workflow secrets and retry npm ci.',
      platform: 'github_actions',
      severity: 'HIGH',
      approvalStatus: 'resolved',
      embedding,
    });
    assert.equal(promoted.indexed, true, promoted.message);
    probeResolutionId = promoted.documentId;
    console.log(`[PASS] Promoted verified fix into ${names.resolutionsCollection} (${probeResolutionId})`);

    // 6. Verify prioritized recall + metadata scope filtering
    const kbVerified = await semanticSearchKnowledgeBase(probeDoc, 5, {
      scope: 'verified_resolutions',
      failureCategory: 'DEPENDENCY',
      platform: 'github_actions',
    });
    const resHit = kbVerified.entries.find((e) => e.id === probeResolutionId);
    assert.ok(resHit, 'Expected promoted verified fix when filtering verified_resolutions');
    assert.equal(resHit.verified, true);
    console.log('[PASS] Verified metadata + scope filtering returned promoted resolution cleanly');

    console.log('\n================================================================');
    console.log('LIVE RAILWAY CHROMADB INTEGRATION TEST REPORT: ALL CHECKS PASSED');
    console.log('================================================================');
  } finally {
    await deleteProbeDocumentsInChroma({
      incidentFingerprint: probeFingerprint,
      resolutionDocId: probeResolutionId,
    });
  }
}

runLiveChromaVerification().catch((err) => {
  console.error('\n[FAIL] Live Railway ChromaDB verification failed:', err);
  process.exit(1);
});
