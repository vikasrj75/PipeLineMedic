import crypto from 'node:crypto';
import { ChromaClient, CloudClient, IncludeEnum } from 'chromadb';
import type { Collection } from 'chromadb';
import type {
  ChromaConfig,
  ChromaConnectionStatus,
  HistoricalMatchSource,
  KnowledgeEntry,
} from '../../src/types/investigation.ts';
import { getStoredChromaConfig } from '../db/sqlite.ts';
import { generateFailureEmbedding } from './geminiService.ts';
import type { HistoricalMatchSummary } from './geminiService.ts';

export type ChromaWhereFilter = Parameters<Collection['query']>[0]['where'];

export interface ChromaFilterOptions {
  failureCategory?: string;
  platform?: string;
  scope?: 'all' | 'verified_resolutions' | 'prior_incidents';
  minSimilarity?: number;
}

export interface ChromaVectorAdapter {
  testConnection(overrideConfig?: ChromaConfig): Promise<ChromaConnectionStatus>;
  searchSimilarIncidents(
    queryText: string,
    nResults?: number,
    filters?: ChromaFilterOptions,
    precomputedEmbedding?: number[]
  ): Promise<{
    available: boolean;
    statusMessage: string;
    matches: HistoricalMatchSummary[];
    embedding?: number[];
    filteredBelowThresholdCount?: number;
  }>;
  indexIncident(params: {
    id: string;
    failedStage?: string;
    failureTitle: string;
    failureCategory: string;
    errorSignature: string;
    errorMessage?: string;
    rootCause: string;
    platform: string;
    severity: string;
    searchableDocument: string;
    embedding?: number[];
  }): Promise<{ indexed: boolean; deduplicated?: boolean; fingerprint?: string; message: string }>;
  indexVerifiedResolution(params: {
    id: string;
    incidentFingerprint?: string;
    failedStage?: string;
    failureTitle: string;
    failureCategory: string;
    errorSignature: string;
    errorMessage?: string;
    rootCause: string;
    resolution: string;
    platform: string;
    severity: string;
    approvalStatus?: string;
    searchableDocument?: string;
    embedding?: number[];
  }): Promise<{ indexed: boolean; documentId?: string; message: string }>;
  updateIncidentResolution(params: {
    id: string;
    resolution: string;
    incidentFingerprint?: string;
    failureTitle?: string;
    failureCategory?: string;
    errorSignature?: string;
    rootCause?: string;
    platform?: string;
    severity?: string;
  }): Promise<{ updated: boolean; message: string }>;
  listKnowledgeEntries(
    limit?: number,
    filters?: ChromaFilterOptions
  ): Promise<{
    status: ChromaConnectionStatus;
    entries: KnowledgeEntry[];
  }>;
  semanticSearchKnowledge(
    query: string,
    limit?: number,
    filters?: ChromaFilterOptions
  ): Promise<{
    status: ChromaConnectionStatus;
    entries: KnowledgeEntry[];
    filteredBelowThresholdCount?: number;
  }>;
}

const CHROMA_REQUEST_TIMEOUT_MS = 10000;
const DEFAULT_MIN_SIMILARITY = 0.75;

export function getMinSimilarityThreshold(override?: number): number {
  if (typeof override === 'number' && !Number.isNaN(override)) {
    return Math.max(0.1, Math.min(0.99, override));
  }
  const raw = Number(process.env.CHROMA_MIN_SIMILARITY);
  if (!Number.isNaN(raw) && raw >= 0.1 && raw <= 0.99) {
    return raw;
  }
  return DEFAULT_MIN_SIMILARITY;
}

export function getDualCollectionNames(cfg: ChromaConfig): {
  baseName: string;
  incidentsCollection: string;
  resolutionsCollection: string;
} {
  const rawBase = (cfg.collectionName || 'pipelinemedic').trim() || 'pipelinemedic';
  const baseName = rawBase.replace(/_(?:incidents|resolutions)$/i, '');
  return {
    baseName,
    incidentsCollection: `${baseName}_incidents`,
    resolutionsCollection: `${baseName}_resolutions`,
  };
}

