/**
 * src/ui/components/error-banner.ts
 *
 * Maps ErrorCode taxonomy (QUALITY §5) to user-friendly banners and actions.
 */

import { ErrorCode } from '../../shared/errors.ts';
import { createBanner, type BannerTone } from './primitives.ts';

export type ErrorActionKind =
  'reconnect_github' | 'open_options' | 'copy_diagnostics' | 'login_hackerrank' | 'retry';

export interface MappedErrorInfo {
  readonly tone: BannerTone;
  readonly title: string;
  readonly message: string;
  readonly actionLabel?: string | undefined;
  readonly actionKind?: ErrorActionKind | undefined;
}

export function mapErrorCodeToUi(code: ErrorCode, detail?: string): MappedErrorInfo {
  switch (code) {
    case ErrorCode.NEEDS_HR_LOGIN:
      return {
        tone: 'warn',
        title: 'HackerRank login required',
        message: 'Sign in to HackerRank in Firefox so HackerSync can read your accepted solutions.',
        actionLabel: 'Log in to HackerRank',
        actionKind: 'login_hackerrank',
      };
    case ErrorCode.NEEDS_AUTH:
      return {
        tone: 'warn',
        title: 'GitHub sign-in required',
        message: 'Your GitHub session is missing or expired. Reconnect to resume syncing.',
        actionLabel: 'Reconnect GitHub',
        actionKind: 'reconnect_github',
      };
    case ErrorCode.REPO_MISSING:
      return {
        tone: 'warn',
        title: 'Repository not configured or inaccessible',
        message: 'Select or create a target GitHub repository with push access.',
        actionLabel: 'Open Settings',
        actionKind: 'open_options',
      };
    case ErrorCode.ADAPTER_SCHEMA_MISMATCH:
      return {
        tone: 'error',
        title: 'Unexpected API response shape',
        message: 'HackerRank or GitHub returned an unexpected format. Copy diagnostics to inspect.',
        actionLabel: 'Copy diagnostics',
        actionKind: 'copy_diagnostics',
      };
    case ErrorCode.RATE_LIMITED:
      return {
        tone: 'warn',
        title: 'Rate limit reached',
        message:
          detail ??
          'Sync is paused temporarily to honor API rate limits and will retry automatically.',
      };
    case ErrorCode.NETWORK:
    case ErrorCode.REF_CONFLICT:
      return {
        tone: 'info',
        title: 'Temporary network or branch conflict',
        message: 'HackerSync queued this submission and will retry automatically.',
        actionLabel: 'Retry now',
        actionKind: 'retry',
      };
    case ErrorCode.SKIPPED_ASSESSMENT:
      return {
        tone: 'info',
        title: 'Assessment submission skipped',
        message: 'Assessment guard is enabled and skipped a non-practice submission.',
        actionLabel: 'Open Settings',
        actionKind: 'open_options',
      };
    case ErrorCode.COLLISION_UNOWNED_PATH:
      return {
        tone: 'error',
        title: 'Unowned repository folder collision',
        message:
          'Target folder exists without the HackerSync marker. Configure a folder prefix in Settings.',
        actionLabel: 'Open Settings',
        actionKind: 'open_options',
      };
    case ErrorCode.COLLISION_SLUG_NORMALIZATION:
    case ErrorCode.PATH_REJECTED:
      return {
        tone: 'error',
        title: 'Unsafe or colliding problem path',
        message: detail ?? 'Problem slug could not be mapped safely to a repository folder.',
        actionLabel: 'Open Settings',
        actionKind: 'open_options',
      };
    case ErrorCode.FORBIDDEN:
      return {
        tone: 'error',
        title: 'Permission denied',
        message: 'GitHub rejected the request. Check repository permissions or reconnect.',
        actionLabel: 'Reconnect GitHub',
        actionKind: 'reconnect_github',
      };
    default:
      return {
        tone: 'error',
        title: `Sync error (${code})`,
        message: detail ?? 'An unexpected error occurred.',
        actionLabel: 'Copy diagnostics',
        actionKind: 'copy_diagnostics',
      };
  }
}

export function createErrorBanner(
  code: ErrorCode,
  onAction?: (kind: ErrorActionKind) => void,
  detail?: string
): HTMLElement {
  const mapped = mapErrorCodeToUi(code, detail);
  const actionKind = mapped.actionKind;
  return createBanner({
    tone: mapped.tone,
    title: mapped.title,
    message: mapped.message,
    actionLabel: mapped.actionLabel,
    onAction:
      actionKind && onAction
        ? () => {
            onAction(actionKind);
          }
        : undefined,
  });
}
