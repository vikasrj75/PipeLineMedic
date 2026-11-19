import type {
  AnalysisProgressEvent,
  AnalyticsSummary,
  ApprovalStatus,
  ChromaConfig,
  ChromaConnectionStatus,
  Investigation,
  InvestigationSummary,
  KnowledgeEntry,
  SampleLogEntry,
} from '../types/investigation.ts';

async function handleJsonResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data;
}

export async function fetchAnalytics(): Promise<AnalyticsSummary> {
  const res = await fetch('/api/analytics');
  return handleJsonResponse<AnalyticsSummary>(res);
}

export async function fetchSamples(): Promise<SampleLogEntry[]> {
  const res = await fetch('/api/samples');
  const data = await handleJsonResponse<{ samples: SampleLogEntry[] }>(res);
  return data.samples;
}

export async function fetchInvestigations(filters?: {
  q?: string;
  platform?: string;
  category?: string;
  severity?: string;
  approval?: string;
}): Promise<InvestigationSummary[]> {
  const params = new URLSearchParams();
  if (filters?.q) params.set('q', filters.q);
  if (filters?.platform && filters.platform !== 'ALL') params.set('platform', filters.platform);
  if (filters?.category && filters.category !== 'ALL') params.set('category', filters.category);
  if (filters?.severity && filters.severity !== 'ALL') params.set('severity', filters.severity);
  if (filters?.approval && filters.approval !== 'ALL') params.set('approval', filters.approval);

  const qs = params.toString();
  const res = await fetch(`/api/investigations${qs ? `?${qs}` : ''}`);
  const data = await handleJsonResponse<{ investigations: InvestigationSummary[] }>(res);
  return data.investigations;
}

export async function fetchInvestigationById(id: string): Promise<Investigation> {
  const res = await fetch(`/api/investigations/${encodeURIComponent(id)}`);
  const data = await handleJsonResponse<{ investigation: Investigation }>(res);
  return data.investigation;
}

export async function deleteInvestigationById(id: string): Promise<void> {
  const res = await fetch(`/api/investigations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  await handleJsonResponse<{ deleted: boolean }>(res);
}

export async function analyzeLogStream(
  payload: {
    filename: string;
    sourceType: 'upload' | 'paste' | 'sample';
    platformOverride?: string;
    rawLog: string;
  },
  onProgress: (event: AnalysisProgressEvent) => void
): Promise<Investigation> {
  const res = await fetch('/api/investigations/analyze-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Investigation failed (${res.status})`);
  }

  if (!res.body) {
    throw new Error('Streaming response body unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalInvestigation: Investigation | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const evt = JSON.parse(trimmed) as AnalysisProgressEvent;
      onProgress(evt);
      if (evt.stage === 'error') {
        throw new Error(evt.error || evt.message || 'Investigation failed');
      }
      if (evt.stage === 'complete' && evt.investigation) {
        finalInvestigation = evt.investigation;
      }
    }
  }

  if (buffer.trim()) {
    const evt = JSON.parse(buffer.trim()) as AnalysisProgressEvent;
    onProgress(evt);
    if (evt.stage === 'error') {
      throw new Error(evt.error || evt.message || 'Investigation failed');
    }
    if (evt.stage === 'complete' && evt.investigation) {
      finalInvestigation = evt.investigation;
    }
  }

  if (!finalInvestigation) {
    throw new Error('Investigation ended without returning a completed record.');
  }
  return finalInvestigation;
}

export async function submitHumanDecision(params: {
  id: string;
  approvalStatus: ApprovalStatus;
  humanNotes: string;
  failureResolutions: Record<string, string>;
}): Promise<{ investigation: Investigation; chromaSyncMessage: string | null }> {
  const res = await fetch(`/api/investigations/${encodeURIComponent(params.id)}/decision`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      approvalStatus: params.approvalStatus,
      humanNotes: params.humanNotes,
      failureResolutions: params.failureResolutions,
    }),
  });
  return handleJsonResponse<{ investigation: Investigation; chromaSyncMessage: string | null }>(res);
}

export interface KnowledgeFilterParams {
  scope?: 'all' | 'verified_resolutions' | 'prior_incidents';
  failureCategory?: string;
  platform?: string;
  limit?: number;
}

export async function fetchKnowledgeBase(filters?: KnowledgeFilterParams): Promise<{
  status: ChromaConnectionStatus;
  entries: KnowledgeEntry[];
}> {
  const params = new URLSearchParams();
  if (filters?.scope && filters.scope !== 'all') params.set('scope', filters.scope);
  if (filters?.failureCategory && filters.failureCategory !== 'ALL') {
    params.set('category', filters.failureCategory);
  }
  if (filters?.platform && filters.platform !== 'ALL') params.set('platform', filters.platform);
  const qs = params.toString();
  const res = await fetch(`/api/knowledge${qs ? `?${qs}` : ''}`);
  return handleJsonResponse<{ status: ChromaConnectionStatus; entries: KnowledgeEntry[] }>(res);
}

export async function searchKnowledgeBase(
  query: string,
  filters?: KnowledgeFilterParams
): Promise<{
  status: ChromaConnectionStatus;
  entries: KnowledgeEntry[];
  filteredBelowThresholdCount?: number;
}> {
  const res = await fetch('/api/knowledge/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      scope: filters?.scope ?? 'all',
      failureCategory: filters?.failureCategory,
      platform: filters?.platform,
      limit: filters?.limit,
    }),
  });
  return handleJsonResponse<{
    status: ChromaConnectionStatus;
    entries: KnowledgeEntry[];
    filteredBelowThresholdCount?: number;
  }>(res);
}

export async function createKnowledgeEntry(payload: {
  failureTitle: string;
  failureCategory: string;
  errorSignature: string;
  rootCause: string;
  resolution: string;
  platform: string;
  severity: string;
}): Promise<{ id: string; message: string }> {
  const res = await fetch('/api/knowledge/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJsonResponse<{ id: string; message: string }>(res);
}

export async function fetchChromaSettings(): Promise<{
  config: ChromaConfig;
  status: ChromaConnectionStatus;
  geminiConfigured: boolean;
}> {
  const res = await fetch('/api/settings/chroma');
  return handleJsonResponse<{
    config: ChromaConfig;
    status: ChromaConnectionStatus;
    geminiConfigured: boolean;
  }>(res);
}

export async function saveChromaSettings(config: Partial<ChromaConfig>): Promise<{
  config: ChromaConfig;
  status: ChromaConnectionStatus;
}> {
  const res = await fetch('/api/settings/chroma', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return handleJsonResponse<{ config: ChromaConfig; status: ChromaConnectionStatus }>(res);
}

export async function testChromaSettings(
  config?: Partial<ChromaConfig>
): Promise<{ status: ChromaConnectionStatus }> {
  const res = await fetch('/api/settings/chroma/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config ?? {}),
  });
  return handleJsonResponse<{ status: ChromaConnectionStatus }>(res);
}

export async function resetChromaSettings(): Promise<{
  config: ChromaConfig;
  status: ChromaConnectionStatus;
}> {
  const res = await fetch('/api/settings/chroma/reset', {
    method: 'POST',
  });
  return handleJsonResponse<{ config: ChromaConfig; status: ChromaConnectionStatus }>(res);
}
