import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AnalyticsSummary,
  ApprovalStatus,
  ChromaConfig,
  ChromaMode,
  CicdPlatform,
  FailureCategory,
  HistoricalMatch,
  Investigation,
  InvestigationSummary,
  IsolatedFailure,
  SeverityLevel,
} from '../../src/types/investigation.ts';

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  const dbPath = process.env.SQLITE_DB_PATH || path.resolve(process.cwd(), 'data/pipelinemedic.db');
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS investigations (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      source_type TEXT NOT NULL,
      platform TEXT NOT NULL,
      status TEXT NOT NULL,
      raw_log TEXT NOT NULL,
      total_failures INTEGER NOT NULL DEFAULT 0,
      primary_category TEXT,
      highest_severity TEXT,
      approval_status TEXT NOT NULL DEFAULT 'pending',
      human_notes TEXT,
      chroma_indexed INTEGER NOT NULL DEFAULT 0,
      chroma_status_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS isolated_failures (
      id TEXT PRIMARY KEY,
      investigation_id TEXT NOT NULL,
      sequence_index INTEGER NOT NULL,
      failed_stage TEXT NOT NULL,
      failed_step TEXT NOT NULL,
      job_name TEXT NOT NULL,
      timestamp TEXT,
      file_references_json TEXT NOT NULL,
      extracted_block TEXT NOT NULL,
      exit_code INTEGER,
      stack_trace TEXT,
      occurrence_count INTEGER NOT NULL DEFAULT 1,
      error_signature TEXT NOT NULL,
      failure_category TEXT NOT NULL,
      failure_title TEXT NOT NULL,
      error_message TEXT NOT NULL,
      root_cause TEXT NOT NULL,
      supporting_evidence_json TEXT NOT NULL,
      confidence_score REAL NOT NULL,
      severity TEXT NOT NULL,
      recommended_action TEXT NOT NULL,
      suggested_fix TEXT NOT NULL,
      retry_recommended INTEGER NOT NULL DEFAULT 0,
      reasoning TEXT NOT NULL,
      resolution_summary TEXT,
      FOREIGN KEY (investigation_id) REFERENCES investigations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS historical_matches (
      id TEXT PRIMARY KEY,
      failure_id TEXT NOT NULL,
      chroma_document_id TEXT NOT NULL,
      similarity_score REAL NOT NULL,
      matched_title TEXT NOT NULL,
      matched_category TEXT NOT NULL,
      matched_signature TEXT NOT NULL,
      matched_root_cause TEXT NOT NULL,
      matched_resolution TEXT NOT NULL,
      matched_platform TEXT NOT NULL,
      matched_at TEXT,
      match_source TEXT NOT NULL DEFAULT 'prior_incident',
      verified INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (failure_id) REFERENCES isolated_failures(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_investigations_created_at ON investigations(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_failures_investigation_id ON isolated_failures(investigation_id);
    CREATE INDEX IF NOT EXISTS idx_failures_signature ON isolated_failures(error_signature);
    CREATE INDEX IF NOT EXISTS idx_matches_failure_id ON historical_matches(failure_id);
  `);

  // Safe schema migrations for existing SQLite databases
  const existingCols = new Set(
    (db.prepare(`PRAGMA table_info(isolated_failures)`).all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!existingCols.has('exit_code')) {
    db.exec(`ALTER TABLE isolated_failures ADD COLUMN exit_code INTEGER`);
  }
  if (!existingCols.has('stack_trace')) {
    db.exec(`ALTER TABLE isolated_failures ADD COLUMN stack_trace TEXT`);
  }
  if (!existingCols.has('occurrence_count')) {
    db.exec(`ALTER TABLE isolated_failures ADD COLUMN occurrence_count INTEGER NOT NULL DEFAULT 1`);
  }

  const existingMatchCols = new Set(
    (db.prepare(`PRAGMA table_info(historical_matches)`).all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!existingMatchCols.has('match_source')) {
    db.exec(`ALTER TABLE historical_matches ADD COLUMN match_source TEXT NOT NULL DEFAULT 'prior_incident'`);
  }
  if (!existingMatchCols.has('verified')) {
    db.exec(`ALTER TABLE historical_matches ADD COLUMN verified INTEGER NOT NULL DEFAULT 0`);
  }

  dbInstance = db;
  return db;
}

export interface SaveInvestigationInput {
  id: string;
  filename: string;
  sourceType: 'upload' | 'paste' | 'sample';
  platform: CicdPlatform;
  status: 'completed' | 'partial' | 'failed';
  rawLog: string;
  totalFailures: number;
  primaryCategory: FailureCategory | null;
  highestSeverity: SeverityLevel | null;
  approvalStatus: ApprovalStatus;
  humanNotes: string | null;
  chromaIndexed: boolean;
  chromaStatusMessage: string | null;
  createdAt: string;
  updatedAt: string;
  failures: Array<
    Omit<IsolatedFailure, 'historicalMatches'> & {
      historicalMatches: HistoricalMatch[];
    }
  >;
}

export function saveInvestigation(input: SaveInvestigationInput): Investigation {
  const db = getDb();

  const insertInvestigation = db.prepare(`
    INSERT INTO investigations (
      id, filename, source_type, platform, status, raw_log, total_failures,
      primary_category, highest_severity, approval_status, human_notes,
      chroma_indexed, chroma_status_message, created_at, updated_at
    ) VALUES (
      @id, @filename, @sourceType, @platform, @status, @rawLog, @totalFailures,
      @primaryCategory, @highestSeverity, @approvalStatus, @humanNotes,
      @chromaIndexed, @chromaStatusMessage, @createdAt, @updatedAt
    )
  `);

  const insertFailure = db.prepare(`
    INSERT INTO isolated_failures (
      id, investigation_id, sequence_index, failed_stage, failed_step, job_name,
      timestamp, exit_code, stack_trace, occurrence_count,
      file_references_json, extracted_block, error_signature,
      failure_category, failure_title, error_message, root_cause,
      supporting_evidence_json, confidence_score, severity, recommended_action,
      suggested_fix, retry_recommended, reasoning, resolution_summary
    ) VALUES (
      @id, @investigationId, @sequenceIndex, @failedStage, @failedStep, @jobName,
      @timestamp, @exitCode, @stackTrace, @occurrenceCount,
      @fileReferencesJson, @extractedBlock, @errorSignature,
      @failureCategory, @failureTitle, @errorMessage, @rootCause,
      @supportingEvidenceJson, @confidenceScore, @severity, @recommendedAction,
      @suggestedFix, @retryRecommended, @reasoning, @resolutionSummary
    )
  `);

  const insertMatch = db.prepare(`
    INSERT INTO historical_matches (
      id, failure_id, chroma_document_id, similarity_score, matched_title,
      matched_category, matched_signature, matched_root_cause,
      matched_resolution, matched_platform, matched_at, match_source, verified
    ) VALUES (
      @id, @failureId, @chromaDocumentId, @similarityScore, @matchedTitle,
      @matchedCategory, @matchedSignature, @matchedRootCause,
      @matchedResolution, @matchedPlatform, @matchedAt, @matchSource, @verified
    )
  `);

  const tx = db.transaction(() => {
    insertInvestigation.run({
      id: input.id,
      filename: input.filename,
      sourceType: input.sourceType,
      platform: input.platform,
      status: input.status,
      rawLog: input.rawLog,
      totalFailures: input.totalFailures,
      primaryCategory: input.primaryCategory,
      highestSeverity: input.highestSeverity,
      approvalStatus: input.approvalStatus,
      humanNotes: input.humanNotes,
      chromaIndexed: input.chromaIndexed ? 1 : 0,
      chromaStatusMessage: input.chromaStatusMessage,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    });

    for (const f of input.failures) {
      insertFailure.run({
        id: f.id,
        investigationId: f.investigationId,
        sequenceIndex: f.sequenceIndex,
        failedStage: f.failedStage,
        failedStep: f.failedStep,
        jobName: f.jobName,
        timestamp: f.timestamp,
        exitCode: f.exitCode ?? null,
        stackTrace: f.stackTrace ?? null,
        occurrenceCount: f.occurrenceCount ?? 1,
        fileReferencesJson: JSON.stringify(f.fileReferences),
        extractedBlock: f.extractedBlock,
        errorSignature: f.errorSignature,
        failureCategory: f.failureCategory,
        failureTitle: f.failureTitle,
        errorMessage: f.errorMessage,
        rootCause: f.rootCause,
        supportingEvidenceJson: JSON.stringify(f.supportingEvidence),
        confidenceScore: f.confidenceScore,
        severity: f.severity,
        recommendedAction: f.recommendedAction,
        suggestedFix: f.suggestedFix,
        retryRecommended: f.retryRecommended ? 1 : 0,
        reasoning: f.reasoning,
        resolutionSummary: f.resolutionSummary,
      });

      for (const m of f.historicalMatches) {
        insertMatch.run({
          id: m.id,
          failureId: m.failureId,
          chromaDocumentId: m.chromaDocumentId,
          similarityScore: m.similarityScore,
          matchedTitle: m.matchedTitle,
          matchedCategory: m.matchedCategory,
          matchedSignature: m.matchedSignature,
          matchedRootCause: m.matchedRootCause,
          matchedResolution: m.matchedResolution,
          matchedPlatform: m.matchedPlatform,
          matchedAt: m.matchedAt ?? null,
          matchSource: m.matchSource ?? 'prior_incident',
          verified: m.verified ? 1 : 0,
        });
      }
    }
  });

  tx();
  const saved = getInvestigationById(input.id);
  if (!saved) {
    throw new Error('Failed to retrieve saved investigation from SQLite.');
  }
  return saved;
}

function safeParseArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function getInvestigationById(id: string): Investigation | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, filename, source_type, platform, status, raw_log, total_failures,
              primary_category, highest_severity, approval_status, human_notes,
              chroma_indexed, chroma_status_message, created_at, updated_at
       FROM investigations WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;

  if (!row) return null;

  const failureRows = db
    .prepare(
      `SELECT * FROM isolated_failures WHERE investigation_id = ? ORDER BY sequence_index ASC`
    )
    .all(id) as Record<string, unknown>[];

  const getMatchesStmt = db.prepare(
    `SELECT * FROM historical_matches WHERE failure_id = ? ORDER BY similarity_score DESC`
  );

  const failures: IsolatedFailure[] = failureRows.map((fr) => {
    const matchRows = getMatchesStmt.all(String(fr.id)) as Record<string, unknown>[];
    const historicalMatches: HistoricalMatch[] = matchRows.map((mr) => ({
      id: String(mr.id),
      failureId: String(mr.failure_id),
      chromaDocumentId: String(mr.chroma_document_id),
      similarityScore: Number(mr.similarity_score),
      matchedTitle: String(mr.matched_title),
      matchedCategory: String(mr.matched_category),
      matchedSignature: String(mr.matched_signature),
      matchedRootCause: String(mr.matched_root_cause),
      matchedResolution: String(mr.matched_resolution),
      matchedPlatform: String(mr.matched_platform),
      matchedAt: mr.matched_at ? String(mr.matched_at) : undefined,
      matchSource:
        mr.match_source === 'verified_resolution' ? 'verified_resolution' : 'prior_incident',
      verified: Boolean(mr.verified),
    }));

    return {
      id: String(fr.id),
      investigationId: String(fr.investigation_id),
      sequenceIndex: Number(fr.sequence_index),
      failedStage: String(fr.failed_stage),
      failedStep: String(fr.failed_step),
      jobName: String(fr.job_name),
      timestamp: fr.timestamp ? String(fr.timestamp) : null,
      exitCode: fr.exit_code !== null && fr.exit_code !== undefined ? Number(fr.exit_code) : null,
      stackTrace: fr.stack_trace ? String(fr.stack_trace) : null,
      occurrenceCount:
        fr.occurrence_count !== null && fr.occurrence_count !== undefined
          ? Number(fr.occurrence_count)
          : 1,
      fileReferences: safeParseArray(String(fr.file_references_json)),
      extractedBlock: String(fr.extracted_block),
      errorSignature: String(fr.error_signature),
      failureCategory: String(fr.failure_category) as FailureCategory,
      failureTitle: String(fr.failure_title),
      errorMessage: String(fr.error_message),
      rootCause: String(fr.root_cause),
      supportingEvidence: safeParseArray(String(fr.supporting_evidence_json)),
      confidenceScore: Number(fr.confidence_score),
      severity: String(fr.severity) as SeverityLevel,
      recommendedAction: String(fr.recommended_action),
      suggestedFix: String(fr.suggested_fix),
      retryRecommended: Boolean(fr.retry_recommended),
      reasoning: String(fr.reasoning),
      resolutionSummary: fr.resolution_summary ? String(fr.resolution_summary) : null,
      historicalMatches,
    };
  });

  return {
    id: String(row.id),
    filename: String(row.filename),
    sourceType: String(row.source_type) as 'upload' | 'paste' | 'sample',
    platform: String(row.platform) as CicdPlatform,
    status: String(row.status) as 'completed' | 'partial' | 'failed',
    rawLog: String(row.raw_log),
    totalFailures: Number(row.total_failures),
    primaryCategory: row.primary_category ? (String(row.primary_category) as FailureCategory) : null,
    highestSeverity: row.highest_severity ? (String(row.highest_severity) as SeverityLevel) : null,
    approvalStatus: String(row.approval_status) as ApprovalStatus,
    humanNotes: row.human_notes ? String(row.human_notes) : null,
    chromaIndexed: Boolean(row.chroma_indexed),
    chromaStatusMessage: row.chroma_status_message ? String(row.chroma_status_message) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    primaryTitle: failures[0]?.failureTitle,
    primaryFailedStage: failures[0]?.failedStage,
    failures,
  };
}

export interface ListInvestigationsFilter {
  q?: string;
  platform?: string;
  category?: string;
  severity?: string;
  approval?: string;
}

export function listInvestigations(filter: ListInvestigationsFilter = {}): InvestigationSummary[] {
  const db = getDb();
  const conditions: string[] = [];
  const params: Record<string, string> = {};

  if (filter.platform && filter.platform !== 'ALL') {
    conditions.push('i.platform = @platform');
    params.platform = filter.platform;
  }
  if (filter.category && filter.category !== 'ALL') {
    conditions.push(
      `(i.primary_category = @category OR EXISTS (SELECT 1 FROM isolated_failures f2 WHERE f2.investigation_id = i.id AND f2.failure_category = @category))`
    );
    params.category = filter.category;
  }
  if (filter.severity && filter.severity !== 'ALL') {
    conditions.push('i.highest_severity = @severity');
    params.severity = filter.severity;
  }
  if (filter.approval && filter.approval !== 'ALL') {
    conditions.push('i.approval_status = @approval');
    params.approval = filter.approval;
  }
  if (filter.q && filter.q.trim().length > 0) {
    conditions.push(`(
      LOWER(i.filename) LIKE @q
      OR EXISTS (
        SELECT 1 FROM isolated_failures f3
        WHERE f3.investigation_id = i.id
          AND (
            LOWER(f3.failure_title) LIKE @q
            OR LOWER(f3.error_signature) LIKE @q
            OR LOWER(f3.root_cause) LIKE @q
            OR LOWER(f3.failed_stage) LIKE @q
          )
      )
    )`);
    params.q = `%${filter.q.trim().toLowerCase()}%`;
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT
         i.id, i.filename, i.source_type, i.platform, i.status, i.total_failures,
         i.primary_category, i.highest_severity, i.approval_status, i.human_notes,
         i.chroma_indexed, i.chroma_status_message, i.created_at, i.updated_at,
         (SELECT f.failure_title FROM isolated_failures f WHERE f.investigation_id = i.id ORDER BY f.sequence_index ASC LIMIT 1) AS primary_title,
         (SELECT f.failed_stage FROM isolated_failures f WHERE f.investigation_id = i.id ORDER BY f.sequence_index ASC LIMIT 1) AS primary_failed_stage
       FROM investigations i
       ${whereClause}
       ORDER BY i.created_at DESC`
    )
    .all(params) as Record<string, unknown>[];

  return rows.map((row) => ({
    id: String(row.id),
    filename: String(row.filename),
    sourceType: String(row.source_type) as 'upload' | 'paste' | 'sample',
    platform: String(row.platform) as CicdPlatform,
    status: String(row.status) as 'completed' | 'partial' | 'failed',
    totalFailures: Number(row.total_failures),
    primaryCategory: row.primary_category ? (String(row.primary_category) as FailureCategory) : null,
    highestSeverity: row.highest_severity ? (String(row.highest_severity) as SeverityLevel) : null,
    approvalStatus: String(row.approval_status) as ApprovalStatus,
    humanNotes: row.human_notes ? String(row.human_notes) : null,
    chromaIndexed: Boolean(row.chroma_indexed),
    chromaStatusMessage: row.chroma_status_message ? String(row.chroma_status_message) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    primaryTitle: row.primary_title ? String(row.primary_title) : undefined,
    primaryFailedStage: row.primary_failed_stage ? String(row.primary_failed_stage) : undefined,
  }));
}

export function updateInvestigationDecision(params: {
  id: string;
  approvalStatus: ApprovalStatus;
  humanNotes: string | null;
  failureResolutions?: Record<string, string>;
}): Investigation | null {
  const db = getDb();
  const now = new Date().toISOString();

  const existing = getInvestigationById(params.id);
  if (!existing) return null;

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE investigations SET approval_status = ?, human_notes = ?, updated_at = ? WHERE id = ?`
    ).run(params.approvalStatus, params.humanNotes, now, params.id);

    if (params.failureResolutions) {
      const updateFailureStmt = db.prepare(
        `UPDATE isolated_failures SET resolution_summary = ? WHERE id = ? AND investigation_id = ?`
      );
      for (const [failureId, resolution] of Object.entries(params.failureResolutions)) {
        updateFailureStmt.run(resolution, failureId, params.id);
      }
    }
  });

  tx();
  return getInvestigationById(params.id);
}

export function updateInvestigationChromaStatus(
  id: string,
  chromaIndexed: boolean,
  chromaStatusMessage: string
): void {
  const db = getDb();
  db.prepare(
    `UPDATE investigations SET chroma_indexed = ?, chroma_status_message = ?, updated_at = ? WHERE id = ?`
  ).run(chromaIndexed ? 1 : 0, chromaStatusMessage, new Date().toISOString(), id);
}

export function deleteInvestigation(id: string): boolean {
  const db = getDb();
  const result = db.prepare(`DELETE FROM investigations WHERE id = ?`).run(id);
  return result.changes > 0;
}

export function getAnalyticsSummary(): AnalyticsSummary {
  const db = getDb();

  const totals = db
    .prepare(
      `SELECT
         COUNT(*) AS total_investigations,
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS successful_investigations,
         COALESCE(SUM(total_failures), 0) AS total_failures_isolated,
         SUM(CASE WHEN approval_status = 'approved' THEN 1 ELSE 0 END) AS approved_count,
         SUM(CASE WHEN approval_status = 'resolved' THEN 1 ELSE 0 END) AS resolved_count,
         SUM(CASE WHEN approval_status = 'pending' THEN 1 ELSE 0 END) AS pending_approval_count
       FROM investigations`
    )
    .get() as Record<string, number | null>;

  const categories: FailureCategory[] = [
    'CODE_DEFECT',
    'FLAKY_TEST',
    'DEPENDENCY',
    'INFRASTRUCTURE',
    'CONFIGURATION',
  ];
  const categoryRows = db
    .prepare(`SELECT failure_category AS category, COUNT(*) AS count FROM isolated_failures GROUP BY failure_category`)
    .all() as Array<{ category: string; count: number }>;
  const categoryMap = new Map(categoryRows.map((r) => [r.category, Number(r.count)]));
  const categoryBreakdown = categories.map((category) => ({
    category,
    count: categoryMap.get(category) ?? 0,
  }));

  const severities: SeverityLevel[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  const severityRows = db
    .prepare(`SELECT severity, COUNT(*) AS count FROM isolated_failures GROUP BY severity`)
    .all() as Array<{ severity: string; count: number }>;
  const severityMap = new Map(severityRows.map((r) => [r.severity, Number(r.count)]));
  const severityBreakdown = severities.map((severity) => ({
    severity,
    count: severityMap.get(severity) ?? 0,
  }));

  const platformRows = db
    .prepare(`SELECT platform, COUNT(*) AS count FROM investigations GROUP BY platform`)
    .all() as Array<{ platform: string; count: number }>;
  const platformBreakdown = platformRows.map((r) => ({
    platform: r.platform as CicdPlatform,
    count: Number(r.count),
  }));

  const dailyRows = db
    .prepare(
      `SELECT
         SUBSTR(created_at, 1, 10) AS date,
         COUNT(*) AS investigations,
         COALESCE(SUM(total_failures), 0) AS failures
       FROM investigations
       GROUP BY SUBSTR(created_at, 1, 10)
       ORDER BY date ASC
       LIMIT 30`
    )
    .all() as Array<{ date: string; investigations: number; failures: number }>;

  const topSigRows = db
    .prepare(
      `SELECT
         f.error_signature AS signature,
         f.failure_category AS category,
         COUNT(*) AS count,
         MAX(i.created_at) AS last_seen,
         (
           SELECT f2.investigation_id FROM isolated_failures f2
           JOIN investigations i2 ON i2.id = f2.investigation_id
           WHERE f2.error_signature = f.error_signature
           ORDER BY i2.created_at DESC LIMIT 1
         ) AS latest_investigation_id
       FROM isolated_failures f
       JOIN investigations i ON i.id = f.investigation_id
       GROUP BY f.error_signature, f.failure_category
       ORDER BY count DESC, last_seen DESC
       LIMIT 8`
    )
    .all() as Array<{
      signature: string;
      category: string;
      count: number;
      last_seen: string;
      latest_investigation_id: string;
    }>;

  const recentInvestigations = listInvestigations().slice(0, 6);

  return {
    totalInvestigations: Number(totals.total_investigations ?? 0),
    successfulInvestigations: Number(totals.successful_investigations ?? 0),
    totalFailuresIsolated: Number(totals.total_failures_isolated ?? 0),
    approvedCount: Number(totals.approved_count ?? 0),
    resolvedCount: Number(totals.resolved_count ?? 0),
    pendingApprovalCount: Number(totals.pending_approval_count ?? 0),
    categoryBreakdown,
    severityBreakdown,
    platformBreakdown,
    dailyTrends: dailyRows.map((d) => ({
      date: d.date,
      investigations: Number(d.investigations),
      failures: Number(d.failures),
    })),
    topSignatures: topSigRows.map((s) => ({
      signature: s.signature,
      category: s.category as FailureCategory,
      count: Number(s.count),
      lastSeen: s.last_seen,
      latestInvestigationId: s.latest_investigation_id,
    })),
    recentInvestigations,
  };
}

const CHROMA_SETTINGS_KEY = 'chroma_config';

export function getStoredChromaConfig(): ChromaConfig {
  const db = getDb();
  const row = db
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get(CHROMA_SETTINGS_KEY) as { value: string } | undefined;

  const envHost = process.env.CHROMA_HOST?.trim() || '';
  const envPort = process.env.CHROMA_PORT?.trim() || '';
  const envSsl = process.env.CHROMA_SSL?.trim().toLowerCase() === 'true';
  const constructedHostUrl = envHost
    ? `${envSsl ? 'https' : 'http'}://${envHost}${envPort ? `:${envPort}` : ''}`
    : '';

  const envUrl = process.env.CHROMA_URL?.trim() || constructedHostUrl;
  const envApiKey = process.env.CHROMA_API_KEY?.trim() || '';
  const envTenant = process.env.CHROMA_TENANT?.trim() || '';
  const envDatabase = process.env.CHROMA_DATABASE?.trim() || '';
  const envCollection = process.env.CHROMA_COLLECTION?.trim() || 'pipelinemedic';
  const envModeRaw = process.env.CHROMA_MODE?.trim().toLowerCase();

  let defaultMode: ChromaMode = 'unconfigured';
  if (envModeRaw === 'cloud' || (envApiKey && envTenant && envDatabase)) {
    defaultMode = 'cloud';
  } else if (envModeRaw === 'http' || envUrl) {
    defaultMode = 'http';
  }

  if (!row) {
    return {
      mode: defaultMode,
      chromaUrl: envUrl,
      apiKey: envApiKey,
      tenant: envTenant,
      database: envDatabase,
      collectionName: envCollection,
    };
  }

  try {
    const parsed = JSON.parse(row.value) as Partial<ChromaConfig>;
    return {
      mode: parsed.mode || defaultMode,
      chromaUrl: parsed.chromaUrl ?? envUrl,
      apiKey: parsed.apiKey ?? envApiKey,
      tenant: parsed.tenant ?? envTenant,
      database: parsed.database ?? envDatabase,
      collectionName: parsed.collectionName || envCollection,
    };
  } catch {
    return {
      mode: defaultMode,
      chromaUrl: envUrl,
      apiKey: envApiKey,
      tenant: envTenant,
      database: envDatabase,
      collectionName: envCollection,
    };
  }
}

export function saveStoredChromaConfig(update: Partial<ChromaConfig>): ChromaConfig {
  const db = getDb();
  const current = getStoredChromaConfig();
  const next: ChromaConfig = {
    mode: update.mode ?? current.mode,
    chromaUrl: update.chromaUrl !== undefined ? update.chromaUrl.trim() : current.chromaUrl,
    apiKey:
      update.apiKey !== undefined && update.apiKey !== ''
        ? update.apiKey.trim()
        : update.apiKey === ''
          ? ''
          : current.apiKey,
    tenant: update.tenant !== undefined ? update.tenant.trim() : current.tenant,
    database: update.database !== undefined ? update.database.trim() : current.database,
    collectionName:
      update.collectionName !== undefined && update.collectionName.trim() !== ''
        ? update.collectionName.trim()
        : current.collectionName || 'pipelinemedic',
  };

  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(CHROMA_SETTINGS_KEY, JSON.stringify(next), new Date().toISOString());

  return next;
}

export function resetStoredChromaConfig(): ChromaConfig {
  const db = getDb();
  db.prepare(`DELETE FROM app_settings WHERE key = ?`).run(CHROMA_SETTINGS_KEY);
  return getStoredChromaConfig();
}
