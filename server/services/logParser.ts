import type { CicdPlatform } from '../../src/types/investigation.ts';

export interface IsolatedLogBlock {
  sequenceIndex: number;
  failedStage: string;
  failedStep: string;
  jobName: string;
  timestamp: string | null;
  exitCode: number | null;
  stackTrace: string | null;
  occurrenceCount: number;
  fileReferences: string[];
  extractedBlock: string;
  errorSignature: string;
  primaryErrorLine: string;
}

export interface ParsedLogResult {
  platform: CicdPlatform;
  normalizedLinesCount: number;
  warningsIgnoredCount: number;
  hasExplicitFailure: boolean;
  explicitFailureCount: number;
  duplicatesDeduplicatedCount: number;
  isIncompleteLog: boolean;
  wasChunkedOrTruncated: boolean;
  blocks: IsolatedLogBlock[];
}

const ANSI_REGEX = /\x1B\[[0-9;?]*[a-zA-Z]|\r/g;
const MAX_SAFE_SPLIT_CHARS = 25_000_000;
const MAX_SCAN_LINES = 60_000;
const MAX_BLOCK_CHARS = 7_000;

function stripAnsi(input: string): string {
  return input.replace(ANSI_REGEX, '');
}

const LEADING_TS_REGEX =
  /^(?:\[(?:\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?Z?|\d{2}-[A-Za-z]{3}-\d{4}\s+\d{2}:\d{2}:\d{2}(?:[.,]\d+)?|\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)\]\s?|\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?Z?\s?|\d{2}-[A-Za-z]{3}-\d{4}\s+\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\s?|[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s?)/;

function stripLeadingTimestamp(line: string): string {
  return line.replace(LEADING_TS_REGEX, '');
}

/**
 * Normalizes .json log payloads (GitHub Actions API, Jenkins Blue Ocean, GitLab JSON traces, or raw JSON arrays)
 * into clean line-oriented logs before failure isolation.
 */
function normalizeInputLog(rawInput: string, filename: string): string {
  const trimmed = rawInput.trim();
  const looksJson =
    filename.toLowerCase().endsWith('.json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  if (looksJson) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const lines: string[] = [];

      const visit = (node: unknown, prefix = ''): void => {
        if (node === null || node === undefined) return;
        if (typeof node === 'string') {
          for (const sub of node.split(/\r?\n/)) {
            if (sub.trim()) lines.push(prefix ? `${prefix} ${sub}` : sub);
          }
          return;
        }
        if (Array.isArray(node)) {
          for (const item of node) {
            visit(item, prefix);
          }
          return;
        }
        if (typeof node === 'object') {
          const obj = node as Record<string, unknown>;
          const ts = obj.timestamp || obj.time || obj.created_at || obj.startedAt;
          const stage = obj.stage || obj.step || obj.job || obj.name;
          const level = obj.level || obj.severity || obj.status;
          const message =
            obj.message || obj.log || obj.output || obj.error || obj.text || obj.trace;

          if (typeof message === 'string') {
            const headerParts = [
              ts ? String(ts) : '',
              stage ? `[${String(stage)}]` : '',
              level ? `${String(level).toUpperCase()}:` : '',
            ].filter(Boolean);
            const hdr = headerParts.join(' ');
            for (const sub of message.split(/\r?\n/)) {
              if (sub.trim()) lines.push(hdr ? `${hdr} ${sub}` : sub);
            }
            if (Array.isArray(obj.steps)) visit(obj.steps);
            if (Array.isArray(obj.jobs)) visit(obj.jobs);
            if (Array.isArray(obj.stages)) visit(obj.stages);
            return;
          }

          for (const [k, v] of Object.entries(obj)) {
            if (typeof v === 'object' && v !== null) {
              visit(
                v,
                k === 'steps' || k === 'jobs' || k === 'stages' || k === 'logs' ? '' : `[${k}]`
              );
            } else if (v !== undefined && v !== null && String(v).trim()) {
              lines.push(`${k}: ${String(v)}`);
            }
          }
        }
      };

      visit(parsed);
      if (lines.length > 0) {
        return stripAnsi(lines.join('\n'));
      }
    } catch {
      // Fall through to plain-text parsing if JSON is malformed or partial
    }
  }

  return stripAnsi(rawInput);
}

export function detectCicdPlatform(rawText: string, override?: string): CicdPlatform {
  if (
    override === 'github_actions' ||
    override === 'jenkins' ||
    override === 'gitlab_ci'
  ) {
    return override;
  }

  // Sample head + tail for extremely large logs so detection stays O(1)
  const sample =
    rawText.length > 150_000
      ? `${rawText.slice(0, 75_000)}\n${rawText.slice(-75_000)}`
      : rawText;

  let ghScore = 0;
  let jenkinsScore = 0;
  let gitlabScore = 0;

  if (/##\[group\]|##\[endgroup\]|##\[error\]|##\[warning\]|::error(?:\s|::)/i.test(sample)) {
    ghScore += 6;
  }
  if (/actions\/checkout|\/home\/runner\/work\/|\/opt\/hostedtoolcache|GITHUB_WORKSPACE|Runner image:/i.test(sample)) {
    ghScore += 4;
  }
  if (/Process completed with exit code \d+|Current runner version:|Syncing repository:/i.test(sample)) {
    ghScore += 3;
  }

  if (/\[Pipeline\]|Finished:\s*(?:FAILURE|ABORTED|UNSTABLE|SUCCESS)|Running on jenkins-/i.test(sample)) {
    jenkinsScore += 6;
  }
  if (/script returned exit code \d+|withCredentials|\/var\/jenkins_home|Started by (?:user|upstream|timer|SCM)|Building in workspace/i.test(sample)) {
    jenkinsScore += 4;
  }
  if (/hudson\.|org\.jenkinsci\./i.test(sample)) {
    jenkinsScore += 3;
  }

  if (/Running with gitlab-runner|section_start:\d+:|section_end:\d+:/i.test(sample)) {
    gitlabScore += 6;
  }
  if (/ERROR:\s*Job failed:|Using (?:kubernetes|docker|shell) executor|Preparing the "(?:docker|kubernetes|shell)" executor/i.test(sample)) {
    gitlabScore += 4;
  }
  if (/Getting source from Git repository|command terminated with exit code \d+|\/builds\//i.test(sample)) {
    gitlabScore += 3;
  }

  const max = Math.max(ghScore, jenkinsScore, gitlabScore);
  if (max === 0) return 'unknown';
  if (ghScore === max) return 'github_actions';
  if (jenkinsScore === max) return 'jenkins';
  return 'gitlab_ci';
}

const WARNING_PATTERNS = [
  /\bnpm (?:warn|WARN)\b/,
  /\byarn warning\b/i,
  /^(?:##\[warning\]|::warning(?:\s|::))/i,
  /(?:^|\s)\[?warning\]?[:\s]/i,
  /\bDEPRECATION:\s+/i,
  /\bDeprecationWarning\b|\bExperimentalWarning\b|\bResourceWarning\b|\bUserWarning\b/,
  /\bPeer dependency warning\b/i,
  /^\s*warn(?:ing)?\s+[-:>]/i,
  /\bWARN\b.*\bdeprecated\b/i,
  /\bwarning TS\d+:/i,
  /\b0 errors,\s*\d+\s*warnings?\b/i,
  /\b\d+\s+passed,\s*\d+\s+warnings?\s+in\b/i,
  /\(\s*0 failed\b/i,
];

const GENERIC_EXIT_SUMMARY_PATTERNS = [
  /##\[error\]\s*Process completed with exit code \d+/i,
  /Process completed with exit code [1-9]\d*/i,
  /Finished:\s*(?:FAILURE|ABORTED)/i,
  /ERROR:\s*Job failed/i,
  /ERROR:\s*script returned exit code \d+/i,
  /command terminated with exit code [1-9]\d*/i,
];

const FATAL_ERROR_PATTERNS = [
  /##\[error\]/i,
  /^::error(?:\s+[^:]*)?::/i,
  /ERROR:\s*Job failed/i,
  /ERROR:\s*script returned exit code/i,
  /Finished:\s*(?:FAILURE|ABORTED)/i,
  /Process completed with exit code [1-9]\d*/i,
  /command terminated with exit code [1-9]\d*/i,
  /script returned exit code [1-9]\d*/i,
  /exited with (?:code|status) [1-9]\d*/i,
  /exit status [1-9]\d*/i,
  /\bnpm (?:error|ERR!)\b/,
  /\bERESOLVE\b/i,
  /\bE404\b/,
  /\[ERROR\]/,
  /\bFAILURE:\s+Build failed with an exception/i,
  /\bFATAL[:\s]/i,
  /\bCRITICAL[:\s]/i,
  /\bAssertionError\b/,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError):/,
  /\b(?:ModuleNotFoundError|ImportError|KeyError|ValueError|RuntimeError|ConnectionError|PermissionError):/,
  /\bCannot find module\b/i,
  /\berror TS\d+:/,
  /\b(?:ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|EACCES|EPERM|ENOSPC)\b/,
  /\b(?:OutOfMemoryError|JavaScript heap out of memory|OOMKilled|Cannot allocate memory|No space left on device)\b/i,
  /\bTimeoutError\b|Timeout \d+ms exceeded|\btimed out waiting\b|\bDeadlineExceeded\b/i,
  /^\s*(?:FAIL|FAILED)\s+\S+/,
  /^\s*---\s*FAIL:\s+\S+/,
  /^E\s+(?:AssertionError|playwright\.|TimeoutError|Exception|Error)/,
  /^(?:Error|ERROR):\s+(?!0\b)/,
  /\bpanic:\s+/i,
  /\bTraceback \(most recent call last\):/i,
  /\b(?:ImagePullBackOff|ErrImagePull|CrashLoopBackOff|Kubernetes cluster unreachable)\b/i,
  /\bYou must be logged in to the server \(Unauthorized\)/i,
  /\b(?:401 Unauthorized|403 Forbidden|token expired|invalid credentials|denied:\s+requested access)\b/i,
  /\b(?:failed to solve:|executor failed running)\b/i,
  /\b(?:segmentation fault|SIGKILL|SIGSEGV|exit code 137)\b/i,
];

function isBenignWarningLine(rawLine: string): boolean {
  const clean = stripLeadingTimestamp(rawLine).trim();
  if (!clean) return false;

  // Never ignore pytest failure explanation lines or explicit fatal error markers
  if (
    /^E\s+/.test(clean) ||
    /^##\[error\]/i.test(clean) ||
    /^::error/i.test(clean) ||
    /^\[ERROR\]/.test(clean) ||
    /Finished:\s*(?:FAILURE|ABORTED)|exit code [1-9]\d*|ERROR:\s*Job failed|ERROR:\s*script returned|TimeoutError|AssertionError/i.test(
      clean
    )
  ) {
    return false;
  }

  return WARNING_PATTERNS.some((rx) => rx.test(clean));
}

function isFailureAnchorLine(rawLine: string): boolean {
  const clean = stripLeadingTimestamp(rawLine).trimStart();
  if (!clean) return false;
  if (isBenignWarningLine(rawLine)) return false;
  return FATAL_ERROR_PATTERNS.some((rx) => rx.test(clean));
}

function isGenericExitSummaryLine(rawLine: string): boolean {
  const clean = stripLeadingTimestamp(rawLine).trimStart();
  return GENERIC_EXIT_SUMMARY_PATTERNS.some((rx) => rx.test(clean));
}

function extractTimestamp(text: string): string | null {
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?Z?)\b/);
  if (isoMatch) return isoMatch[1];

  const slashMatch = text.match(/\b(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?)\b/);
  if (slashMatch) return slashMatch[1];

  const jenkinsDateMatch = text.match(
    /\b(\d{2}-[A-Za-z]{3}-\d{4}\s+\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)\b/
  );
  if (jenkinsDateMatch) return jenkinsDateMatch[1];

  const syslogMatch = text.match(/\b([A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})\b/);
  if (syslogMatch) return syslogMatch[1];

  const timeMatch = text.match(/\b(\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)\b/);
  if (timeMatch) return timeMatch[1];

  return null;
}

