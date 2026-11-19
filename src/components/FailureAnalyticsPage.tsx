import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, FilePlus2 } from 'lucide-react';
import type { AnalyticsSummary, FailureCategory, SeverityLevel } from '../types/investigation.ts';
import { fetchAnalytics } from '../lib/api.ts';
import {
  formatCategoryLabel,
  formatPlatformLabel,
  formatTimestamp,
  getCategoryTextClass,
} from '../lib/formatters.ts';
import type { NavSection } from './LayoutShell.tsx';

interface FailureAnalyticsPageProps {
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

export function FailureAnalyticsPage({
  onOpenInvestigation,
  onNavigate,
}: FailureAnalyticsPageProps) {
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchAnalytics()
      .then((res) => {
        if (active) {
          setAnalytics(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load analytics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-20 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
          <div className="h-72 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !analytics) {
    return (
      <div className="rounded-xl bg-[#0F1623] border border-rose-500/40 p-6 flex items-center gap-3 text-sm text-rose-200">
        <AlertTriangle className="h-5 w-5 text-rose-400 shrink-0" />
        <span>{error || 'Analytics unavailable.'}</span>
      </div>
    );
  }

  if (analytics.totalInvestigations === 0) {
    return (
      <div className="space-y-6">
        <div className="border-b border-slate-800/80 pb-4">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
            Failure Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Category trends, platform breakdown, severity distribution, and recurring signatures.
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-10 text-center">
          <p className="text-base font-semibold text-slate-100">No analytics data yet</p>
          <p className="mt-1.5 text-sm text-slate-400">
            Run at least one CI/CD failure investigation to populate category, severity, and trend charts.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('new')}
            className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            <FilePlus2 className="h-4 w-4" />
            <span>New Investigation</span>
          </button>
        </div>
      </div>
    );
  }

  const severityPieData = analytics.severityBreakdown.filter((s) => s.count > 0);
  const platformData = analytics.platformBreakdown.map((p) => ({
    ...p,
    label: formatPlatformLabel(p.platform),
  }));

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/80 pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
          Failure Analytics
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Aggregate failure intelligence computed from <span className="font-mono tabular-nums text-slate-200">{analytics.totalInvestigations}</span> investigations and <span className="font-mono tabular-nums text-slate-200">{analytics.totalFailuresIsolated}</span> isolated errors.
        </p>
      </div>

      {/* Row 1: Category Breakdown + Severity Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
          <h2 className="text-base font-semibold text-slate-100">
            Failure Classification Breakdown
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Distribution across the five core failure taxonomies
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.categoryBreakdown.map((c) => ({
                  ...c,
                  label: formatCategoryLabel(c.category),
                }))}
              >
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke="#94a3b8"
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
                <Bar dataKey="count" name="Failures" radius={[4, 4, 0, 0]} barSize={36}>
                  {analytics.categoryBreakdown.map((entry) => (
                    <Cell key={entry.category} fill={CATEGORY_COLORS[entry.category]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
          <h2 className="text-base font-semibold text-slate-100">
            Severity Breakdown
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Proportion of Critical, High, Medium, and Low severity failures
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={severityPieData}
                    dataKey="count"
                    nameKey="severity"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={3}
                  >
                    {severityPieData.map((entry) => (
                      <Cell key={entry.severity} fill={SEVERITY_COLORS[entry.severity]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#090d16',
                      borderColor: '#1e293b',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#e2e8f0',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-3">
              {analytics.severityBreakdown.map((s) => (
                <div key={s.severity} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: SEVERITY_COLORS[s.severity] }}
                    />
                    <span className="text-slate-300">{s.severity}</span>
                  </div>
                  <span className="font-mono tabular-nums text-slate-200">{s.count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Daily Trends + Platform Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
          <h2 className="text-base font-semibold text-slate-100">
            Investigation & Failure Volume Over Time
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Daily pipeline failure cadence
          </p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={analytics.dailyTrends}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} />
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
                  fill="#3b82f6"
                  fillOpacity={0.2}
                />
                <Area
                  type="monotone"
                  dataKey="failures"
                  name="Isolated Failures"
                  stroke="#8b5cf6"
                  fill="#8b5cf6"
                  fillOpacity={0.2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5">
          <h2 className="text-base font-semibold text-slate-100">
            CI/CD Platform Distribution
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Investigations grouped by detected CI/CD runner format
          </p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={platformData}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#090d16',
                    borderColor: '#1e293b',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#e2e8f0',
                  }}
                />
                <Bar dataKey="count" name="Investigations" fill="#3b82f6" radius={[4, 4, 0, 0]} barSize={40} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Top Recurring Error Signatures Table */}
      <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/90">
          <h2 className="text-base font-semibold text-slate-100">
            Top Recurring Error Signatures
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Click any signature to inspect its most recent investigation
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                <th className="py-3 px-5 font-medium">Error Signature</th>
                <th className="py-3 px-4 font-medium">Category</th>
                <th className="py-3 px-4 font-medium text-right">Occurrences</th>
                <th className="py-3 px-5 font-medium text-right">Last Seen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-sm">
              {analytics.topSignatures.map((sig) => (
                <tr
                  key={`${sig.signature}-${sig.category}`}
                  onClick={() => onOpenInvestigation(sig.latestInvestigationId)}
                  className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                >
                  <td className="py-3 px-5 font-mono text-xs text-slate-200 max-w-lg truncate">
                    {sig.signature}
                  </td>
                  <td className={`py-3 px-4 text-xs whitespace-nowrap ${getCategoryTextClass(sig.category)}`}>
                    {formatCategoryLabel(sig.category)}
                  </td>
                  <td className="py-3 px-4 text-xs font-mono tabular-nums text-right text-slate-200">
                    {sig.count}
                  </td>
                  <td className="py-3 px-5 text-xs font-mono tabular-nums text-right text-slate-400 whitespace-nowrap">
                    {formatTimestamp(sig.lastSeen)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
