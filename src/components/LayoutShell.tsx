import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  ChevronRight,
  Database,
  FilePlus2,
  History,
  Menu,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { ChromaConnectionStatus } from '../types/investigation.ts';

export type NavSection =
  | 'overview'
  | 'new'
  | 'history'
  | 'analytics'
  | 'knowledge'
  | 'settings'
  | 'details';

interface LayoutShellProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  breadcrumbDetail?: string;
  chromaStatus?: ChromaConnectionStatus | null;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: Exclude<NavSection, 'details'>;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'new', label: 'New Investigation', icon: FilePlus2 },
  { id: 'history', label: 'Investigation History', icon: History },
  { id: 'analytics', label: 'Failure Analytics', icon: BarChart3 },
  { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const SECTION_LABELS: Record<NavSection, string> = {
  overview: 'Overview',
  new: 'New Investigation',
  history: 'Investigation History',
  analytics: 'Failure Analytics',
  knowledge: 'Knowledge Base',
  settings: 'Settings',
  details: 'Investigation Details',
};

export function LayoutShell({
  activeSection,
  onNavigate,
  breadcrumbDetail,
  chromaStatus,
  children,
}: LayoutShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleSelect = (id: Exclude<NavSection, 'details'>) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0F1623] border-r border-slate-800/90">
      <div className="px-5 py-5 border-b border-slate-800/90">
        <button
          type="button"
          onClick={() => handleSelect('overview')}
          className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600/15 border border-blue-500/30 text-blue-400">
            <ShieldAlert className="h-4 w-4" />
          </span>
          <span className="font-semibold text-base tracking-tight text-slate-100 whitespace-nowrap">
            PipelineMedic
          </span>
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive =
            activeSection === item.id ||
            (activeSection === 'details' && item.id === 'history');

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                isActive
                  ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border border-transparent'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-blue-400' : 'text-slate-500'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-4 border-t border-slate-800/90 space-y-3">
        <button
          type="button"
          onClick={() => handleSelect('settings')}
          className="w-full rounded-lg bg-[#090D16] border border-slate-800/90 hover:border-slate-700 px-3 py-2.5 text-left transition-colors"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-slate-300 font-medium">
              <Database
                className={`h-3.5 w-3.5 shrink-0 ${
                  chromaStatus?.connected ? 'text-emerald-400' : 'text-amber-400'
                }`}
              />
              <span>ChromaDB</span>
            </span>
            <span
              className={`font-medium ${
                chromaStatus?.connected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {!chromaStatus
                ? 'Checking...'
                : chromaStatus.connected
                  ? 'Connected'
                  : chromaStatus.configured
                    ? 'Unreachable'
                    : 'Not Configured'}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500 truncate">
            {chromaStatus?.connected
              ? `${chromaStatus.documentCount ?? 0} vector${chromaStatus.documentCount === 1 ? '' : 's'} · ${chromaStatus.collectionName}`
              : 'SQLite + Gemini active · Configure'}
          </p>
        </button>

        <p className="px-1 text-[11px] text-slate-500 leading-relaxed">
          Human-reviewed CI/CD triage · No auto-retries or code mutations
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-200 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-64 max-w-[80vw] h-full z-10">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-4 right-3 p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-[#090D16]/95 backdrop-blur border-b border-slate-800/90 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                PipelineMedic
              </span>
              <ChevronRight className="h-4 w-4 text-slate-600 hidden sm:inline shrink-0" />
              <span className="font-medium text-slate-100 whitespace-nowrap">
                {SECTION_LABELS[activeSection]}
              </span>
              {breadcrumbDetail && (
                <>
                  <ChevronRight className="h-4 w-4 text-slate-600 shrink-0" />
                  <span className="text-slate-400 font-mono text-xs truncate max-w-[200px] sm:max-w-xs">
                    {breadcrumbDetail}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="shrink-0">
            {activeSection !== 'new' && (
              <button
                type="button"
                onClick={() => onNavigate('new')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              >
                <FilePlus2 className="h-4 w-4" />
                <span>New Investigation</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
