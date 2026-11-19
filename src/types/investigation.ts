export type CicdPlatform = 'github_actions' | 'jenkins' | 'gitlab_ci' | 'unknown';

export type FailureCategory =
  | 'CODE_DEFECT'
  | 'FLAKY_TEST'
  | 'DEPENDENCY'
  | 'INFRASTRUCTURE'
  | 'CONFIGURATION';

export type SeverityLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'resolved';

export type ChromaMode = 'unconfigured' | 'http' | 'cloud';

export interface ChromaConfig {
  mode: ChromaMode;
  chromaUrl: string;
  apiKey?: string;
  hasApiKey?: boolean;
  apiKeyPreview?: string;
  tenant: string;
  database: string;
  collectionName: string;
}

export interface ChromaConnectionStatus {
  configured: boolean;
  connected: boolean;
  mode: ChromaMode;
  collectionName: string;
  documentCount: number | null;
  incidentCount?: number | null;
  resolutionCount?: number | null;
  minSimilarityThreshold?: number;
  message: string;
  endpointLabel: string;
}

export type HistoricalMatchSource = 'verified_resolution' | 'prior_incident';

export interface HistoricalMatch {
  id: string;
  failureId: string;
  chromaDocumentId: string;
  similarityScore: number;
  matchSource?: HistoricalMatchSource;
  verified?: boolean;
  matchedTitle: string;
  matchedCategory: FailureCategory | string;
  matchedSignature: string;
  matchedRootCause: string;
  matchedResolution: string;
  matchedPlatform: string;
  matchedAt?: string;
}

export interface IsolatedFailure {
  id: string;
  investigationId: string;
  sequenceIndex: number;
  failedStage: string;
  failedStep: string;
  jobName: string;
  timestamp: string | null;
  exitCode?: number | null;
  stackTrace?: string | null;
  occurrenceCount?: number;
  fileReferences: string[];
  extractedBlock: string;
  errorSignature: string;
  failureCategory: FailureCategory;
  failureTitle: string;
  errorMessage: string;
  rootCause: string;
  supportingEvidence: string[];
  confidenceScore: number;
  severity: SeverityLevel;
  recommendedAction: string;
  suggestedFix: string;
  retryRecommended: boolean;
  reasoning: string;
  resolutionSummary: string | null;
  historicalMatches: HistoricalMatch[];
}

export interface InvestigationSummary {
  id: string;
  filename: string;
  sourceType: 'upload' | 'paste' | 'sample';
  platform: CicdPlatform;
  status: 'completed' | 'partial' | 'failed';
  totalFailures: number;
  primaryCategory: FailureCategory | null;
  highestSeverity: SeverityLevel | null;
  approvalStatus: ApprovalStatus;
  humanNotes: string | null;
  chromaIndexed: boolean;
  chromaStatusMessage: string | null;
  createdAt: string;
  updatedAt: string;
  primaryTitle?: string;
  primaryFailedStage?: string;
}

export interface Investigation extends InvestigationSummary {
  rawLog: string;
  failures: IsolatedFailure[];
}

export interface AnalyticsSummary {
  totalInvestigations: number;
  successfulInvestigations: number;
  totalFailuresIsolated: number;
  approvedCount: number;
  resolvedCount: number;
  pendingApprovalCount: number;
  categoryBreakdown: Array<{ category: FailureCategory; count: number }>;
  severityBreakdown: Array<{ severity: SeverityLevel; count: number }>;
  platformBreakdown: Array<{ platform: CicdPlatform; count: number }>;
  dailyTrends: Array<{ date: string; investigations: number; failures: number }>;
  topSignatures: Array<{
    signature: string;
    category: FailureCategory;
    count: number;
    lastSeen: string;
    latestInvestigationId: string;
  }>;
  recentInvestigations: InvestigationSummary[];
}

export interface SampleLogEntry {
  id: string;
  title: string;
  filename: string;
  platform: CicdPlatform;
  summary: string;
  expectedFailureCount: number;
  rawLog: string;
}

export interface KnowledgeEntry {
  id: string;
  document: string;
  similarityScore?: number;
  matchSource?: HistoricalMatchSource;
  verified?: boolean;
  occurrenceCount?: number;
  fingerprint?: string;
  failureTitle: string;
  failureCategory: FailureCategory | string;
  errorSignature: string;
  rootCause: string;
  resolution: string;
  platform: string;
  severity: string;
  createdAt: string;
}

export interface AnalysisProgressEvent {
  stage: 'parsing' | 'isolating' | 'memory_search' | 'ai_analysis' | 'saving' | 'indexing' | 'complete' | 'error';
  progress: number;
  message: string;
  detail?: string;
  investigation?: Investigation;
  error?: string;
}