export function computeIncidentFingerprint(params: {
  platform: string;
  failedStage?: string;
  errorSignature: string;
  errorMessage?: string;
}): string {
  const normalizeText = (v: string): string =>
    v
      .toLowerCase()
      .replace(/\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}:\d{2}(?:\.\d+)?z?/gi, '<ts>')
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
      .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
      .replace(/:\d+(?::\d+)?/g, ':<line>')
      .replace(/\s+/g, ' ')
      .trim();

  const canonical = [
    params.platform.toLowerCase().trim(),
    normalizeText(params.failedStage || ''),
    normalizeText(params.errorSignature),
    normalizeText((params.errorMessage || '').slice(0, 220)),
  ].join('|');

  const digest = crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24);
  return `fp_${digest}`;
}

export function buildMetadataWhereFilter(filters?: {
  failureCategory?: string;
  platform?: string;
}): ChromaWhereFilter {
  if (!filters) return undefined;
  const clauses: Array<Record<string, string>> = [];

  if (filters.failureCategory && filters.failureCategory !== 'ALL') {
    clauses.push({ failureCategory: filters.failureCategory });
  }
  if (filters.platform && filters.platform !== 'ALL') {
    clauses.push({ platform: filters.platform });
  }

  if (clauses.length === 0) return undefined;
  if (clauses.length === 1) return clauses[0];
  return { $and: clauses };
}

function parseHttpUrl(rawUrl: string): { host: string; port: number; ssl: boolean } {
  const normalized =
    rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
      ? rawUrl
      : `http://${rawUrl}`;
  const parsed = new URL(normalized);
  const ssl = parsed.protocol === 'https:';
  const port = parsed.port ? Number(parsed.port) : ssl ? 443 : 8000;
  return {
    host: parsed.hostname,
    port,
    ssl,
  };
}

function describeConfigMissing(cfg: ChromaConfig): string | null {
  if (cfg.mode === 'unconfigured') {
    return 'ChromaDB is not configured. Set CHROMA_URL (hosted HTTPS server) or Chroma Cloud credentials in .env or Settings.';
  }
  if (cfg.mode === 'http' && !cfg.chromaUrl) {
    return 'ChromaDB HTTP URL is missing. Provide a reachable server URL (e.g. https://chromadb.up.railway.app) in Settings.';
  }
  if (cfg.mode === 'cloud') {
    if (!cfg.apiKey || !cfg.tenant || !cfg.database) {
      return 'Chroma Cloud configuration is incomplete. API Key, Tenant, and Database are required.';
    }
  }
  return null;
}

function buildChromaClient(cfg: ChromaConfig): ChromaClient | CloudClient {
  const fetchOptions: RequestInit = {
    signal: AbortSignal.timeout(CHROMA_REQUEST_TIMEOUT_MS),
  };

  if (cfg.mode === 'cloud') {
    return new CloudClient({
      apiKey: cfg.apiKey,
      tenant: cfg.tenant,
      database: cfg.database,
      fetchOptions,
    });
  }

  const { host, port, ssl } = parseHttpUrl(cfg.chromaUrl);
  const headers: Record<string, string> = {};
  if (cfg.apiKey) {
    headers['x-chroma-token'] = cfg.apiKey;
    headers['Authorization'] = `Bearer ${cfg.apiKey}`;
  }

  return new ChromaClient({
    host,
    port,
    ssl,
    tenant: cfg.tenant || undefined,
    database: cfg.database || undefined,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    fetchOptions,
  });
}

async function getDualCollections(cfg: ChromaConfig): Promise<{
  incidentsCol: Collection;
  resolutionsCol: Collection;
  names: ReturnType<typeof getDualCollectionNames>;
}> {
  const client = buildChromaClient(cfg);
  const names = getDualCollectionNames(cfg);
  const [incidentsCol, resolutionsCol] = await Promise.all([
    client.getOrCreateCollection({
      name: names.incidentsCollection,
      metadata: { 'hnsw:space': 'cosine' },
      embeddingFunction: null,
    }),
    client.getOrCreateCollection({
      name: names.resolutionsCollection,
      metadata: { 'hnsw:space': 'cosine' },
      embeddingFunction: null,
    }),
  ]);
  return { incidentsCol, resolutionsCol, names };
}

