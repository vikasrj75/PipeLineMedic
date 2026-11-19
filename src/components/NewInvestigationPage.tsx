import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileCode2,
  Loader2,
  Play,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import type {
  AnalysisProgressEvent,
  ChromaConnectionStatus,
  Investigation,
  SampleLogEntry,
} from '../types/investigation.ts';
import { analyzeLogStream, fetchSamples } from '../lib/api.ts';
import { formatPlatformLabel } from '../lib/formatters.ts';
import type { NavSection } from './LayoutShell.tsx';

interface NewInvestigationPageProps {
  onInvestigationCreated: (investigation: Investigation) => void;
  chromaStatus?: ChromaConnectionStatus | null;
  onNavigate?: (section: NavSection) => void;
}

const ACCEPTED_EXTENSIONS = ['.log', '.txt', '.json'];

const PIPELINE_STEPS: Array<{ id: AnalysisProgressEvent['stage']; label: string }> = [
  { id: 'parsing', label: 'Parse Log & Detect Platform' },
  { id: 'isolating', label: 'Isolate Failure Blocks' },
  { id: 'memory_search', label: 'Query ChromaDB Memory' },
  { id: 'ai_analysis', label: 'Gemini Root-Cause Diagnosis' },
  { id: 'saving', label: 'Persist Investigation' },
  { id: 'indexing', label: 'Index Vector Embeddings' },
];

