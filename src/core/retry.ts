import { ErrorCode } from '../shared/errors.js';

export const BACKOFF_SCHEDULE_MS = [15_000, 60_000, 300_000, 1_800_000, 7_200_000] as const;

export const MAX_RETRY_ATTEMPTS = 8;

const RETRYABLE_ERRORS: ReadonlySet<ErrorCode> = new Set([
  ErrorCode.NETWORK,
  ErrorCode.RATE_LIMITED,
  ErrorCode.REF_CONFLICT,
  ErrorCode.INTERNAL_ERROR,
  ErrorCode.UNKNOWN,
]);

export interface RetryDelayInput {
  readonly attempt: number;
  readonly errorCode: ErrorCode;
  readonly retryAfterSeconds?: number | undefined;
  readonly jitterRatio: number;
}

/**
 * Determine whether an error code is transient/retryable.
 */
export function isRetryableError(code: ErrorCode): boolean {
  return RETRYABLE_ERRORS.has(code);
}

/**
 * Determine whether a failed step should be scheduled for retry.
 */
export function shouldRetry(input: {
  readonly attempts: number;
  readonly errorCode: ErrorCode;
}): boolean {
  return isRetryableError(input.errorCode) && input.attempts < MAX_RETRY_ATTEMPTS;
}

/**
 * Compute retry delay in milliseconds using deterministic exponential backoff + bounded jitter.
 * Never calls Math.random() directly; caller supplies jitterRatio in [0, 1).
 */
export function computeRetryDelayMs(input: RetryDelayInput): number {
  const index = Math.min(Math.max(0, Math.floor(input.attempt)), BACKOFF_SCHEDULE_MS.length - 1);
  const baseDelay = BACKOFF_SCHEDULE_MS[index] ?? BACKOFF_SCHEDULE_MS[0];

  const clampedRatio = Number.isFinite(input.jitterRatio)
    ? Math.min(0.999999, Math.max(0, input.jitterRatio))
    : 0.5;
  // +/- 15% jitter around base delay
  let delayMs = Math.round(baseDelay * (0.85 + clampedRatio * 0.3));

  if (
    input.errorCode === ErrorCode.RATE_LIMITED &&
    input.retryAfterSeconds !== undefined &&
    Number.isFinite(input.retryAfterSeconds) &&
    input.retryAfterSeconds > 0
  ) {
    delayMs = Math.max(delayMs, Math.ceil(input.retryAfterSeconds * 1000));
  }

  return Math.max(0, delayMs);
}