function extractExitCode(lines: string[]): number | null {
  const patterns = [
    /Process completed with exit code (\d+)/i,
    /script returned exit code (\d+)/i,
    /ERROR:\s*Job failed:.*exit code (\d+)/i,
    /command terminated with exit code (\d+)/i,
    /exited with (?:code|status) (\d+)/i,
    /\bexit code[:\s]+(\d+)/i,
    /\bexit status (\d+)/i,
    /returned non-zero exit status (\d+)/i,
  ];

  let foundNonZero: number | null = null;
  let foundAny: number | null = null;

  for (const line of lines) {
    for (const rx of patterns) {
      const m = line.match(rx);
      if (m) {
        const code = Number(m[1]);
        if (!Number.isNaN(code)) {
          if (foundAny === null) foundAny = code;
          if (code > 0) foundNonZero = code;
        }
      }
    }
  }

  return foundNonZero ?? foundAny;
}

function extractStackTrace(lines: string[]): string | null {
  const traces: string[] = [];
  const cleanTraceLine = (raw: string): string =>
    stripLeadingTimestamp(raw).replace(/^\[[^\]]+\]\s+(?:[A-Z]+:\s+)?/, '');

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = cleanTraceLine(raw);

    // Python Traceback
    if (/Traceback \(most recent call last\):/i.test(line)) {
      const block = [raw.trimEnd()];
      for (let j = i + 1; j < Math.min(lines.length, i + 18); j++) {
        const nextClean = cleanTraceLine(lines[j]);
        if (
          /^\s*File\s+"/.test(nextClean) ||
          /^\s{2,}\S/.test(nextClean) ||
          /^[A-Za-z_][\w.]*(?:Error|Exception):/.test(nextClean.trimStart())
        ) {
          block.push(lines[j].trimEnd());
        } else {
          break;
        }
      }
      if (block.length > 1) {
        traces.push(block.join('\n'));
        break;
      }
    }

    // JS / TS / Java stack frames ("at ...") or Caused by
    if (
      /^\s*at\s+(?:[\w.$<>[\]/\\]+\s*\(|\/|[A-Za-z]:\\|\S+:\d+)/.test(line) ||
      /^\s*Caused by:\s+/.test(line)
    ) {
      const start = Math.max(0, i - 1);
      const block: string[] = [];
      if (start < i && !/^\s*at\s+/.test(cleanTraceLine(lines[start]))) {
        block.push(lines[start].trimEnd());
      }
      for (let j = i; j < Math.min(lines.length, i + 16); j++) {
        const frame = cleanTraceLine(lines[j]);
        if (
          /^\s*at\s+(?:[\w.$<>[\]/\\]+\s*\(|\/|[A-Za-z]:\\|\S+:\d+)/.test(frame) ||
          /^\s*Caused by:\s+/.test(frame) ||
          /^\s*\.\.\.\s+\d+\s+more/.test(frame)
        ) {
          block.push(lines[j].trimEnd());
          i = j;
        } else {
          break;
        }
      }
      if (block.length >= 2) {
        traces.push(block.join('\n'));
        break;
      }
    }

    // Go panic stack trace
    if (/^\s*panic:\s+/.test(line)) {
      const block = [raw.trimEnd()];
      for (let j = i + 1; j < Math.min(lines.length, i + 14); j++) {
        const nextClean = cleanTraceLine(lines[j]);
        if (/^goroutine\s+\d+|^\s*\S+\.go:\d+|\+\w+/.test(nextClean) || !nextClean.trim()) {
          if (nextClean.trim()) block.push(lines[j].trimEnd());
        } else {
          break;
        }
      }
      if (block.length > 1) {
        traces.push(block.join('\n'));
        break;
      }
    }

    // Vitest / Jest source frame pointers
    if (/^\s*❯\s+\S+:\d+:\d+/.test(line)) {
      const block: string[] = [];
      if (i > 0) block.push(lines[i - 1].trimEnd());
      for (let j = i; j < Math.min(lines.length, i + 8); j++) {
        const nextClean = cleanTraceLine(lines[j]);
        if (/^\s*(?:❯|\d+\||\|)/.test(nextClean)) {
          block.push(lines[j].trimEnd());
        } else {
          break;
        }
      }
      if (block.length >= 2) {
        traces.push(block.join('\n'));
        break;
      }
    }
  }

  if (traces.length === 0) return null;
  return traces[0].slice(0, 2200);
}

