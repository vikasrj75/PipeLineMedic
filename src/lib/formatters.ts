import type {
  ApprovalStatus,
  CicdPlatform,
  FailureCategory,
  SeverityLevel,
} from '../types/investigation.ts';

export function formatPlatformLabel(platform: CicdPlatform | string): string {
  switch (platform) {
    case 'github_actions':
      return 'GitHub Actions';
    case 'jenkins':
      return 'Jenkins';
    case 'gitlab_ci':
      return 'GitLab CI';
    default:
      return 'Generic / Auto';
  }
}

export function formatCategoryLabel(category: FailureCategory | string | null): string {
  switch (category) {
    case 'CODE_DEFECT':
      return 'Code Defect';
    case 'FLAKY_TEST':
      return 'Flaky Test';
    case 'DEPENDENCY':
      return 'Dependency';
    case 'INFRASTRUCTURE':
      return 'Infrastructure';
    case 'CONFIGURATION':
      return 'Configuration';
    default:
      return 'Unclassified';
  }
}

export function getCategoryTextClass(category: FailureCategory | string | null): string {
  switch (category) {
    case 'CODE_DEFECT':
      return 'text-rose-400';
    case 'FLAKY_TEST':
      return 'text-amber-400';
    case 'DEPENDENCY':
      return 'text-violet-400';
    case 'INFRASTRUCTURE':
      return 'text-sky-400';
    case 'CONFIGURATION':
      return 'text-orange-400';
    default:
      return 'text-slate-400';
  }
}

export function getSeverityTextClass(severity: SeverityLevel | string | null): string {
  switch (severity) {
    case 'CRITICAL':
      return 'text-rose-400 font-semibold';
    case 'HIGH':
      return 'text-orange-400 font-semibold';
    case 'MEDIUM':
      return 'text-amber-400 font-medium';
    case 'LOW':
      return 'text-slate-400 font-medium';
    default:
      return 'text-slate-400';
  }
}

export function formatApprovalLabel(status: ApprovalStatus): string {
  switch (status) {
    case 'approved':
      return 'Approved';
    case 'resolved':
      return 'Resolved';
    case 'rejected':
      return 'Rejected';
    default:
      return 'Pending Review';
  }
}

export function getApprovalTextClass(status: ApprovalStatus): string {
  switch (status) {
    case 'approved':
      return 'text-blue-400';
    case 'resolved':
      return 'text-emerald-400';
    case 'rejected':
      return 'text-rose-400';
    default:
      return 'text-amber-400';
  }
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatPercent(score: number): string {
  return `${Math.round(score * 100)}%`;
}
