import { describe, expect, it } from 'vitest';

import { ErrorCode } from '../../src/shared/errors.js';
import {
  BACKOFF_SCHEDULE_MS,
  MAX_RETRY_ATTEMPTS,
  computeRetryDelayMs,
  isRetryableError,
  shouldRetry,
} from '../../src/core/retry.js';

describe('retry policy', () => {
  it('classifies retryable vs non-retryable errors', () => {
    expect(isRetryableError(ErrorCode.NETWORK)).toBe(true);
    expect(isRetryableError(ErrorCode.RATE_LIMITED)).toBe(true);
    expect(isRetryableError(ErrorCode.REF_CONFLICT)).toBe(true);
    expect(isRetryableError(ErrorCode.INTERNAL_ERROR)).toBe(true);
    expect(isRetryableError(ErrorCode.UNKNOWN)).toBe(true);

    expect(isRetryableError(ErrorCode.NEEDS_AUTH)).toBe(false);
    expect(isRetryableError(ErrorCode.NEEDS_HR_LOGIN)).toBe(false);
    expect(isRetryableError(ErrorCode.SKIPPED_ASSESSMENT)).toBe(false);
    expect(isRetryableError(ErrorCode.COLLISION_UNOWNED_PATH)).toBe(false);
    expect(isRetryableError(ErrorCode.FORBIDDEN)).toBe(false);
    expect(isRetryableError(ErrorCode.VALIDATION_FAILED)).toBe(false);
  });

  it('follows exponential backoff schedule 15s -> 1m -> 5m -> 30m -> 2h with jitter', () => {
    expect(BACKOFF_SCHEDULE_MS).toEqual([15_000, 60_000, 300_000, 1_800_000, 7_200_000]);

    // Midpoint jitter (0.5 => 1.0x multiplier)
    expect(
      computeRetryDelayMs({ attempt: 0, errorCode: ErrorCode.NETWORK, jitterRatio: 0.5 })
    ).toBe(15_000);
    expect(
      computeRetryDelayMs({ attempt: 1, errorCode: ErrorCode.NETWORK, jitterRatio: 0.5 })
    ).toBe(60_000);
    expect(
      computeRetryDelayMs({ attempt: 2, errorCode: ErrorCode.NETWORK, jitterRatio: 0.5 })
    ).toBe(300_000);
    expect(
      computeRetryDelayMs({ attempt: 3, errorCode: ErrorCode.NETWORK, jitterRatio: 0.5 })
    ).toBe(1_800_000);
    expect(
      computeRetryDelayMs({ attempt: 4, errorCode: ErrorCode.NETWORK, jitterRatio: 0.5 })
    ).toBe(7_200_000);
    // Clamps at 2h for higher attempts
    expect(
      computeRetryDelayMs({ attempt: 7, errorCode: ErrorCode.NETWORK, jitterRatio: 0.5 })
    ).toBe(7_200_000);

    // Bounded jitter [0.85x .. 1.15x)
    const min = computeRetryDelayMs({ attempt: 0, errorCode: ErrorCode.NETWORK, jitterRatio: 0 });
    const max = computeRetryDelayMs({
      attempt: 0,
      errorCode: ErrorCode.NETWORK,
      jitterRatio: 0.9999,
    });
    expect(min).toBe(12_750);
    expect(max).toBeLessThanOrEqual(17_250);
    expect(max).toBeGreaterThan(min);
  });

  it('respects Retry-After when RATE_LIMITED exceeds scheduled backoff', () => {
    const delay = computeRetryDelayMs({
      attempt: 0,
      errorCode: ErrorCode.RATE_LIMITED,
      retryAfterSeconds: 120,
      jitterRatio: 0.5,
    });
    expect(delay).toBe(120_000);
  });

  it('enforces max retry attempts', () => {
    expect(MAX_RETRY_ATTEMPTS).toBe(8);
    expect(shouldRetry({ attempts: 0, errorCode: ErrorCode.NETWORK })).toBe(true);
    expect(shouldRetry({ attempts: 7, errorCode: ErrorCode.NETWORK })).toBe(true);
    expect(shouldRetry({ attempts: 8, errorCode: ErrorCode.NETWORK })).toBe(false);
    expect(shouldRetry({ attempts: 0, errorCode: ErrorCode.NEEDS_AUTH })).toBe(false);
  });
});