function extractFileReferences(lines: string[]): string[] {
  const refs = new Set<string>();
  const filePattern =
    /(?:^|[\s(❯'"])((?:[a-zA-Z0-9_.-]+[/\\])*(?:src|tests?|app|lib|server|charts|packages|services|cmd|internal|\.github|\.gitlab)[/\\][\w./-]+\.(?:ts|tsx|js|jsx|py|go|java|rb|rs|yaml|yml|json|sh|dockerfile))(?::\d+(?::\d+)?)?/gi;
  for (const line of lines) {
    let m: RegExpExecArray | null;
    while ((m = filePattern.exec(line)) !== null) {
      refs.add(m[0].trim().replace(/^['"(❯\s]+/, ''));
    }
    const pyFile = line.match(/File "([^"]+\.py)", line (\d+)/);
    if (pyFile) {
      refs.add(`${pyFile[1]}:${pyFile[2]}`);
    }
  }
  return Array.from(refs).slice(0, 8);
}

function buildErrorSignature(lines: string[], primaryLine: string): string {
  const cleanPrimary = stripLeadingTimestamp(primaryLine).trimStart();
  const cleanLines = lines.map((l) => stripLeadingTimestamp(l).trimStart());

  const patterns: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
    [/npm error code (ERESOLVE|E404|ETIMEDOUT|EACCES)/i, (m) => `npm:${m[1].toUpperCase()}`],
    [/npm ERR! code (ERESOLVE|E404|ETIMEDOUT|EACCES)/i, (m) => `npm:${m[1].toUpperCase()}`],
    [/(AssertionError:[^\n]{1,90})/i, (m) => m[1].trim()],
    [/(Cannot find module '[^']+')/i, (m) => m[1].trim()],
    [/(ModuleNotFoundError:[^\n]{1,90})/i, (m) => m[1].trim()],
    [/(TimeoutError:[^\n]{1,90})/i, (m) => m[1].trim()],
    [/(Error: Kubernetes cluster unreachable[^\n]{0,70})/i, (m) => m[1].trim()],
    [/(You must be logged in to the server \(Unauthorized\))/i, (m) => m[1].trim()],
    [/(error TS\d+:[^\n]{1,80})/i, (m) => m[1].trim()],
    [/((?:TypeError|ReferenceError|SyntaxError):[^\n]{1,80})/i, (m) => m[1].trim()],
    [/(No space left on device|OOMKilled|JavaScript heap out of memory|OutOfMemoryError)/i, (m) => m[1].trim()],
    [/(ECONNREFUSED[^\n]{0,40}|ETIMEDOUT|ENOTFOUND[^\n]{0,40})/i, (m) => m[1].trim()],
    [/(ImagePullBackOff|ErrImagePull|CrashLoopBackOff)/i, (m) => m[1].trim()],
  ];

  // Match primaryLine FIRST so adjacent errors in other lines never override this cluster's primary signature
  for (const target of [cleanPrimary, cleanLines.join('\n')]) {
    for (const [rx, formatter] of patterns) {
      const match = target.match(rx);
      if (match) {
        return formatter(match)
          .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?Z?/g, '<TS>')
          .slice(0, 120);
      }
    }
  }

  return (
    cleanPrimary
      .replace(/\[[^\]]+\]\s*/g, '')
      .replace(/##\[error\]/gi, '')
      .replace(/^::error(?:\s+[^:]*)?::/i, '')
      .trim()
      .slice(0, 120) || 'UNCLASSIFIED_PIPELINE_FAILURE'
  );
}

function normalizeSignatureForDedup(sig: string): string {
  return sig
    .toLowerCase()
    .replace(/\battempt\s+#?\d+\b/g, 'attempt')
    .replace(/\bpid[=:\s]+\d+\b/g, 'pid')
    .replace(/\b\d+ms\b/g, '<ms>')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveContextAtLine(
  lines: string[],
  targetIdx: number,
  platform: CicdPlatform
): { stage: string; step: string; jobName: string; epochTimestamp: string | null } {
  let stage = 'Main Pipeline';
  let step = 'Build Step';
  let jobName = 'default-job';
  let epochTimestamp: string | null = null;

  for (let i = 0; i <= targetIdx; i++) {
    const rawLine = lines[i];
    const line = stripLeadingTimestamp(rawLine).trimStart();

    if (platform === 'github_actions') {
      const jobHdr = line.match(/^(?:Job|Workflow):\s*(.+)$/i);
      if (jobHdr) jobName = jobHdr[1].trim();
      const repo = line.match(/Syncing repository:\s*(\S+)/i);
      if (repo) jobName = repo[1].trim();
      const workDir = line.match(/\/home\/runner\/work\/([^/\s]+)/);
      if (workDir && jobName === 'default-job') jobName = workDir[1].trim();

      const grp = line.match(/^##\[group\](.+)$/);
      if (grp) {
        const name = grp[1].trim();
        if (/^Run\s+/i.test(name)) {
          step = name.replace(/^Run\s+/i, '').trim();
          if (stage === 'Main Pipeline' || stage === step || !/checkout|setup-/i.test(name)) {
            stage = step;
          }
        } else {
          stage = name;
          step = name;
        }
      }
      const pkgRun = line.match(/^>\s+([^\s]+\s+\S+.*)$/);
      if (pkgRun) step = pkgRun[1].trim().slice(0, 90);
      const shellCmd = line.match(/^\$\s+(.+)$/);
      if (shellCmd) step = shellCmd[1].trim().slice(0, 90);
    } else if (platform === 'jenkins') {
      const stageMatch = line.match(/\[Pipeline\]\s*\{\s*\(([^)]+)\)/);
      if (stageMatch) {
        const candidate = stageMatch[1].trim();
        if (!/^Declarative:/i.test(candidate)) {
          stage = candidate;
          step = candidate;
        }
      }
      const wsMatch = line.match(/(?:in|workspace)\s+\/var\/jenkins_home\/workspace\/([^\s/]+)/);
      if (wsMatch) jobName = wsMatch[1].trim();
      const buildingWs = line.match(/Building in workspace\s+\S*\/([^/\s]+)\s*$/);
      if (buildingWs && jobName === 'default-job') jobName = buildingWs[1].trim();
      const jobHdr = line.match(/^(?:Job|Pipeline):\s*(.+)$/i);
      if (jobHdr) jobName = jobHdr[1].trim();

      const cmdMatch = line.match(/^\+\s+(.+)$/);
      if (cmdMatch) step = cmdMatch[1].trim().slice(0, 90);
    } else if (platform === 'gitlab_ci') {
      const sec = line.match(/section_start:(\d+):([^\s\r[]+)/);
      if (sec) {
        const epochSec = Number(sec[1]);
        if (!Number.isNaN(epochSec) && epochSec > 1_000_000_000) {
          epochTimestamp = new Date(epochSec * 1000).toISOString();
        }
        stage = sec[2].trim();
        step = stage;
      }
      const execStage = line.match(/Executing\s+"([^"]+)"\s+stage of the job script/i);
      if (execStage) {
        stage = execStage[1].trim();
        step = stage;
      }
      const jobHdr = line.match(/^(?:Job|CI_JOB_NAME):\s*(\S+)/i);
      if (jobHdr) jobName = jobHdr[1].trim();
      const runner = line.match(/on\s+([a-zA-Z0-9._-]+)/);
      if (runner && /Running with gitlab-runner/i.test(lines[Math.max(0, i - 1)] || '')) {
        jobName = runner[1].trim();
      }
      const cmd = line.match(/^\$\s+(.+)$/);
      if (cmd) step = cmd[1].trim().slice(0, 90);
    } else {
      const genericStage = line.match(/^(?:Stage|Step|Job):\s*(.+)$/i);
      if (genericStage) {
        stage = genericStage[1].trim().slice(0, 60);
      }
      const cmd = line.match(/^(?:\$|>|\+)\s+(.+)$/);
      if (cmd) step = cmd[1].trim().slice(0, 90);
    }
  }

  return { stage, step, jobName, epochTimestamp };
}

function compactBlockLines(sliceLines: string[], maxChars: number): string {
  const full = sliceLines.join('\n');
  if (full.length <= maxChars) return full;

  const head = sliceLines.slice(0, 6);
  const tail = sliceLines.slice(-6);
  const middle = sliceLines.slice(6, Math.max(6, sliceLines.length - 6));

  const importantMiddle = middle.filter((l) => {
    const clean = stripLeadingTimestamp(l);
    return (
      isFailureAnchorLine(l) ||
      /^\s+at\s+|^\s*File\s+"|^\s*❯|Caused by:|Traceback|panic:/i.test(clean)
    );
  });

  const selected = [
    ...head,
    `... [${Math.max(0, middle.length - importantMiddle.length)} verbose context lines compacted] ...`,
    ...importantMiddle.slice(0, 35),
    ...tail,
  ];

  return selected.join('\n').slice(0, maxChars);
}

function detectIncompleteLog(rawNormalized: string, lines: string[], platform: CicdPlatform): boolean {
  if (/\[(?:truncated|incomplete|log cut off)\]/i.test(rawNormalized)) {
    return true;
  }

  const tail = lines.slice(-15).join('\n');
  const hasExplicitCompletion =
    /Process completed with exit code \d+|Finished:\s*(?:FAILURE|SUCCESS|ABORTED|UNSTABLE)|ERROR:\s*Job failed|Job succeeded|Done in \d|Tests?\s+(?:run|Files):|={3,}.*(?:passed|failed).*={3,}/i.test(
      tail
    );
  if (hasExplicitCompletion) return false;

  if (platform === 'github_actions') {
    const starts = (rawNormalized.match(/##\[group\]/g) || []).length;
    const ends = (rawNormalized.match(/##\[endgroup\]/g) || []).length;
    if (starts > ends) return true;
  }
  if (platform === 'gitlab_ci') {
    const starts = (rawNormalized.match(/section_start:\d+:/g) || []).length;
    const ends = (rawNormalized.match(/section_end:\d+:/g) || []).length;
    if (starts > ends) return true;
  }
  if (platform === 'jenkins') {
    const hasStart = /\[Pipeline\] Start of Pipeline/i.test(rawNormalized);
    const hasEnd = /\[Pipeline\] End of Pipeline|Finished:/i.test(rawNormalized);
    if (hasStart && !hasEnd) return true;
  }

  return false;
}

export function parseAndIsolateLog(
  rawLog: string,
  filename: string,
  platformOverride?: string
): ParsedLogResult {
  let normalized = normalizeInputLog(rawLog, filename);
  let wasChunkedOrTruncated = false;

  if (normalized.length > MAX_SAFE_SPLIT_CHARS) {
    wasChunkedOrTruncated = true;
    // Extract head, tail, and error-bearing middle chunks without losing buried errors
    const chunkSize = 2_000_000;
    const preservedChunks: string[] = [normalized.slice(0, chunkSize)];
    for (let offset = chunkSize; offset < normalized.length - chunkSize; offset += chunkSize) {
      const slice = normalized.slice(offset, offset + chunkSize);
      const chunkLines = slice.split(/\r?\n/);
      const matched = chunkLines.filter(
        (l) => isFailureAnchorLine(l) || /##\[group\]|\[Pipeline\]\s*\{|section_start:/i.test(l)
      );
      if (matched.length > 0) preservedChunks.push(matched.join('\n'));
    }
    preservedChunks.push(normalized.slice(-chunkSize));
    normalized = preservedChunks.join('\n');
  }

  const platform = detectCicdPlatform(normalized, platformOverride);
  let lines = normalized.split(/\r?\n/);

  if (lines.length > MAX_SCAN_LINES) {
    wasChunkedOrTruncated = true;
    const keep = new Set<number>();
    for (let i = 0; i < Math.min(1500, lines.length); i++) keep.add(i);
    for (let i = Math.max(0, lines.length - 4000); i < lines.length; i++) keep.add(i);
    for (let i = 1500; i < lines.length - 4000; i++) {
      if (isFailureAnchorLine(lines[i]) || /##\[group\]|\[Pipeline\]\s*\{|section_start:/i.test(lines[i])) {
        for (let k = Math.max(0, i - 15); k <= Math.min(lines.length - 1, i + 20); k++) {
          keep.add(k);
        }
      }
    }
    const sorted = Array.from(keep).sort((a, b) => a - b);
    lines = sorted.map((idx) => lines[idx]);
  }

  let warningsIgnoredCount = 0;
  const anchorIndices: number[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (isBenignWarningLine(lines[i])) {
      warningsIgnoredCount++;
      continue;
    }
    if (isFailureAnchorLine(lines[i])) {
      anchorIndices.push(i);
    }
  }

  // Cluster anchors that belong to the same failure block without crossing explicit stage boundaries.
  const clusters: Array<{ start: number; end: number; anchors: number[] }> = [];
  for (const idx of anchorIndices) {
    const prev = clusters[clusters.length - 1];
    if (prev && idx - prev.end <= 24) {
      const between = lines.slice(prev.end, idx).join('\n');
      const crossedBoundary =
        /##\[endgroup\]|##\[group\]|\[Pipeline\]\s*\{\s*\((?!Declarative:)|section_start:\d+:|section_end:\d+:/i.test(
          between
        );
      const isCloseOrStackContinuation =
        idx - prev.end <= 14 ||
        isGenericExitSummaryLine(lines[idx]) ||
        /^\s+at\s+|^\s*File\s+"|^\s*❯/.test(between);

      if (!crossedBoundary && isCloseOrStackContinuation) {
        prev.end = idx;
        prev.anchors.push(idx);
        continue;
      }
    }
    clusters.push({ start: idx, end: idx, anchors: [idx] });
  }

  // Fold trailing generic exit-summary-only clusters (e.g. "Finished: FAILURE" or "ERROR: Job failed")
  // into the preceding concrete failure cluster instead of creating duplicate diagnoses.
  const filteredClusters: Array<{ start: number; end: number; anchors: number[] }> = [];
  for (const cluster of clusters) {
    const hasConcreteAnchor = cluster.anchors.some((a) => !isGenericExitSummaryLine(lines[a]));
    if (!hasConcreteAnchor && filteredClusters.length > 0) {
      const previous = filteredClusters[filteredClusters.length - 1];
      // Merge only if separated by <= 40 lines (typical pipeline teardown / Post step)
      if (cluster.start - previous.end <= 40) {
        previous.anchors.push(...cluster.anchors);
        previous.end = Math.max(previous.end, cluster.end);
        continue;
      }
    }
    filteredClusters.push(cluster);
  }

  const isIncompleteLog = detectIncompleteLog(normalized, lines, platform);
  const blocks: IsolatedLogBlock[] = [];
  let duplicatesDeduplicatedCount = 0;

  if (filteredClusters.length === 0) {
    const sliceStart = Math.max(0, lines.length - 45);
    const sliceLines = lines.slice(sliceStart);
    const tailText = sliceLines.join('\n').trim();
    const ctx = resolveContextAtLine(lines, Math.max(0, lines.length - 1), platform);
    blocks.push({
      sequenceIndex: 0,
      failedStage: ctx.stage,
      failedStep: ctx.step,
      jobName: ctx.jobName,
      timestamp: extractTimestamp(tailText) || ctx.epochTimestamp,
      exitCode: extractExitCode(sliceLines),
      stackTrace: extractStackTrace(sliceLines),
      occurrenceCount: 1,
      fileReferences: extractFileReferences(sliceLines),
      extractedBlock: tailText.slice(0, MAX_BLOCK_CHARS),
      errorSignature: 'NO_EXPLICIT_FAILURE_MARKER',
      primaryErrorLine: sliceLines[sliceLines.length - 1] || 'No explicit error line detected.',
    });

    return {
      platform,
      normalizedLinesCount: lines.length,
      warningsIgnoredCount,
      hasExplicitFailure: false,
      explicitFailureCount: 0,
      duplicatesDeduplicatedCount: 0,
      isIncompleteLog,
      wasChunkedOrTruncated,
      blocks,
    };
  }

  const candidateBlocks: IsolatedLogBlock[] = [];
  const boundaryRegex =
    /##\[endgroup\]|##\[group\]|\[Pipeline\]\s*\{\s*\((?!Declarative:)|section_start:\d+:|section_end:\d+:/i;

  for (const cluster of filteredClusters) {
    let windowStart = Math.max(0, cluster.start - 10);
    for (let k = cluster.start - 1; k >= windowStart; k--) {
      if (boundaryRegex.test(lines[k])) {
        windowStart = /section_start:|##\[group\]|\[Pipeline\]\s*\{/i.test(lines[k]) ? k : k + 1;
        break;
      }
    }

    let windowEnd = Math.min(lines.length, cluster.end + 15);
    for (let k = cluster.end + 1; k < windowEnd; k++) {
      if (boundaryRegex.test(lines[k])) {
        // Allow trailing job exit code line right after section_end in GitLab CI if it's generic exit summary
        if (/section_end:/i.test(lines[k]) && k + 1 < lines.length && isGenericExitSummaryLine(lines[k + 1])) {
          windowEnd = Math.min(lines.length, k + 2);
        } else {
          windowEnd = k;
        }
        break;
      }
    }

    const sliceLines = lines.slice(windowStart, windowEnd);
    const extractedBlock = compactBlockLines(sliceLines, MAX_BLOCK_CHARS);

    const concreteAnchorIdx =
      cluster.anchors.find((a) => !isGenericExitSummaryLine(lines[a])) ?? cluster.anchors[0];

    const primaryErrorLine = lines[concreteAnchorIdx].trim();
    const ctx = resolveContextAtLine(lines, concreteAnchorIdx, platform);
    const timestamp =
      extractTimestamp(lines[concreteAnchorIdx]) ||
      extractTimestamp(sliceLines.join('\n')) ||
      ctx.epochTimestamp;

    candidateBlocks.push({
      sequenceIndex: candidateBlocks.length,
      failedStage: ctx.stage,
      failedStep: ctx.step,
      jobName: ctx.jobName,
      timestamp,
      exitCode: extractExitCode(sliceLines),
      stackTrace: extractStackTrace(sliceLines),
      occurrenceCount: 1,
      fileReferences: extractFileReferences(sliceLines),
      extractedBlock,
      errorSignature: buildErrorSignature(sliceLines, primaryErrorLine),
      primaryErrorLine,
    });
  }

  // Deduplicate identical repeated failures so retries/loops don't produce duplicate Gemini diagnoses
  const seenKeyToIndex = new Map<string, number>();
  for (const cand of candidateBlocks) {
    const dedupKey = normalizeSignatureForDedup(cand.errorSignature);
    const existingIdx = seenKeyToIndex.get(dedupKey);
    if (existingIdx !== undefined) {
      duplicatesDeduplicatedCount++;
      const target = blocks[existingIdx];
      target.occurrenceCount += 1;
      if (target.exitCode === null && cand.exitCode !== null) {
        target.exitCode = cand.exitCode;
      }
      if (!target.stackTrace && cand.stackTrace) {
        target.stackTrace = cand.stackTrace;
      }
      for (const ref of cand.fileReferences) {
        if (!target.fileReferences.includes(ref) && target.fileReferences.length < 8) {
          target.fileReferences.push(ref);
        }
      }
      continue;
    }

    seenKeyToIndex.set(dedupKey, blocks.length);
    blocks.push({
      ...cand,
      sequenceIndex: blocks.length,
    });
  }

  // Cap at 6 independent failures per log to preserve Gemini latency
  const finalBlocks = blocks.slice(0, 6);

  return {
    platform,
    normalizedLinesCount: lines.length,
    warningsIgnoredCount,
    hasExplicitFailure: true,
    explicitFailureCount: finalBlocks.length,
    duplicatesDeduplicatedCount,
    isIncompleteLog,
    wasChunkedOrTruncated,
    blocks: finalBlocks,
  };
}