export function maskChromaConfig(cfg: ChromaConfig): ChromaConfig {
  const hasApiKey = Boolean(cfg.apiKey && cfg.apiKey.length > 0);
  const apiKeyPreview =
    hasApiKey && cfg.apiKey
      ? cfg.apiKey.length > 8
        ? `${cfg.apiKey.slice(0, 4)}••••${cfg.apiKey.slice(-4)}`
        : '••••••••'
      : '';

  return {
    mode: cfg.mode,
    chromaUrl: cfg.chromaUrl,
    hasApiKey,
    apiKeyPreview,
    tenant: cfg.tenant,
    database: cfg.database,
    collectionName: getDualCollectionNames(cfg).baseName,
  };
}

export async function testChromaConnection(
  overrideConfig?: ChromaConfig
): Promise<ChromaConnectionStatus> {
  const cfg = overrideConfig ?? getStoredChromaConfig();
  const { baseName } = getDualCollectionNames(cfg);
  const minSimilarityThreshold = getMinSimilarityThreshold();
  const endpointLabel =
    cfg.mode === 'cloud'
      ? `Chroma Cloud (${cfg.tenant || '—'}/${cfg.database || '—'})`
      : cfg.mode === 'http'
        ? cfg.chromaUrl || 'HTTP endpoint unset'
        : 'Not configured';

  const missingMsg = describeConfigMissing(cfg);
  if (missingMsg) {
    return {
      configured: false,
      connected: false,
      mode: cfg.mode,
      collectionName: baseName,
      documentCount: null,
      incidentCount: null,
      resolutionCount: null,
      minSimilarityThreshold,
      message: missingMsg,
      endpointLabel,
    };
  }

  try {
    const client = buildChromaClient(cfg);
    await client.heartbeat();
    const { incidentsCol, resolutionsCol } = await getDualCollections(cfg);
    const [incidentCount, resolutionCount] = await Promise.all([
      incidentsCol.count(),
      resolutionsCol.count(),
    ]);
    const totalCount = incidentCount + resolutionCount;

    return {
      configured: true,
      connected: true,
      mode: cfg.mode,
      collectionName: baseName,
      documentCount: totalCount,
      incidentCount,
      resolutionCount,
      minSimilarityThreshold,
      message: `Connected to ChromaDB (${incidentCount} incident vector${incidentCount === 1 ? '' : 's'}, ${resolutionCount} verified fix${resolutionCount === 1 ? '' : 'es'} · threshold ${Math.round(minSimilarityThreshold * 100)}%).`,
      endpointLabel,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unknown connection error';
    return {
      configured: true,
      connected: false,
      mode: cfg.mode,
      collectionName: baseName,
      documentCount: null,
      incidentCount: null,
      resolutionCount: null,
      minSimilarityThreshold,
      message: `ChromaDB connection failed: ${reason}`,
      endpointLabel,
    };
  }
}

function cosineDistanceToSimilarity(distance: unknown): number {
  const d = typeof distance === 'number' && !Number.isNaN(distance) ? distance : 1;
  return Math.max(0, Math.min(1, Number((1 - d).toFixed(4))));
}

export async function searchSimilarIncidentsInChroma(
  queryText: string,
  nResults = 4,
  filters?: ChromaFilterOptions,
  precomputedEmbedding?: number[]
): Promise<{
  available: boolean;
  statusMessage: string;
  matches: HistoricalMatchSummary[];
  embedding?: number[];
  filteredBelowThresholdCount?: number;
}> {
  const cfg = getStoredChromaConfig();
  const missingMsg = describeConfigMissing(cfg);
  if (missingMsg) {
    return {
      available: false,
      statusMessage: missingMsg,
      matches: [],
    };
  }

  const minThreshold = getMinSimilarityThreshold(filters?.minSimilarity);
  const whereFilter = buildMetadataWhereFilter(filters);

  try {
    const { incidentsCol, resolutionsCol } = await getDualCollections(cfg);
    const [incidentCount, resolutionCount] = await Promise.all([
      incidentsCol.count(),
      resolutionsCol.count(),
    ]);

    // Generate query embedding once when ChromaDB is reachable (even if collections are empty so caller can reuse it for indexing)
    const queryEmbedding = precomputedEmbedding ?? (await generateFailureEmbedding(queryText));

    if (incidentCount === 0 && resolutionCount === 0) {
      return {
        available: true,
        statusMessage: 'Connected to ChromaDB. Dual collections currently have 0 indexed vectors.',
        matches: [],
        embedding: queryEmbedding,
        filteredBelowThresholdCount: 0,
      };
    }

    const candidates: Array<HistoricalMatchSummary & { fingerprint?: string }> = [];
    let filteredBelowThresholdCount = 0;

    // Query verified resolutions first (unless scope excludes them)
    if (filters?.scope !== 'prior_incidents' && resolutionCount > 0) {
      const resQuery = await resolutionsCol.query({
        queryEmbeddings: [queryEmbedding],
        nResults: Math.min(nResults, resolutionCount),
        where: whereFilter,
        include: [IncludeEnum.metadatas, IncludeEnum.distances],
      });

      const ids = resQuery.ids?.[0] ?? [];
      const metas = resQuery.metadatas?.[0] ?? [];
      const dists = resQuery.distances?.[0] ?? [];

      ids.forEach((docId, idx) => {
        const score = cosineDistanceToSimilarity(dists[idx]);
        if (score < minThreshold) {
          filteredBelowThresholdCount++;
          return;
        }
        const meta = (metas[idx] ?? {}) as Record<string, unknown>;
        candidates.push({
          chromaDocumentId: String(docId),
          similarityScore: score,
          matchSource: 'verified_resolution',
          verified: true,
          occurrenceCount: Number(meta.occurrenceCount ?? 1),
          matchedTitle: String(meta.failureTitle ?? 'Verified CI/CD Resolution'),
          matchedCategory: String(meta.failureCategory ?? 'UNKNOWN'),
          matchedSignature: String(meta.errorSignature ?? 'N/A'),
          matchedRootCause: String(meta.rootCause ?? 'No root cause stored'),
          matchedResolution: String(meta.resolution ?? ''),
          matchedPlatform: String(meta.platform ?? 'unknown'),
          fingerprint: meta.incidentFingerprint ? String(meta.incidentFingerprint) : undefined,
        });
      });
    }

    // Query unverified prior incidents (unless scope is verified_resolutions only)
    if (filters?.scope !== 'verified_resolutions' && incidentCount > 0) {
      const incQuery = await incidentsCol.query({
        queryEmbeddings: [queryEmbedding],
        nResults: Math.min(nResults, incidentCount),
        where: whereFilter,
        include: [IncludeEnum.metadatas, IncludeEnum.distances],
      });

      const ids = incQuery.ids?.[0] ?? [];
      const metas = incQuery.metadatas?.[0] ?? [];
      const dists = incQuery.distances?.[0] ?? [];

      const coveredFingerprints = new Set(
        candidates.map((c) => c.fingerprint).filter((f): f is string => Boolean(f))
      );

      ids.forEach((docId, idx) => {
        const score = cosineDistanceToSimilarity(dists[idx]);
        if (score < minThreshold) {
          filteredBelowThresholdCount++;
          return;
        }
        const meta = (metas[idx] ?? {}) as Record<string, unknown>;
        const fp = meta.fingerprint ? String(meta.fingerprint) : String(docId);
        // Avoid duplicating an incident if its verified resolution is already surfaced
        if (coveredFingerprints.has(fp)) {
          return;
        }
        candidates.push({
          chromaDocumentId: String(docId),
          similarityScore: score,
          matchSource: 'prior_incident',
          verified: false,
          occurrenceCount: Number(meta.occurrenceCount ?? 1),
          matchedTitle: String(meta.failureTitle ?? 'Prior CI/CD Incident'),
          matchedCategory: String(meta.failureCategory ?? 'UNKNOWN'),
          matchedSignature: String(meta.errorSignature ?? 'N/A'),
          matchedRootCause: String(meta.rootCause ?? 'No root cause stored'),
          matchedResolution: 'Awaiting human-verified resolution',
          matchedPlatform: String(meta.platform ?? 'unknown'),
          fingerprint: fp,
        });
      });
    }

    // Prioritize verified fixes first, then sort by highest cosine similarity
    candidates.sort((a, b) => {
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return b.similarityScore - a.similarityScore;
    });

    const topMatches: HistoricalMatchSummary[] = candidates
      .slice(0, nResults)
      .map(({ fingerprint: _fp, ...rest }) => rest);

    const verifiedCount = topMatches.filter((m) => m.verified).length;
    const statusMessage =
      topMatches.length > 0
        ? `Retrieved ${topMatches.length} ChromaDB match${topMatches.length === 1 ? '' : 'es'} >= ${Math.round(minThreshold * 100)}% (${verifiedCount} verified fix${verifiedCount === 1 ? '' : 'es'}).`
        : `Connected to ChromaDB. No historical matches exceeded the ${Math.round(minThreshold * 100)}% similarity threshold${filteredBelowThresholdCount > 0 ? ` (${filteredBelowThresholdCount} below threshold excluded)` : ''}.`;

    return {
      available: true,
      statusMessage,
      matches: topMatches,
      embedding: queryEmbedding,
      filteredBelowThresholdCount,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unknown ChromaDB query error';
    return {
      available: false,
      statusMessage: `ChromaDB vector search unavailable: ${reason}`,
      matches: [],
    };
  }
}

export async function indexIncidentInChroma(params: {
  id: string;
  failedStage?: string;
  failureTitle: string;
  failureCategory: string;
  errorSignature: string;
  errorMessage?: string;
  rootCause: string;
  platform: string;
  severity: string;
  searchableDocument: string;
  embedding?: number[];
}): Promise<{ indexed: boolean; deduplicated?: boolean; fingerprint?: string; message: string }> {
  const cfg = getStoredChromaConfig();
  const missingMsg = describeConfigMissing(cfg);
  if (missingMsg) {
    return {
      indexed: false,
      message: missingMsg,
    };
  }

  try {
    const { incidentsCol, names } = await getDualCollections(cfg);
    const fingerprint = computeIncidentFingerprint({
      platform: params.platform,
      failedStage: params.failedStage,
      errorSignature: params.errorSignature,
      errorMessage: params.errorMessage,
    });

    // Duplicate prevention: inspect deterministic fingerprint ID in incidents collection
    const existing = await incidentsCol.get({
      ids: [fingerprint],
      include: [IncludeEnum.metadatas],
    });

    const now = new Date().toISOString();

    if (existing.ids && existing.ids.length > 0) {
      const prevMeta = (existing.metadatas?.[0] ?? {}) as Record<string, string | number | boolean>;
      const nextCount = Number(prevMeta.occurrenceCount ?? 1) + 1;
      await incidentsCol.update({
        ids: [fingerprint],
        metadatas: [
          {
            ...prevMeta,
            occurrenceCount: nextCount,
            lastSeenAt: now,
            latestFailureId: params.id,
          },
        ],
      });

      return {
        indexed: true,
        deduplicated: true,
        fingerprint,
        message: `Deduplicated identical incident fingerprint in "${names.incidentsCollection}" (seen ${nextCount} times).`,
      };
    }

    const embedding = params.embedding ?? (await generateFailureEmbedding(params.searchableDocument));

    await incidentsCol.upsert({
      ids: [fingerprint],
      embeddings: [embedding],
      documents: [params.searchableDocument],
      metadatas: [
        {
          fingerprint,
          latestFailureId: params.id,
          failureTitle: params.failureTitle,
          failureCategory: params.failureCategory,
          errorSignature: params.errorSignature,
          rootCause: params.rootCause.slice(0, 1000),
          resolution: '',
          platform: params.platform,
          severity: params.severity,
          recordType: 'prior_incident',
          verified: false,
          occurrenceCount: 1,
          createdAt: now,
          lastSeenAt: now,
        },
      ],
    });

    return {
      indexed: true,
      deduplicated: false,
      fingerprint,
      message: `Indexed unique incident fingerprint in ChromaDB collection "${names.incidentsCollection}".`,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unknown ChromaDB indexing error';
    return {
      indexed: false,
      message: `ChromaDB indexing failed: ${reason}`,
    };
  }
}

export async function indexVerifiedResolutionInChroma(params: {
  id: string;
  incidentFingerprint?: string;
  failedStage?: string;
  failureTitle: string;
  failureCategory: string;
  errorSignature: string;
  errorMessage?: string;
  rootCause: string;
  resolution: string;
  platform: string;
  severity: string;
  approvalStatus?: string;
  searchableDocument?: string;
  embedding?: number[];
}): Promise<{ indexed: boolean; documentId?: string; message: string }> {
  const cfg = getStoredChromaConfig();
  const missingMsg = describeConfigMissing(cfg);
  if (missingMsg) {
    return {
      indexed: false,
      message: missingMsg,
    };
  }

  const cleanResolution = params.resolution.trim();
  if (!cleanResolution) {
    return {
      indexed: false,
      message: 'Verified resolution text is empty; skipping verified resolution promotion.',
    };
  }

  try {
    const { incidentsCol, resolutionsCol, names } = await getDualCollections(cfg);
    const fingerprint =
      params.incidentFingerprint ||
      computeIncidentFingerprint({
        platform: params.platform,
        failedStage: params.failedStage,
        errorSignature: params.errorSignature,
        errorMessage: params.errorMessage,
      });

    const resolutionDocId = `res_${fingerprint.replace(/^fp_/, '')}`;
    const now = new Date().toISOString();

    const docText =
      params.searchableDocument ||
      [
        `Title: ${params.failureTitle}`,
        `Category: ${params.failureCategory}`,
        `Platform: ${params.platform}`,
        `Error Signature: ${params.errorSignature}`,
        `Root Cause: ${params.rootCause}`,
        `Verified Resolution: ${cleanResolution}`,
      ].join('\n');

    const embedding = params.embedding ?? (await generateFailureEmbedding(docText));

    await resolutionsCol.upsert({
      ids: [resolutionDocId],
      embeddings: [embedding],
      documents: [docText],
      metadatas: [
        {
          incidentFingerprint: fingerprint,
          failureId: params.id,
          failureTitle: params.failureTitle,
          failureCategory: params.failureCategory,
          errorSignature: params.errorSignature,
          rootCause: params.rootCause.slice(0, 1000),
          resolution: cleanResolution.slice(0, 1000),
          platform: params.platform,
          severity: params.severity,
          recordType: 'verified_resolution',
          verified: true,
          approvalStatus: params.approvalStatus || 'resolved',
          createdAt: now,
          verifiedAt: now,
        },
      ],
    });

    // Mark matching incident record as having a verified fix without polluting unverified fixes
    const incExisting = await incidentsCol.get({
      ids: [fingerprint],
      include: [IncludeEnum.metadatas],
    });
    if (incExisting.ids && incExisting.ids.length > 0) {
      const prevMeta = (incExisting.metadatas?.[0] ?? {}) as Record<string, string | number | boolean>;
      await incidentsCol.update({
        ids: [fingerprint],
        metadatas: [
          {
            ...prevMeta,
            hasVerifiedResolution: true,
            lastSeenAt: now,
          },
        ],
      });
    }

    return {
      indexed: true,
      documentId: resolutionDocId,
      message: `Promoted verified resolution into ChromaDB collection "${names.resolutionsCollection}".`,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unknown ChromaDB resolution indexing error';
    return {
      indexed: false,
      message: `ChromaDB resolution promotion failed: ${reason}`,
    };
  }
}

export async function updateIncidentResolutionInChroma(params: {
  id: string;
  resolution: string;
  incidentFingerprint?: string;
  failureTitle?: string;
  failureCategory?: string;
  errorSignature?: string;
  rootCause?: string;
  platform?: string;
  severity?: string;
}): Promise<{ updated: boolean; message: string }> {
  const res = await indexVerifiedResolutionInChroma({
    id: params.id,
    incidentFingerprint: params.incidentFingerprint,
    failureTitle: params.failureTitle || 'Resolved CI/CD Failure',
    failureCategory: params.failureCategory || 'CONFIGURATION',
    errorSignature: params.errorSignature || params.id,
    rootCause: params.rootCause || 'Engineer-verified incident resolution.',
    resolution: params.resolution,
    platform: params.platform || 'unknown',
    severity: params.severity || 'MEDIUM',
    approvalStatus: 'resolved',
  });
  return {
    updated: res.indexed,
    message: res.message,
  };
}

function mapRawEntry(
  id: string,
  doc: string | null | undefined,
  meta: Record<string, unknown> | null | undefined,
  matchSource: HistoricalMatchSource,
  similarityScore?: number
): KnowledgeEntry {
  const m = meta ?? {};
  const isVerified = matchSource === 'verified_resolution' || Boolean(m.verified);
  return {
    id: String(id),
    document: String(doc ?? ''),
    similarityScore,
    matchSource,
    verified: isVerified,
    occurrenceCount: m.occurrenceCount ? Number(m.occurrenceCount) : 1,
    fingerprint: m.fingerprint
      ? String(m.fingerprint)
      : m.incidentFingerprint
        ? String(m.incidentFingerprint)
        : undefined,
    failureTitle: String(m.failureTitle ?? 'Indexed CI/CD Incident'),
    failureCategory: String(m.failureCategory ?? 'UNKNOWN'),
    errorSignature: String(m.errorSignature ?? ''),
    rootCause: String(m.rootCause ?? ''),
    resolution: isVerified
      ? String(m.resolution ?? '')
      : 'Unverified prior occurrence — awaiting engineer resolution',
    platform: String(m.platform ?? 'unknown'),
    severity: String(m.severity ?? 'MEDIUM'),
    createdAt: String(m.verifiedAt ?? m.lastSeenAt ?? m.createdAt ?? ''),
  };
}

export async function listKnowledgeBaseEntries(
  limit = 50,
  filters?: ChromaFilterOptions
): Promise<{
  status: ChromaConnectionStatus;
  entries: KnowledgeEntry[];
}> {
  const status = await testChromaConnection();
  if (!status.connected) {
    return { status, entries: [] };
  }

  try {
    const cfg = getStoredChromaConfig();
    const { incidentsCol, resolutionsCol } = await getDualCollections(cfg);
    const where = buildMetadataWhereFilter(filters);
    const entries: KnowledgeEntry[] = [];

    if (filters?.scope !== 'prior_incidents') {
      const resGet = await resolutionsCol.get({
        limit,
        where,
        include: [IncludeEnum.documents, IncludeEnum.metadatas],
      });
      (resGet.ids ?? []).forEach((id, idx) => {
        entries.push(
          mapRawEntry(
            id,
            resGet.documents?.[idx],
            resGet.metadatas?.[idx] as Record<string, unknown>,
            'verified_resolution'
          )
        );
      });
    }

    if (filters?.scope !== 'verified_resolutions') {
      const incGet = await incidentsCol.get({
        limit,
        where,
        include: [IncludeEnum.documents, IncludeEnum.metadatas],
      });
      (incGet.ids ?? []).forEach((id, idx) => {
        entries.push(
          mapRawEntry(
            id,
            incGet.documents?.[idx],
            incGet.metadatas?.[idx] as Record<string, unknown>,
            'prior_incident'
          )
        );
      });
    }

    entries.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return { status, entries: entries.slice(0, limit) };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Failed to list ChromaDB collections';
    return {
      status: { ...status, connected: false, message: reason },
      entries: [],
    };
  }
}

export async function semanticSearchKnowledgeBase(
  query: string,
  limit = 10,
  filters?: ChromaFilterOptions
): Promise<{
  status: ChromaConnectionStatus;
  entries: KnowledgeEntry[];
  filteredBelowThresholdCount?: number;
}> {
  const status = await testChromaConnection();
  if (!status.connected) {
    return { status, entries: [] };
  }

  try {
    const cfg = getStoredChromaConfig();
    const { incidentsCol, resolutionsCol } = await getDualCollections(cfg);
    const minThreshold = getMinSimilarityThreshold(filters?.minSimilarity);
    const where = buildMetadataWhereFilter(filters);

    const [incCount, resCount] = await Promise.all([
      incidentsCol.count(),
      resolutionsCol.count(),
    ]);
    if (incCount === 0 && resCount === 0) {
      return { status, entries: [], filteredBelowThresholdCount: 0 };
    }

    const queryEmbedding = await generateFailureEmbedding(query);
    const entries: KnowledgeEntry[] = [];
    let filteredBelowThresholdCount = 0;

    if (filters?.scope !== 'prior_incidents' && resCount > 0) {
      const resQuery = await resolutionsCol.query({
        queryEmbeddings: [queryEmbedding],
        nResults: Math.min(limit, resCount),
        where,
        include: [IncludeEnum.documents, IncludeEnum.metadatas, IncludeEnum.distances],
      });
      const ids = resQuery.ids?.[0] ?? [];
      ids.forEach((id, idx) => {
        const score = cosineDistanceToSimilarity(resQuery.distances?.[0]?.[idx]);
        if (score < minThreshold) {
          filteredBelowThresholdCount++;
          return;
        }
        entries.push(
          mapRawEntry(
            id,
            resQuery.documents?.[0]?.[idx],
            resQuery.metadatas?.[0]?.[idx] as Record<string, unknown>,
            'verified_resolution',
            score
          )
        );
      });
    }

    if (filters?.scope !== 'verified_resolutions' && incCount > 0) {
      const incQuery = await incidentsCol.query({
        queryEmbeddings: [queryEmbedding],
        nResults: Math.min(limit, incCount),
        where,
        include: [IncludeEnum.documents, IncludeEnum.metadatas, IncludeEnum.distances],
      });
      const ids = incQuery.ids?.[0] ?? [];
      ids.forEach((id, idx) => {
        const score = cosineDistanceToSimilarity(incQuery.distances?.[0]?.[idx]);
        if (score < minThreshold) {
          filteredBelowThresholdCount++;
          return;
        }
        entries.push(
          mapRawEntry(
            id,
            incQuery.documents?.[0]?.[idx],
            incQuery.metadatas?.[0]?.[idx] as Record<string, unknown>,
            'prior_incident',
            score
          )
        );
      });
    }

    entries.sort((a, b) => {
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return (b.similarityScore ?? 0) - (a.similarityScore ?? 0);
    });

    return {
      status,
      entries: entries.slice(0, limit),
      filteredBelowThresholdCount,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Semantic search failed';
    return {
      status: { ...status, connected: false, message: reason },
      entries: [],
    };
  }
}

export async function deleteProbeDocumentsInChroma(params: {
  incidentFingerprint?: string;
  resolutionDocId?: string;
}): Promise<void> {
  const cfg = getStoredChromaConfig();
  if (describeConfigMissing(cfg)) return;
  const { incidentsCol, resolutionsCol } = await getDualCollections(cfg);
  if (params.incidentFingerprint) {
    await incidentsCol.delete({ ids: [params.incidentFingerprint] }).catch(() => {});
  }
  if (params.resolutionDocId) {
    await resolutionsCol.delete({ ids: [params.resolutionDocId] }).catch(() => {});
  }
}

export const chromaAdapter: ChromaVectorAdapter = {
  testConnection: testChromaConnection,
  searchSimilarIncidents: searchSimilarIncidentsInChroma,
  indexIncident: indexIncidentInChroma,
  indexVerifiedResolution: indexVerifiedResolutionInChroma,
  updateIncidentResolution: updateIncidentResolutionInChroma,
  listKnowledgeEntries: listKnowledgeBaseEntries,
  semanticSearchKnowledge: semanticSearchKnowledgeBase,
};
