import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  History,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { ApprovalStatus, Investigation } from '../types/investigation.ts';
import { fetchInvestigationById, submitHumanDecision } from '../lib/api.ts';
import {
  formatApprovalLabel,
  formatCategoryLabel,
  formatPercent,
  formatPlatformLabel,
  formatTimestamp,
  getApprovalTextClass,
  getCategoryTextClass,
  getSeverityTextClass,
} from '../lib/formatters.ts';
import type { NavSection } from './LayoutShell.tsx';

interface InvestigationDetailsPageProps {
  investigationId: string;
  onBack: () => void;
  onNavigate: (section: NavSection) => void;
}

export function InvestigationDetailsPage({
  investigationId,
  onBack,
  onNavigate,
}: InvestigationDetailsPageProps) {
  const [investigation, setInvestigation] = useState<Investigation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedFailureIdx, setSelectedFailureIdx] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showRawLog, setShowRawLog] = useState(false);

  // Human decision state
  const [humanNotes, setHumanNotes] = useState('');
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({});
  const [savingDecision, setSavingDecision] = useState(false);
  const [decisionFeedback, setDecisionFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        setLoading(true);
        const inv = await fetchInvestigationById(investigationId);
        if (!active) return;
        setInvestigation(inv);
        setSelectedFailureIdx(0);
        setHumanNotes(inv.humanNotes ?? '');
        const drafts: Record<string, string> = {};
        for (const f of inv.failures) {
          drafts[f.id] = f.resolutionSummary ?? f.recommendedAction;
        }
        setResolutionDrafts(drafts);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load investigation details.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [investigationId]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDecision = async (status: ApprovalStatus) => {
    if (!investigation) return;
    try {
      setSavingDecision(true);
      setDecisionFeedback(null);
      const res = await submitHumanDecision({
        id: investigation.id,
        approvalStatus: status,
        humanNotes,
        failureResolutions: resolutionDrafts,
      });
      setInvestigation(res.investigation);
      const suffix = res.chromaSyncMessage ? ` · ${res.chromaSyncMessage}` : '';
      setDecisionFeedback(`Decision saved as "${formatApprovalLabel(status)}"${suffix}`);
    } catch (err) {
      setDecisionFeedback(
        err instanceof Error ? err.message : 'Failed to save human approval decision.'
      );
    } finally {
      setSavingDecision(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="h-24 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
        <div className="h-72 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
        <div className="h-64 rounded-xl bg-[#0F1623] border border-slate-800/90 animate-pulse" />
      </div>
    );
  }

  if (error || !investigation) {
    return (
      <div className="rounded-xl bg-[#0F1623] border border-rose-500/40 p-6 space-y-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-semibold text-slate-100">Investigation Unavailable</h2>
            <p className="mt-1 text-sm text-slate-400">{error || 'Record not found.'}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Investigation History</span>
        </button>
      </div>
    );
  }

  const failures = investigation.failures;
  const activeFailure = failures[selectedFailureIdx] ?? failures[0];

  return (
    <div className="space-y-6">
      {/* Top Bar & Investigation Header */}
      <div className="flex flex-col gap-4 pb-4 border-b border-slate-800/80">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-100 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to History</span>
          </button>

          <div className="flex items-center gap-3 text-xs">
            <Database
              className={`h-3.5 w-3.5 ${
                investigation.chromaIndexed ? 'text-emerald-400' : 'text-amber-400'
              }`}
            />
            <span className="text-slate-400">
              {investigation.chromaIndexed
                ? 'Indexed in ChromaDB'
                : 'ChromaDB indexing skipped'}
            </span>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-50">
              {activeFailure?.failureTitle || investigation.filename}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
              <span className="font-mono text-slate-200">{investigation.filename}</span>
              <span aria-hidden="true">·</span>
              <span>{formatPlatformLabel(investigation.platform)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {formatTimestamp(investigation.createdAt)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {failures.length} failure{failures.length === 1 ? '' : 's'} isolated
              </span>
              <span aria-hidden="true">·</span>
              <span className={getApprovalTextClass(investigation.approvalStatus)}>
                {formatApprovalLabel(investigation.approvalStatus)}
              </span>
            </div>
          </div>
        </div>

        {investigation.chromaStatusMessage && !investigation.chromaIndexed && (
          <div className="rounded-lg bg-[#0F1623] border border-amber-500/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
            <span>{investigation.chromaStatusMessage}</span>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
            >
              Configure ChromaDB →
            </button>
          </div>
        )}
      </div>

      {/* Multi-failure Switcher */}
      {failures.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          {failures.map((f, idx) => {
            const isSelected = idx === selectedFailureIdx;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedFailureIdx(idx)}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  isSelected
                    ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                    : 'text-slate-400 hover:text-slate-100 border border-transparent'
                }`}
              >
                <span className="font-mono tabular-nums mr-1.5">#{idx + 1}</span>
                <span>{formatCategoryLabel(f.failureCategory)}</span>
                <span className="text-slate-500 ml-1.5">· {f.failedStage}</span>
              </button>
            );
          })}
        </div>
      )}

      {activeFailure && (
        <>
          {/* Summary Diagnosis Metadata Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-4">
              <p className="text-xs text-slate-400">Failure Category</p>
              <p className={`mt-1.5 text-sm font-semibold ${getCategoryTextClass(activeFailure.failureCategory)}`}>
                {formatCategoryLabel(activeFailure.failureCategory)}
              </p>
            </div>

            <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-4">
              <p className="text-xs text-slate-400">Severity</p>
              <p className={`mt-1.5 text-sm ${getSeverityTextClass(activeFailure.severity)}`}>
                {activeFailure.severity}
              </p>
            </div>

            <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-4">
              <p className="text-xs text-slate-400">Confidence Score</p>
              <p className="mt-1.5 text-sm font-mono tabular-nums font-semibold text-slate-100">
                {formatPercent(activeFailure.confidenceScore)}
              </p>
            </div>

            <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-4">
              <p className="text-xs text-slate-400">Failed Stage / Step</p>
              <p className="mt-1.5 text-xs font-mono text-slate-200 truncate" title={`${activeFailure.failedStage} / ${activeFailure.failedStep}`}>
                {activeFailure.failedStage}
              </p>
              <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                {activeFailure.failedStep}
              </p>
            </div>

            <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-4">
              <p className="text-xs text-slate-400">Retry Recommendation</p>
              <p className="mt-1.5 text-sm font-medium flex items-center gap-1.5">
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    activeFailure.retryRecommended ? 'text-amber-400' : 'text-slate-500'
                  }`}
                />
                <span className={activeFailure.retryRecommended ? 'text-amber-300' : 'text-slate-300'}>
                  {activeFailure.retryRecommended ? 'Controlled Rerun Advised' : 'Fix Before Rerunning'}
                </span>
              </p>
            </div>
          </section>

          {/* Main 2-Column Diagnosis Body */}
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            {/* Left 2 Columns: Root Cause, Evidence, Extracted Error Block, Suggested Fix */}
            <div className="lg:col-span-2 space-y-6">
              {/* Root Cause & Reasoning */}
              <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-6 space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">Root Cause Analysis</h2>
                  <p className="mt-2 text-sm text-slate-200 leading-relaxed">
                    {activeFailure.rootCause}
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-800/80">
                  <h3 className="text-xs font-semibold text-slate-400">Primary Error Message</h3>
                  <p className="mt-1.5 font-mono text-xs text-rose-300 bg-[#090D16] border border-slate-800 rounded-lg p-3 break-words">
                    {activeFailure.errorMessage}
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-800/80">
                  <h3 className="text-xs font-semibold text-slate-400">Analytical Reasoning</h3>
                  <p className="mt-1.5 text-sm text-slate-300 leading-relaxed">
                    {activeFailure.reasoning}
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <span className="text-slate-500">Job / Runner:</span>{' '}
                    <span className="font-mono text-slate-300">{activeFailure.jobName}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Timestamp:</span>{' '}
                    <span className="font-mono tabular-nums text-slate-300">
                      {activeFailure.timestamp || 'Not present in log'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Exit Code:</span>{' '}
                    <span className="font-mono tabular-nums text-slate-300">
                      {activeFailure.exitCode !== null && activeFailure.exitCode !== undefined
                        ? activeFailure.exitCode
                        : 'Not reported'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Occurrences in Log:</span>{' '}
                    <span className="font-mono tabular-nums text-slate-300">
                      {activeFailure.occurrenceCount ?? 1}
                    </span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-slate-500">Error Signature:</span>{' '}
                    <span className="font-mono text-slate-200">{activeFailure.errorSignature}</span>
                  </div>
                  {activeFailure.fileReferences.length > 0 && (
                    <div className="sm:col-span-2">
                      <span className="text-slate-500">File References:</span>{' '}
                      <span className="font-mono text-blue-300">
                        {activeFailure.fileReferences.join(' · ')}
                      </span>
                    </div>
                  )}
                  {activeFailure.stackTrace && (
                    <div className="sm:col-span-2 pt-2">
                      <span className="text-slate-500 block mb-1.5">Extracted Stack Trace:</span>
                      <pre className="font-mono text-[11px] leading-5 text-slate-300 bg-[#090D16] border border-slate-800 rounded-lg p-3 overflow-x-auto whitespace-pre-wrap">
                        {activeFailure.stackTrace}
                      </pre>
                    </div>
                  )}
                </div>
              </div>

              {/* Supporting Log Evidence */}
              <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-6">
                <h2 className="text-base font-semibold text-slate-100">
                  Supporting Log Evidence
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 mb-4">
                  Verbatim lines extracted directly from the failed pipeline log
                </p>

                {activeFailure.supportingEvidence.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No verbatim supporting lines were isolated for this block.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {activeFailure.supportingEvidence.map((line, i) => (
                      <li
                        key={i}
                        className="font-mono text-xs text-slate-200 bg-[#090D16] border border-slate-800/90 rounded-lg px-3.5 py-2.5 overflow-x-auto"
                      >
                        {line}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Extracted Error Block */}
              <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800/90 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      Extracted Error Context Block
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Isolated failure window with warnings excluded
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('block', activeFailure.extractedBlock)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 transition-colors"
                  >
                    {copiedKey === 'block' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Block</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-5 bg-[#090D16] text-xs font-mono leading-relaxed text-slate-300 overflow-x-auto max-h-96">
                  {activeFailure.extractedBlock}
                </pre>
              </div>
            </div>

            {/* Right Column: Recommendations, ChromaDB Matches & Human Approval */}
            <div className="space-y-6">
              {/* Recommended Corrective Action & Suggested Fix */}
              <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-100">
                    Recommended Action
                  </h2>
                  <span className="text-[11px] font-medium text-amber-400">
                    Human Approval Required
                  </span>
                </div>

                <p className="text-sm text-slate-200 leading-relaxed">
                  {activeFailure.recommendedAction}
                </p>

                <div className="pt-3 border-t border-slate-800/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-400">Suggested Fix</h3>
                    <button
                      type="button"
                      onClick={() => copyText('fix', activeFailure.suggestedFix)}
                      className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                    >
                      {copiedKey === 'fix' ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-[#090D16] border border-slate-800 text-xs font-mono text-emerald-300 whitespace-pre-wrap break-words">
                    {activeFailure.suggestedFix}
                  </pre>
                </div>
              </div>

              {/* Similar Historical Incidents (ChromaDB) */}
              <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-violet-400 shrink-0" />
                    <h2 className="text-base font-semibold text-slate-100">
                      Similar Historical Incidents
                    </h2>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">≥ 75% cosine</span>
                </div>

                {activeFailure.historicalMatches.length === 0 ? (
                  <div className="text-xs text-slate-400 leading-relaxed space-y-2">
                    <p>
                      No historical incidents above the 75% cosine similarity threshold were retrieved from ChromaDB for this failure.
                    </p>
                    {!investigation.chromaIndexed && (
                      <button
                        type="button"
                        onClick={() => onNavigate('settings')}
                        className="text-blue-400 hover:text-blue-300 font-medium"
                      >
                        Check ChromaDB Settings →
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {activeFailure.historicalMatches.map((match) => {
                      const isVerified =
                        match.matchSource === 'verified_resolution' || Boolean(match.verified);
                      return (
                        <div
                          key={match.id}
                          className="rounded-lg bg-[#090D16] border border-slate-800/90 p-3.5 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-100 leading-snug">
                              {match.matchedTitle}
                            </p>
                            <span className="font-mono tabular-nums text-xs font-semibold text-violet-400 shrink-0">
                              {formatPercent(match.similarityScore)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            <span
                              className={`font-medium ${
                                isVerified ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              {isVerified ? 'Verified Fix' : 'Prior Incident'}
                            </span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span className={getCategoryTextClass(match.matchedCategory)}>
                              {formatCategoryLabel(match.matchedCategory)}
                            </span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span>{formatPlatformLabel(match.matchedPlatform)}</span>
                          </p>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            <strong className="text-slate-300 font-medium">Root Cause:</strong>{' '}
                            {match.matchedRootCause}
                          </p>
                          <p
                            className={`text-xs leading-relaxed ${
                              isVerified ? 'text-emerald-300/90' : 'text-slate-400 italic'
                            }`}
                          >
                            <strong
                              className={`font-medium not-italic ${
                                isVerified ? 'text-emerald-400' : 'text-slate-300'
                              }`}
                            >
                              {isVerified ? 'Verified Resolution:' : 'Status:'}
                            </strong>{' '}
                            {match.matchedResolution}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Human Governance & Approval Panel */}
              <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-blue-400 shrink-0" />
                  <h2 className="text-base font-semibold text-slate-100">
                    Human Decision & Resolution
                  </h2>
                </div>
                <p className="text-xs text-slate-400">
                  PipelineMedic never executes retries or edits code automatically. Review and approve the recommendation or log your verified resolution for ChromaDB memory.
                </p>

                <div>
                  <label
                    htmlFor="failure-resolution-input"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Verified Resolution (Stored for Failure #{activeFailure.sequenceIndex + 1})
                  </label>
                  <textarea
                    id="failure-resolution-input"
                    rows={3}
                    value={resolutionDrafts[activeFailure.id] ?? ''}
                    onChange={(e) =>
                      setResolutionDrafts((prev) => ({
                        ...prev,
                        [activeFailure.id]: e.target.value,
                      }))
                    }
                    placeholder="Describe the final fix applied..."
                    className="w-full rounded-lg bg-[#090D16] border border-slate-800 p-2.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="human-notes-input"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Reviewer Notes
                  </label>
                  <textarea
                    id="human-notes-input"
                    rows={2}
                    value={humanNotes}
                    onChange={(e) => setHumanNotes(e.target.value)}
                    placeholder="Optional PR link, ticket ID, or rerun confirmation..."
                    className="w-full rounded-lg bg-[#090D16] border border-slate-800 p-2.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                  />
                </div>

                {decisionFeedback && (
                  <p className="text-xs text-blue-300 bg-blue-950/30 border border-blue-500/30 rounded-lg px-3 py-2">
                    {decisionFeedback}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingDecision}
                    onClick={() => handleDecision('approved')}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Approve</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingDecision}
                    onClick={() => handleDecision('resolved')}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Mark Resolved</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingDecision}
                    onClick={() => handleDecision('rejected')}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-rose-900/60 hover:text-rose-200 disabled:opacity-50 text-xs font-medium text-slate-300 transition-colors"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Collapsible Full Raw Log */}
          <section className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowRawLog((prev) => !prev)}
              className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-800/30 transition-colors"
            >
              <div>
                <span className="text-sm font-semibold text-slate-100">Full Uploaded Raw Log</span>
                <span className="ml-3 text-xs font-mono tabular-nums text-slate-500">
                  {investigation.rawLog.split(/\r?\n/).length} lines
                </span>
              </div>
              {showRawLog ? (
                <ChevronUp className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              )}
            </button>
            {showRawLog && (
              <pre className="p-5 bg-[#090D16] border-t border-slate-800/80 text-xs font-mono leading-relaxed text-slate-400 overflow-x-auto max-h-[480px]">
                {investigation.rawLog}
              </pre>
            )}
          </section>
        </>
      )}
    </div>
  );
}
