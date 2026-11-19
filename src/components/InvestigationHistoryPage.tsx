import React, { useCallback, useEffect, useState } from 'react';
import { Search, Trash2, AlertTriangle } from 'lucide-react';
import type { InvestigationSummary } from '../types/investigation.ts';
import { deleteInvestigationById, fetchInvestigations } from '../lib/api.ts';
import {
  formatApprovalLabel,
  formatCategoryLabel,
  formatPlatformLabel,
  formatTimestamp,
  getApprovalTextClass,
  getCategoryTextClass,
  getSeverityTextClass,
} from '../lib/formatters.ts';
import type { NavSection } from './LayoutShell.tsx';

interface InvestigationHistoryPageProps {
  onOpenInvestigation: (id: string) => void;
  onNavigate: (section: NavSection) => void;
}

export function InvestigationHistoryPage({
  onOpenInvestigation,
  onNavigate,
}: InvestigationHistoryPageProps) {
  const [items, setItems] = useState<InvestigationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [severity, setSeverity] = useState('ALL');
  const [approval, setApproval] = useState('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const list = await fetchInvestigations({
        q: query,
        platform,
        category,
        severity,
        approval,
      });
      setItems(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load investigation history.');
    } finally {
      setLoading(false);
    }
  }, [query, platform, category, severity, approval]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadData]);

  const handleDelete = async (id: string) => {
    try {
      await deleteInvestigationById(id);
      setConfirmDeleteId(null);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete investigation.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/80 pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
          Investigation History
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Search, filter, and audit all persisted CI/CD failure investigations and human approval decisions.
        </p>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-1">
          <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search filename, error, stage..."
            className="w-full rounded-lg bg-[#090D16] border border-slate-800 pl-9 pr-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
          />
        </div>

        <select
          aria-label="Filter by platform"
          value={platform}
          onChange={(e) => setPlatform(e.target.value)}
          className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
        >
          <option value="ALL">All Platforms</option>
          <option value="github_actions">GitHub Actions</option>
          <option value="jenkins">Jenkins</option>
          <option value="gitlab_ci">GitLab CI</option>
          <option value="unknown">Generic / Unknown</option>
        </select>

        <select
          aria-label="Filter by category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
        >
          <option value="ALL">All Categories</option>
          <option value="CODE_DEFECT">Code Defect</option>
          <option value="FLAKY_TEST">Flaky Test</option>
          <option value="DEPENDENCY">Dependency</option>
          <option value="INFRASTRUCTURE">Infrastructure</option>
          <option value="CONFIGURATION">Configuration</option>
        </select>

        <select
          aria-label="Filter by severity"
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
        >
          <option value="ALL">All Severities</option>
          <option value="CRITICAL">Critical</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
        </select>

        <select
          aria-label="Filter by approval status"
          value={approval}
          onChange={(e) => setApproval(e.target.value)}
          className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
        >
          <option value="ALL">All Review States</option>
          <option value="pending">Pending Review</option>
          <option value="approved">Approved</option>
          <option value="resolved">Resolved</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl bg-[#0F1623] border border-rose-500/40 p-4 flex items-center gap-2.5 text-sm text-rose-200">
          <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-11 rounded bg-slate-800/50 animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-200">No matching investigations found</p>
            <p className="text-xs text-slate-400 mt-1">
              Adjust your search filters or start a new log investigation.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('new')}
              className="mt-4 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
            >
              New Investigation
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                  <th className="py-3 px-5 font-medium">Investigation</th>
                  <th className="py-3 px-4 font-medium">Platform</th>
                  <th className="py-3 px-4 font-medium">Stage</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">Severity</th>
                  <th className="py-3 px-4 font-medium text-right">Failures</th>
                  <th className="py-3 px-4 font-medium">Decision</th>
                  <th className="py-3 px-4 font-medium text-right">Created</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-sm">
                {items.map((inv) => (
                  <tr
                    key={inv.id}
                    onClick={() => onOpenInvestigation(inv.id)}
                    className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-5 max-w-xs">
                      <p className="font-medium text-slate-100 truncate">
                        {inv.primaryTitle || inv.filename}
                      </p>
                      <p className="text-xs font-mono text-slate-500 truncate mt-0.5">
                        {inv.filename}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-300 whitespace-nowrap">
                      {formatPlatformLabel(inv.platform)}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono text-slate-400 max-w-[160px] truncate">
                      {inv.primaryFailedStage || '—'}
                    </td>
                    <td className={`py-3 px-4 text-xs whitespace-nowrap ${getCategoryTextClass(inv.primaryCategory)}`}>
                      {formatCategoryLabel(inv.primaryCategory)}
                    </td>
                    <td className={`py-3 px-4 text-xs whitespace-nowrap ${getSeverityTextClass(inv.highestSeverity)}`}>
                      {inv.highestSeverity || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-right text-slate-300">
                      {inv.totalFailures}
                    </td>
                    <td className={`py-3 px-4 text-xs whitespace-nowrap ${getApprovalTextClass(inv.approvalStatus)}`}>
                      {formatApprovalLabel(inv.approvalStatus)}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-right text-slate-400 whitespace-nowrap">
                      {formatTimestamp(inv.createdAt)}
                    </td>
                    <td
                      className="py-3 px-5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {confirmDeleteId === inv.id ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleDelete(inv.id)}
                            className="text-xs font-medium text-rose-400 hover:text-rose-300"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-xs text-slate-400 hover:text-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(inv.id)}
                          aria-label={`Delete investigation ${inv.filename}`}
                          className="p-1.5 rounded-md text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
