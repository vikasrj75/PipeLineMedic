import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Loader2,
  RefreshCw,
  Save,
  Server,
} from 'lucide-react';
import type {
  ChromaConfig,
  ChromaConnectionStatus,
  ChromaMode,
} from '../types/investigation.ts';
import {
  fetchChromaSettings,
  resetChromaSettings,
  saveChromaSettings,
  testChromaSettings,
} from '../lib/api.ts';

interface SettingsPageProps {
  onStatusChange?: (status: ChromaConnectionStatus) => void;
}

export function SettingsPage({ onStatusChange }: SettingsPageProps) {
  const [loading, setLoading] = useState(true);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [status, setStatus] = useState<ChromaConnectionStatus | null>(null);

  const [mode, setMode] = useState<ChromaMode>('unconfigured');
  const [chromaUrl, setChromaUrl] = useState('');
  const [tenant, setTenant] = useState('');
  const [database, setDatabase] = useState('');
  const [collectionName, setCollectionName] = useState('pipelinemedic');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [hasStoredApiKey, setHasStoredApiKey] = useState(false);
  const [apiKeyPreview, setApiKeyPreview] = useState('');

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchChromaSettings()
      .then((res) => {
        if (!active) return;
        setConfigState(res.config);
        setStatus(res.status);
        setGeminiConfigured(res.geminiConfigured);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const setConfigState = (cfg: ChromaConfig) => {
    setMode(cfg.mode);
    setChromaUrl(cfg.chromaUrl);
    setTenant(cfg.tenant);
    setDatabase(cfg.database);
    setCollectionName(cfg.collectionName || 'pipelinemedic');
    setHasStoredApiKey(Boolean(cfg.hasApiKey));
    setApiKeyPreview(cfg.apiKeyPreview || '');
    setApiKeyInput('');
  };

  const buildPayload = (): Partial<ChromaConfig> => ({
    mode,
    chromaUrl,
    tenant,
    database,
    collectionName,
    ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
  });

  const handleTest = async () => {
    try {
      setTesting(true);
      setError(null);
      setFeedback(null);
      const res = await testChromaSettings(buildPayload());
      setStatus(res.status);
      onStatusChange?.(res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      setFeedback(null);
      const res = await saveChromaSettings(buildPayload());
      setConfigState(res.config);
      setStatus(res.status);
      onStatusChange?.(res.status);
      setFeedback('ChromaDB configuration saved to SQLite settings store.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetToEnv = async () => {
    try {
      setSaving(true);
      setError(null);
      setFeedback(null);
      const res = await resetChromaSettings();
      setConfigState(res.config);
      setStatus(res.status);
      onStatusChange?.(res.status);
      setFeedback('Cleared runtime overrides and reverted to environment variables.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset configuration.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-20 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
        <div className="h-72 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="border-b border-slate-800/80 pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
          Settings & Vector Memory Configuration
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Configure ChromaDB connectivity (HTTP server or Chroma Cloud) and inspect backend diagnostic readiness.
        </p>
      </div>

      {/* Backend Runtime Diagnostics */}
      <section className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-blue-400 shrink-0" />
          <h2 className="text-base font-semibold text-slate-100">
            Backend Service Diagnostics
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="rounded-lg bg-[#090D16] border border-slate-800/90 p-3.5">
            <p className="text-slate-400">Gemini Analysis Engine</p>
            <p className="mt-1.5 font-medium flex items-center gap-1.5">
              {geminiConfigured ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Server Key Detected</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                  <span className="text-amber-400">Key Missing in Environment</span>
                </>
              )}
            </p>
            <p className="mt-1 text-slate-500">
              Models: gemini-4-hydrogen · gemini-embedding-2
            </p>
          </div>

          <div className="rounded-lg bg-[#090D16] border border-slate-800/90 p-3.5">
            <p className="text-slate-400">SQLite Investigation Store</p>
            <p className="mt-1.5 font-medium flex items-center gap-1.5 text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Active (WAL Mode)</span>
            </p>
            <p className="mt-1 text-slate-500">
              Persists logs, isolated failures & approvals
            </p>
          </div>

          <div className="rounded-lg bg-[#090D16] border border-slate-800/90 p-3.5">
            <p className="text-slate-400">ChromaDB Vector Memory</p>
            <p
              className={`mt-1.5 font-medium flex items-center gap-1.5 ${
                status?.connected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              <span>
                {status?.connected
                  ? 'Connected'
                  : status?.configured
                    ? 'Connection Failed'
                    : 'Not Configured'}
              </span>
            </p>
            <p className="mt-1 text-slate-500 truncate">{status?.endpointLabel}</p>
          </div>
        </div>
      </section>

      {/* ChromaDB Configuration Form */}
      <form
        onSubmit={handleSave}
        className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-6 space-y-5"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            ChromaDB Vector Database Adapter
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Connect a remote persistent ChromaDB container (e.g. Railway or Render HTTPS endpoint with token auth) or Chroma Cloud. PipelineMedic maintains dual collections (<span className="font-mono text-slate-300">{collectionName || 'pipelinemedic'}_incidents</span> and <span className="font-mono text-slate-300">{collectionName || 'pipelinemedic'}_resolutions</span>) with deterministic SHA-256 deduplication and ≥75% cosine recall.
          </p>
        </div>

        {/* Mode Selector */}
        <div>
          <label className="block text-xs font-medium text-slate-300 mb-2">
            Connection Mode
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                { id: 'unconfigured', label: 'Disabled / Unconfigured' },
                { id: 'http', label: 'HTTP Server (Self-Hosted)' },
                { id: 'cloud', label: 'Chroma Cloud (Managed)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`px-3.5 py-2.5 rounded-lg text-xs font-medium border text-left transition-colors ${
                  mode === opt.id
                    ? 'bg-blue-600/15 border-blue-500/50 text-blue-300'
                    : 'bg-[#090D16] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {mode === 'http' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="chroma-url" className="block text-xs font-medium text-slate-300 mb-1.5">
                ChromaDB Server URL (HTTPS Recommended for Remote Hosting)
              </label>
              <input
                id="chroma-url"
                type="text"
                value={chromaUrl}
                onChange={(e) => setChromaUrl(e.target.value)}
                placeholder="https://your-chromadb-service.up.railway.app or http://localhost:8000"
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="chroma-http-token" className="block text-xs font-medium text-slate-300 mb-1.5">
                Auth Token (x-chroma-token)
              </label>
              <input
                id="chroma-http-token"
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={hasStoredApiKey ? `Saved (${apiKeyPreview}) — enter to replace` : 'CHROMA_AUTH_TOKEN secret'}
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="chroma-collection-http" className="block text-xs font-medium text-slate-300 mb-1.5">
                Collection Prefix (Dual Collections)
              </label>
              <input
                id="chroma-collection-http"
                type="text"
                value={collectionName}
                onChange={(e) => setCollectionName(e.target.value)}
                placeholder="pipelinemedic"
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        )}

        {mode === 'cloud' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="chroma-cloud-key" className="block text-xs font-medium text-slate-300 mb-1.5">
                Chroma Cloud API Key
              </label>
              <input
                id="chroma-cloud-key"
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={hasStoredApiKey ? `Saved (${apiKeyPreview}) — enter to replace` : 'ck-...'}
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="chroma-collection-cloud" className="block text-xs font-medium text-slate-300 mb-1.5">
                Collection Name
              </label>
              <input
                id="chroma-collection-cloud"
                type="text"
                value={collectionName}
                onChange={(e) => setCollectionName(e.target.value)}
                placeholder="pipelinemedic_failures"
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="chroma-tenant" className="block text-xs font-medium text-slate-300 mb-1.5">
                Tenant ID
              </label>
              <input
                id="chroma-tenant"
                type="text"
                value={tenant}
                onChange={(e) => setTenant(e.target.value)}
                placeholder="default_tenant or org UUID"
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="chroma-database" className="block text-xs font-medium text-slate-300 mb-1.5">
                Database Name
              </label>
              <input
                id="chroma-database"
                type="text"
                value={database}
                onChange={(e) => setDatabase(e.target.value)}
                placeholder="pipelinemedic"
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        )}

        {status && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs space-y-1 ${
              status.connected
                ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-200'
                : 'bg-[#090D16] border-slate-800 text-slate-300'
            }`}
          >
            <div>
              <span className="font-medium">Live Status:</span> {status.message}
            </div>
            <div className="text-[11px] font-mono text-slate-400">
              Collections: {status.collectionName}_incidents ({status.incidentCount ?? '—'}) ·{' '}
              {status.collectionName}_resolutions ({status.resolutionCount ?? '—'}) · Min Cosine{' '}
              {Math.round((status.minSimilarityThreshold ?? 0.75) * 100)}%
            </div>
          </div>
        )}

        {feedback && (
          <div className="rounded-lg bg-blue-950/30 border border-blue-500/30 px-4 py-2.5 text-xs text-blue-200">
            {feedback}
          </div>
        )}

        {error && (
          <div className="rounded-lg bg-rose-950/30 border border-rose-500/40 px-4 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <button
            type="button"
            disabled={testing || saving}
            onClick={handleResetToEnv}
            className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 disabled:opacity-50 transition-colors"
          >
            Use Environment Defaults
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={testing || saving}
              onClick={handleTest}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-200 transition-colors"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Test Connection</span>
            </button>

            <button
              type="submit"
              disabled={saving || testing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>Save Configuration</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