export function NewInvestigationPage({
  onInvestigationCreated,
  chromaStatus,
  onNavigate,
}: NewInvestigationPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [filename, setFilename] = useState('pasted-pipeline.log');
  const [sourceType, setSourceType] = useState<'upload' | 'paste' | 'sample'>('paste');
  const [platformOverride, setPlatformOverride] = useState<string>('auto');
  const [rawLog, setRawLog] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  const [samples, setSamples] = useState<SampleLogEntry[]>([]);
  const [loadingSamples, setLoadingSamples] = useState(true);

  const [running, setRunning] = useState(false);
  const [progressEvent, setProgressEvent] = useState<AnalysisProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchSamples()
      .then((list) => {
        if (active) setSamples(list);
      })
      .catch(() => {
        // Non-fatal if samples fail to fetch
      })
      .finally(() => {
        if (active) setLoadingSamples(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleFile = (file: File) => {
    setError(null);
    const lower = file.name.toLowerCase();
    const isValidExt = ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
    if (!isValidExt) {
      setError('Unsupported file type. Please upload a .log, .txt, or .json CI/CD log file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('File exceeds the 10 MB log upload limit.');
      return;
    }

    const reader = new FileReader();
    setUploadProgress(10);

    reader.onprogress = (evt) => {
      if (evt.lengthComputable) {
        setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (content.trim().length === 0) {
        setUploadProgress(null);
        setRawLog('');
        setError(`Selected file "${file.name}" is empty. Please upload a non-empty .log, .txt, or .json file.`);
        return;
      }
      setFilename(file.name);
      setSourceType('upload');
      setRawLog(content);
      setUploadProgress(100);
    };
    reader.onerror = () => {
      setUploadProgress(null);
      setError('Failed to read the selected log file.');
    };
    reader.readAsText(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleFile(file);
    }
  };

  const handleLoadSample = (sample: SampleLogEntry) => {
    setError(null);
    setUploadProgress(null);
    setFilename(sample.filename);
    setSourceType('sample');
    setPlatformOverride(sample.platform);
    setRawLog(sample.rawLog);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawLog.trim()) {
      setError('Upload a log file, paste CI/CD log output, or load a sample failure log first.');
      return;
    }

    setError(null);
    setRunning(true);
    setProgressEvent({
      stage: 'parsing',
      progress: 5,
      message: 'Submitting log payload to investigation engine',
    });

    try {
      const investigation = await analyzeLogStream(
        {
          filename: filename.trim() || 'pipeline-failure.log',
          sourceType,
          platformOverride: platformOverride === 'auto' ? undefined : platformOverride,
          rawLog,
        },
        (evt) => {
          setProgressEvent(evt);
        }
      );

      onInvestigationCreated(investigation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Investigation failed.');
      setRunning(false);
    }
  };

  const lineCount = rawLog ? rawLog.split(/\r?\n/).length : 0;
  const activeStepIdx = progressEvent
    ? PIPELINE_STEPS.findIndex((s) => s.id === progressEvent.stage)
    : -1;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/80 pb-4 flex flex-col md:flex-row md:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
            New Failure Investigation
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Ingest GitHub Actions, Jenkins, or GitLab CI failure logs (.log, .txt, .json) to isolate root causes and recall matching ChromaDB incidents.
          </p>
        </div>

        {chromaStatus && !chromaStatus.connected && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Database className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span>
              ChromaDB {chromaStatus.configured ? 'unreachable' : 'unconfigured'} — log parsing, Gemini diagnosis & SQLite saving remain active.
            </span>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
              >
                Settings
              </button>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Main Upload & Paste Form */}
        <form onSubmit={handleSubmit} className="lg:col-span-2 space-y-5">
          {/* Drag and Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`rounded-xl border border-dashed p-6 text-center cursor-pointer transition-colors ${
              dragActive
                ? 'border-blue-400 bg-blue-500/10'
                : 'border-slate-700 bg-[#0F1623] hover:border-slate-500'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".log,.txt,.json,text/plain,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
              }}
            />
            <UploadCloud className="h-8 w-8 text-blue-400 mx-auto" />
            <p className="mt-2.5 text-sm font-medium text-slate-100">
              Drop a CI/CD log file here, or click to browse
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Supports .log, .txt, and .json formats up to 10 MB
            </p>

            {uploadProgress !== null && (
              <div className="mt-4 max-w-xs mx-auto">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                  <span className="truncate font-mono">{filename}</span>
                  <span className="font-mono tabular-nums">{uploadProgress}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Metadata Controls */}
          <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="log-filename"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Log Identifier / Filename
                </label>
                <input
                  id="log-filename"
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  placeholder="build-failure.log"
                  className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label
                  htmlFor="platform-select"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  CI/CD Platform Format
                </label>
                <select
                  id="platform-select"
                  value={platformOverride}
                  onChange={(e) => setPlatformOverride(e.target.value)}
                  className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="auto">Auto-Detect Platform</option>
                  <option value="github_actions">GitHub Actions</option>
                  <option value="jenkins">Jenkins</option>
                  <option value="gitlab_ci">GitLab CI</option>
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="raw-log-input"
                  className="text-xs font-medium text-slate-300"
                >
                  Raw CI/CD Log Content
                </label>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {lineCount} lines · {rawLog.length.toLocaleString()} chars
                </span>
              </div>
              <textarea
                id="raw-log-input"
                rows={13}
                value={rawLog}
                onChange={(e) => {
                  setRawLog(e.target.value);
                  if (sourceType !== 'upload') {
                    setSourceType('paste');
                  }
                }}
                placeholder="Paste raw GitHub Actions, Jenkins, GitLab CI, or JSON pipeline failure logs here..."
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 p-3.5 text-xs font-mono leading-relaxed text-slate-200 focus:outline-none focus:border-blue-500 resize-y"
              />
            </div>

            {error && (
              <div className="rounded-lg bg-rose-950/40 border border-rose-500/40 px-4 py-3 flex items-start gap-2.5 text-sm text-rose-200">
                <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-slate-500">
                Warnings are filtered cleanly · Multi-failure logs are split automatically
              </p>

              <div className="flex items-center gap-3">
                {rawLog && !running && (
                  <button
                    type="button"
                    onClick={() => {
                      setRawLog('');
                      setUploadProgress(null);
                      setFilename('pasted-pipeline.log');
                      setSourceType('paste');
                    }}
                    className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="submit"
                  disabled={running || !rawLog.trim()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium text-white transition-colors whitespace-nowrap"
                >
                  {running ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Investigating Pipeline...</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" />
                      <span>Run Investigation</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </form>

        {/* Right Column: Live Processing Status OR Built-In Sample Logs */}
        <div className="space-y-5">
          {running || progressEvent ? (
            <div className="rounded-xl bg-[#0F1623] border border-blue-500/30 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-100">
                  Investigation Pipeline Status
                </h2>
                <span className="font-mono tabular-nums text-xs text-blue-400 font-medium">
                  {progressEvent?.progress ?? 0}%
                </span>
              </div>

              <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-500 transition-all duration-300"
                  style={{ width: `${progressEvent?.progress ?? 0}%` }}
                />
              </div>

              {progressEvent && (
                <div className="text-xs text-slate-300">
                  <p className="font-medium">{progressEvent.message}</p>
                  {progressEvent.detail && (
                    <p className="text-slate-400 font-mono mt-1 break-all">
                      {progressEvent.detail}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2.5 pt-2 border-t border-slate-800/80">
                {PIPELINE_STEPS.map((step, idx) => {
                  const isDone =
                    progressEvent?.stage === 'complete' ||
                    (activeStepIdx !== -1 && idx < activeStepIdx);
                  const isCurrent =
                    progressEvent?.stage !== 'complete' && idx === activeStepIdx;
                  return (
                    <div key={step.id} className="flex items-center gap-2.5 text-xs">
                      {isDone ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                      ) : isCurrent ? (
                        <Loader2 className="h-4 w-4 text-blue-400 animate-spin shrink-0" />
                      ) : (
                        <span className="h-4 w-4 rounded-full border border-slate-700 shrink-0" />
                      )}
                      <span
                        className={
                          isDone
                            ? 'text-slate-200'
                            : isCurrent
                              ? 'text-blue-300 font-medium'
                              : 'text-slate-500'
                        }
                      >
                        {step.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-violet-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-100">
                Sample CI/CD Failure Logs
              </h2>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Load an authentic failed pipeline trace to test failure isolation, multi-error extraction, and Gemini root-cause analysis.
            </p>

            {loadingSamples ? (
              <div className="space-y-3">
                <div className="h-20 rounded-lg bg-slate-800/50 animate-pulse" />
                <div className="h-20 rounded-lg bg-slate-800/50 animate-pulse" />
              </div>
            ) : (
              <div className="space-y-3">
                {samples.map((sample) => (
                  <div
                    key={sample.id}
                    className="rounded-lg bg-[#090D16] border border-slate-800/90 p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-100 leading-snug">
                        {sample.title}
                      </p>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {sample.summary}
                    </p>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-slate-500 font-mono">
                        {formatPlatformLabel(sample.platform)} · {sample.expectedFailureCount} failure{sample.expectedFailureCount > 1 ? 's' : ''}
                      </span>
                      <button
                        type="button"
                        disabled={running}
                        onClick={() => handleLoadSample(sample)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                      >
                        <FileCode2 className="h-3.5 w-3.5 text-blue-400" />
                        <span>Load Log</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
