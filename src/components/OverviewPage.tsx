import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Database, FilePlus2, AlertTriangle } from 'lucide-react';
import type {
  AnalyticsSummary,
  ChromaConnectionStatus,
  FailureCategory,
  SeverityLevel,
} from '../types/investigation.ts';
import { fetchAnalytics, fetchChromaSettings } from '../lib/api.ts';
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

interface OverviewPageProps {
  onOpenInvestigation: (id: string) => void;
  onNavigate: (section: NavSection) => void;
}

const CATEGORY_COLORS: Record<FailureCategory, string> = {
  CODE_DEFECT: '#f43f5e',
  FLAKY_TEST: '#f59e0b',
  DEPENDENCY: '#8b5cf6',
  INFRASTRUCTURE: '#38bdf8',
  CONFIGURATION: '#fb923c',
};

const SEVERITY_COLORS: Record<SeverityLevel, string> = {
  CRITICAL: '#f43f5e',
  HIGH: '#fb923c',
  MEDIUM: '#f59e0b',
  LOW: '#64748b',
};

export function OverviewPage({ onOpenInvestigation, onNavigate }: OverviewPageProps) {
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [chromaStatus, setChromaStatus] = useState<ChromaConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        setLoading(true);
        const [analyticsData, settingsData] = await Promise.all([
          fetchAnalytics(),
          fetchChromaSettings(),
        ]);
        if (!active) return;
        setAnalytics(analyticsData);
        setChromaStatus(settingsData.status);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load dashboard metrics.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-24 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-28 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
          <div className="h-72 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl bg-[#0F1623] border border-rose-500/40 p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-semibold text-slate-100">Unable to load dashboard</h2>
            <p className="mt-1 text-sm text-slate-400">{error}</p>
          </div>
        </div>
      </div>
    );
  }

  const data = analytics!;
  const sortedCategories = [...data.categoryBreakdown].sort((a, b) => b.count - a.count);
  const topCategory = sortedCategories[0];

  return (
    <div className="space-y-6">
      {/* Executive Header */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-2 border-b border-slate-800/80">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-50">
            Pipeline Failure Operations
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Your Intelligent CI/CD Failure Investigation Agent · Root-cause isolation, ChromaDB incident recall, and human-reviewed fixes.
          </p>
        </div>

        {chromaStatus && (
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-2 text-xs text-slate-400 hover:text-slate-200 transition-colors self-start md:self-auto whitespace-nowrap"
          >
            <Database
              className={`h-3.5 w-3.5 ${
                chromaStatus.connected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            />
            <span>
              ChromaDB:{' '}
              <strong className={chromaStatus.connected ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                {chromaStatus.connected
                  ? `Connected (${chromaStatus.documentCount ?? 0} vectors)`
                  : chromaStatus.configured
                    ? 'Unreachable'
                    : 'Not Configured'}
              </strong>
            </span>
          </button>
        )}
      </section>

      {/* 4-Column KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
          <p className="text-xs font-medium text-slate-400">Total Investigations</p>
          <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-50">
            {data.totalInvestigations}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            <span className="tabular-nums">{data.totalFailuresIsolated}</span> isolated failures analyzed
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
          <p className="text-xs font-medium text-slate-400">Successful Investigations</p>
          <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-emerald-400">
            {data.successfulInvestigations}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {data.totalInvestigations > 0
              ? `${Math.round((data.successfulInvestigations / data.totalInvestigations) * 100)}% completion rate`
              : 'No runs completed yet'}
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
          <p className="text-xs font-medium text-slate-400">Most Frequent Failure Type</p>
          <p className="mt-2 text-xl font-semibold text-slate-100 truncate">
            {topCategory && topCategory.count > 0
              ? formatCategoryLabel(topCategory.category)
              : 'No Data Yet'}
          </p>
          <p className="mt-2.5 text-xs text-slate-500 tabular-nums">
            {topCategory && topCategory.count > 0
              ? `${topCategory.count} incident${topCategory.count === 1 ? '' : 's'} recorded`
              : 'Upload a CI/CD log to classify'}
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
          <p className="text-xs font-medium text-slate-400">Human Governance Queue</p>
          <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-blue-400">
            {data.pendingApprovalCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {data.approvedCount + data.resolvedCount} approved or resolved
          </p>
        </div>
      </section>

      {data.totalInvestigations === 0 ? (
        <section className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-10 text-center">
          <h2 className="text-lg font-semibold text-slate-100">
            No pipeline investigations recorded yet
          </h2>
          <p className="mt-2 text-sm text-slate-400 max-w-xl mx-auto">
            Upload a failed GitHub Actions, Jenkins, or GitLab CI log, paste raw build output, or run one of the built-in sample failure logs to generate your first root-cause investigation.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('new')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition-colors"
            >
              <FilePlus2 className="h-4 w-4" />
              <span>Start First Investigation</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium text-slate-200 transition-colors"
            >
              <span>Configure ChromaDB Memory</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Charts Row */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Historical Failure Trends */}
            <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    Historical Failure Trends
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Daily investigations vs. isolated failures
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('analytics')}
                  className="text-xs text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>Full Analytics</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.dailyTrends}>
                    <defs>
                      <linearGradient id="invGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="failGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="date"
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      stroke="#64748b"
                      fontSize={11}
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#090d16',
                        borderColor: '#1e293b',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#e2e8f0',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="investigations"
                      name="Investigations"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#invGrad)"
                    />
                    <Area
                      type="monotone"
                      dataKey="failures"
                      name="Isolated Failures"
                      stroke="#8b5cf6"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#failGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Failures by Category */}
            <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
              <div className="mb-4">
                <h2 className="text-base font-semibold text-slate-100">
                  Failures by Category
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Primary AI classification distribution across isolated blocks
                </p>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.categoryBreakdown.map((item) => ({
                      ...item,
                      label: formatCategoryLabel(item.category),
                    }))}
                    layout="vertical"
                    margin={{ left: 16, right: 16 }}
                  >
                    <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" horizontal={false} />
                    <XAxis
                      type="number"
                      stroke="#64748b"
                      fontSize={11}
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="label"
                      stroke="#94a3b8"
                      fontSize={12}
                      width={105}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#090d16',
                        borderColor: '#1e293b',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#e2e8f0',
                      }}
                    />
                    <Bar dataKey="count" name="Failures" radius={[0, 4, 4, 0]} barSize={20}>
                      {data.categoryBreakdown.map((entry) => (
                        <Cell
                          key={entry.category}
                          fill={CATEGORY_COLORS[entry.category]}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>

          {/* Severity + Top Recurring Signatures */}
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
              <h2 className="text-base font-semibold text-slate-100">
                Failure Severity Distribution
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 mb-5">
                Impact classification across isolated failures
              </p>
              <div className="space-y-4">
                {data.severityBreakdown.map((item) => {
                  const pct =
                    data.totalFailuresIsolated > 0
                      ? Math.round((item.count / data.totalFailuresIsolated) * 100)
                      : 0;
                  return (
                    <div key={item.severity}>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className={getSeverityTextClass(item.severity)}>
                          {item.severity}
                        </span>
                        <span className="font-mono tabular-nums text-slate-300">
                          {item.count} · {pct}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-800/90 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: SEVERITY_COLORS[item.severity],
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-2 rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
              <h2 className="text-base font-semibold text-slate-100">
                Top Recurring Error Signatures
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 mb-4">
                Normalized failure signatures ranked by frequency
              </p>

              {data.topSignatures.length === 0 ? (
                <p className="text-sm text-slate-500 py-6">No recurring signatures captured yet.</p>
              ) : (
                <div className="divide-y divide-slate-800/80">
                  {data.topSignatures.slice(0, 5).map((sig) => (
                    <button
                      key={`${sig.signature}-${sig.category}`}
                      type="button"
                      onClick={() => onOpenInvestigation(sig.latestInvestigationId)}
                      className="w-full py-2.5 flex items-center justify-between gap-4 text-left hover:bg-slate-800/30 px-2 -mx-2 rounded-md transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-xs text-slate-200 truncate">
                          {sig.signature}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          <span className={getCategoryTextClass(sig.category)}>
                            {formatCategoryLabel(sig.category)}
                          </span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>Last seen {formatTimestamp(sig.lastSeen)}</span>
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-xs font-medium text-slate-300 shrink-0">
                        {sig.count}x
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Recent Investigations Table */}
          <section className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800/90 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-100">Recent Investigations</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Select any run to inspect root-cause diagnosis and historical matches
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="text-xs text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <span>View All</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                    <th className="py-3 px-5 font-medium">Log / Diagnosis</th>
                    <th className="py-3 px-4 font-medium">Platform</th>
                    <th className="py-3 px-4 font-medium">Category</th>
                    <th className="py-3 px-4 font-medium">Severity</th>
                    <th className="py-3 px-4 font-medium text-right">Failures</th>
                    <th className="py-3 px-4 font-medium">Review State</th>
                    <th className="py-3 px-5 font-medium text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-sm">
                  {data.recentInvestigations.map((inv) => (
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
                      <td className="py-3 px-5 text-xs font-mono tabular-nums text-right text-slate-400 whitespace-nowrap">
                        {formatTimestamp(inv.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
