import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Plus,
  Search,
  Settings as SettingsIcon,
} from 'lucide-react';
import type { ChromaConnectionStatus, KnowledgeEntry } from '../types/investigation.ts';
import {
  createKnowledgeEntry,
  fetchKnowledgeBase,
  searchKnowledgeBase,
} from '../lib/api.ts';
import {
  formatCategoryLabel,
  formatPercent,
  formatPlatformLabel,
  formatTimestamp,
  getCategoryTextClass,
  getSeverityTextClass,
} from '../lib/formatters.ts';
import type { NavSection } from './LayoutShell.tsx';

interface KnowledgeBasePageProps {
  onNavigate: (section: NavSection) => void;
}

export function KnowledgeBasePage({ onNavigate }: KnowledgeBasePageProps) {
  const [status, setStatus] = useState<ChromaConnectionStatus | null>(null);
  const [entries, setEntries] = useState<KnowledgeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'verified_resolutions' | 'prior_incidents'>('all');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [platformFilter, setPlatformFilter] = useState('ALL');
  const [filteredBelowCount, setFilteredBelowCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Manual entry form
  const [showAddForm, setShowAddForm] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('CONFIGURATION');
  const [platform, setPlatform] = useState('github_actions');
  const [severity, setSeverity] = useState('HIGH');
  const [signature, setSignature] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [resolution, setResolution] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      setFilteredBelowCount(null);
      const res = await fetchKnowledgeBase({
        scope: scopeFilter,
        failureCategory: categoryFilter,
        platform: platformFilter,
      });
      setStatus(res.status);
      setEntries(res.entries);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load ChromaDB knowledge base.');
    } finally {
      setLoading(false);
    }
  }, [scopeFilter, categoryFilter, platformFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSearching(true);
      setError(null);
      const res = await searchKnowledgeBase(query, {
        scope: scopeFilter,
        failureCategory: categoryFilter,
        platform: platformFilter,
      });
      setStatus(res.status);
      setEntries(res.entries);
      setFilteredBelowCount(
        typeof res.filteredBelowThresholdCount === 'number'
          ? res.filteredBelowThresholdCount
          : null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Semantic search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleAddEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSubmitting(true);
      setSubmitMessage(null);
      const res = await createKnowledgeEntry({
        failureTitle: title,
        failureCategory: category,
        errorSignature: signature || title,
        rootCause,
        resolution,
        platform,
        severity,
      });
      setSubmitMessage(res.message);
      setTitle('');
      setSignature('');
      setRootCause('');
      setResolution('');
      setShowAddForm(false);
      await loadAll();
    } catch (err) {
      setSubmitMessage(err instanceof Error ? err.message : 'Failed to store entry.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
            ChromaDB Incident Knowledge Base
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Semantic vector memory storing historical CI/CD failure embeddings, root causes, and verified resolutions.
          </p>
        </div>

        {status?.connected && (
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="h-3.5 w-3.5 text-blue-400" />
            <span>{showAddForm ? 'Close Form' : 'Index Incident Resolution'}</span>
          </button>
        )}
      </div>

      {/* Honest ChromaDB Status Banner */}
      {status && (
        <div
          className={`rounded-xl bg-[#0F1623] border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            status.connected ? 'border-emerald-500/30' : 'border-amber-500/40'
          }`}
        >
          <div className="flex items-start gap-3">
            <Database
              className={`h-4 w-4 shrink-0 mt-0.5 ${
                status.connected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            />
            <div className="text-xs">
              <p className="font-medium text-slate-100">
                {status.connected ? 'ChromaDB Connected' : 'ChromaDB Unavailable'} ·{' '}
                <span className="font-mono text-slate-400">{status.endpointLabel}</span>
              </p>
              <p className="text-slate-400 mt-0.5">{status.message}</p>
              {status.connected && (
                <p className="text-slate-500 mt-1 font-mono text-[11px]">
                  Collections: {status.collectionName}_incidents ({status.incidentCount ?? 0}) ·{' '}
                  {status.collectionName}_resolutions ({status.resolutionCount ?? 0}) · Min Cosine{' '}
                  {Math.round((status.minSimilarityThreshold ?? 0.75) * 100)}%
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap self-start sm:self-auto"
          >
            <SettingsIcon className="h-3.5 w-3.5" />
            <span>ChromaDB Settings</span>
          </button>
        </div>
      )}

      {submitMessage && (
        <div className="rounded-lg bg-[#0F1623] border border-blue-500/30 px-4 py-2.5 text-xs text-blue-200">
          {submitMessage}
        </div>
      )}

      {/* Optional Add Curated Incident Form */}
      {showAddForm && status?.connected && (
        <form
          onSubmit={handleAddEntry}
          className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-100">
            Add Verified Incident to ChromaDB Memory
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              required
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Failure title (e.g. Expired EKS OIDC token)"
              className="sm:col-span-2 rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-200"
            >
              <option value="CODE_DEFECT">Code Defect</option>
              <option value="FLAKY_TEST">Flaky Test</option>
              <option value="DEPENDENCY">Dependency</option>
              <option value="INFRASTRUCTURE">Infrastructure</option>
              <option value="CONFIGURATION">Configuration</option>
            </select>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-200"
            >
              <option value="github_actions">GitHub Actions</option>
              <option value="jenkins">Jenkins</option>
              <option value="gitlab_ci">GitLab CI</option>
              <option value="unknown">Generic</option>
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
              placeholder="Error signature (e.g. npm:ERESOLVE)"
              className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-200"
            >
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <textarea
              required
              rows={2}
              value={rootCause}
              onChange={(e) => setRootCause(e.target.value)}
              placeholder="Root cause summary..."
              className="rounded-lg bg-[#090D16] border border-slate-800 p-2.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
            />
            <textarea
              required
              rows={2}
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              placeholder="Verified resolution steps..."
              className="rounded-lg bg-[#090D16] border border-slate-800 p-2.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
            >
              {submitting ? 'Generating Embedding & Indexing...' : 'Store in ChromaDB'}
            </button>
          </div>
        </form>
      )}

      {/* Semantic Search Bar & Metadata Filters */}
      <form onSubmit={handleSearch} className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={!status?.connected}
              placeholder={
                status?.connected
                  ? 'Semantic vector search (e.g. "peer dependency conflict zod" or "eks kubeconfig expired")...'
                  : 'Configure ChromaDB in Settings to enable semantic vector search...'
              }
              className="w-full rounded-xl bg-[#0F1623] border border-slate-800/90 pl-10 pr-4 py-2.5 text-sm text-slate-100 disabled:opacity-50 focus:outline-none focus:border-blue-500"
            />
          </div>
          <button
            type="submit"
            disabled={!status?.connected || searching}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-white transition-colors whitespace-nowrap"
          >
            {searching ? 'Searching...' : 'Semantic Search'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select
            aria-label="Filter memory scope"
            value={scopeFilter}
            onChange={(e) =>
              setScopeFilter(
                e.target.value as 'all' | 'verified_resolutions' | 'prior_incidents'
              )
            }
            disabled={!status?.connected}
            className="rounded-lg bg-[#0F1623] border border-slate-800/90 px-3 py-2 text-xs text-slate-200 disabled:opacity-50"
          >
            <option value="all">Scope: All Vector Memory</option>
            <option value="verified_resolutions">Scope: Verified Fixes Only</option>
            <option value="prior_incidents">Scope: Prior Incidents Only</option>
          </select>

          <select
            aria-label="Filter failure category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            disabled={!status?.connected}
            className="rounded-lg bg-[#0F1623] border border-slate-800/90 px-3 py-2 text-xs text-slate-200 disabled:opacity-50"
          >
            <option value="ALL">Category: All Categories</option>
            <option value="CODE_DEFECT">Code Defect</option>
            <option value="FLAKY_TEST">Flaky Test</option>
            <option value="DEPENDENCY">Dependency</option>
            <option value="INFRASTRUCTURE">Infrastructure</option>
            <option value="CONFIGURATION">Configuration</option>
          </select>

          <select
            aria-label="Filter CI/CD platform"
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value)}
            disabled={!status?.connected}
            className="rounded-lg bg-[#0F1623] border border-slate-800/90 px-3 py-2 text-xs text-slate-200 disabled:opacity-50"
          >
            <option value="ALL">Platform: All CI/CD Platforms</option>
            <option value="github_actions">GitHub Actions</option>
            <option value="jenkins">Jenkins</option>
            <option value="gitlab_ci">GitLab CI</option>
            <option value="unknown">Generic / Unknown</option>
          </select>
        </div>

        {filteredBelowCount !== null && filteredBelowCount > 0 && (
          <p className="text-xs text-slate-500">
            Filtered out {filteredBelowCount} lower-similarity candidate{filteredBelowCount === 1 ? '' : 's'} below the{' '}
            {Math.round((status?.minSimilarityThreshold ?? 0.75) * 100)}% cosine threshold.
          </p>
        )}
      </form>

      {error && (
        <div className="rounded-xl bg-[#0F1623] border border-rose-500/40 p-4 flex items-center gap-2.5 text-sm text-rose-200">
          <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Results */}
      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
          ))}
        </div>
      ) : !status?.connected ? (
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-8 text-center space-y-3">
          <p className="text-sm font-medium text-slate-200">
            ChromaDB Vector Store Is Not Connected
          </p>
          <p className="text-xs text-slate-400 max-w-lg mx-auto leading-relaxed">
            PipelineMedic never simulates vector search with local arrays. Connect a local or remote ChromaDB server or Chroma Cloud tenant in Settings to inspect and search historical failure embeddings.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="mt-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            Configure ChromaDB Connection
          </button>
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-8 text-center">
          <p className="text-sm font-medium text-slate-200">
            No indexed incidents in collection "{status.collectionName}"
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Run a new investigation or index an incident resolution above to populate ChromaDB memory.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {entries.map((entry) => {
            const isVerifiedFix =
              entry.matchSource === 'verified_resolution' || Boolean(entry.verified);
            return (
              <article
                key={entry.id}
                className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      {entry.failureTitle}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
                      <span
                        className={`font-medium ${
                          isVerifiedFix ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {isVerifiedFix ? 'Verified Fix' : 'Prior Incident'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={getCategoryTextClass(entry.failureCategory)}>
                        {formatCategoryLabel(entry.failureCategory)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={getSeverityTextClass(entry.severity)}>
                        {entry.severity}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatPlatformLabel(entry.platform)}</span>
                      {typeof entry.occurrenceCount === 'number' && entry.occurrenceCount > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-300">
                            Seen {entry.occurrenceCount}x
                          </span>
                        </>
                      )}
                      {entry.createdAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatTimestamp(entry.createdAt)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {typeof entry.similarityScore === 'number' && (
                    <span className="font-mono tabular-nums text-xs font-semibold text-violet-400">
                      {formatPercent(entry.similarityScore)} match
                    </span>
                  )}
                </div>

                {entry.errorSignature && (
                  <p className="font-mono text-xs text-slate-300 bg-[#090D16] border border-slate-800 rounded-lg px-3 py-2">
                    {entry.errorSignature}
                  </p>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <span className="text-slate-500 font-medium block mb-1">Root Cause</span>
                    <p className="text-slate-300 leading-relaxed">{entry.rootCause}</p>
                  </div>
                  <div>
                    <span
                      className={`font-medium block mb-1 ${
                        isVerifiedFix ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {isVerifiedFix ? 'Verified Resolution' : 'Resolution Status'}
                    </span>
                    <p
                      className={`leading-relaxed ${
                        isVerifiedFix ? 'text-slate-200' : 'text-slate-400 italic'
                      }`}
                    >
                      {entry.resolution}
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
