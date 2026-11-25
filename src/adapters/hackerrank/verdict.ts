/**
 * src/adapters/hackerrank/verdict.ts
 *
 * HackerRank verdict classification and bounded exponential-backoff polling (P3-T5).
 * Rules per hackerrank-api-notes.md §2 and QUALITY.md §4.4 / §4.5:
 * - Only status === 'Accepted' AND solved === 1 counts as accepted (never infer from status_code).
 * - 'Processing' / 'Queued' / 'Evaluating' are non-terminal pending states.
 * - Any other verdict (Wrong Answer, Compilation error, Terminated due to timeout, Runtime Error)
 *   is terminal 'rejected'.
 * - Polling enforces minimum interval floor (no tight polling), exponential backoff with bounded
 *   jitter, Retry-After support, maxAttempts, and totalCapMs deadline.
 */

import { ErrorCode } from '../../shared/errors.ts';
import type { ClockPort } from '../../shared/ports.ts';
import { ok, type Result } from '../../shared/result.ts';
import type { HackerRankClient, HackerRankClientError, SubmissionRef } from './client.ts';
import type { HackerRankSubmissionModel } from './schema.ts';

export type VerdictClassification = 'accepted' | 'pending' | 'rejected';

const PENDING_STATUSES = new Set(['Processing', 'Queued', 'Evaluating']);

/**
 * Classifies a submission model into accepted / pending / rejected.
 * Strictly requires BOTH status === 'Accepted' AND solved === 1.
 */
export function classifySubmissionVerdict(model: HackerRankSubmissionModel): VerdictClassification {
  if (model.status === 'Accepted' && model.solved === 1) {
    return 'accepted';
  }
  if (PENDING_STATUSES.has(model.status)) {
    return 'pending';
  }
  return 'rejected';
}

export interface ComputeDelayParams {
  attempt: number;
  baseDelayMs: number;
  minDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number;
  randomFloat: () => number;
  retryAfterMs?: number | undefined;
  remainingMs: number;
}

/**
 * Computes the next poll delay (ms) with exponential backoff, jitter, minimum floor,
 * optional Retry-After honoring, and remaining-time cap.
 */
export function computeVerdictPollDelayMs(params: ComputeDelayParams): number {
  if (params.remainingMs <= 0) {
    return 0;
  }

  const exponent = Math.max(0, params.attempt - 1);
  const expDelay = Math.min(params.maxDelayMs, params.baseDelayMs * Math.pow(2, exponent));
  const clampedRand = Math.min(1, Math.max(0, params.randomFloat()));
  const jitterFactor = 1 + (clampedRand * 2 - 1) * params.jitterRatio;
  const jittered = Math.round(expDelay * jitterFactor);

  let delay = Math.max(params.minDelayMs, jittered);
  if (params.retryAfterMs !== undefined) {
    delay = Math.max(delay, params.retryAfterMs);
  }

  return Math.min(delay, params.remainingMs);
}

export type VerdictPollOutcome =
  | {
      outcome: 'accepted';
      submission: HackerRankSubmissionModel;
      attempts: number;
    }
  | {
      outcome: 'rejected';
      submission: HackerRankSubmissionModel;
      attempts: number;
    }
  | {
      outcome: 'timed_out';
      attempts: number;
      lastStatus?: string | undefined;
    };

export interface PollVerdictOptions {
  client: HackerRankClient;
  ref: SubmissionRef;
  clock: ClockPort;
  wait: (ms: number) => Promise<void>;
  /** Must return a float in [0, 1). Defaults to deterministic 0.5 (zero jitter) if omitted. */
  randomFloat?: (() => number) | undefined;
  initialSubmission?: HackerRankSubmissionModel | undefined;
  baseDelayMs?: number | undefined;
  minDelayMs?: number | undefined;
  maxDelayMs?: number | undefined;
  jitterRatio?: number | undefined;
  totalCapMs?: number | undefined;
  maxAttempts?: number | undefined;
}

export async function probeSubmissionVerdict(
  client: HackerRankClient,
  ref: SubmissionRef
): Promise<
  Result<
    { classification: VerdictClassification; submission: HackerRankSubmissionModel },
    HackerRankClientError
  >
> {
  const res = await client.getSubmission(ref);
  if (!res.ok) {
    return res;
  }
  return ok({
    classification: classifySubmissionVerdict(res.value),
    submission: res.value,
  });
}

/**
 * Polls GET submission endpoint with bounded exponential backoff, jitter, Retry-After,
 * and strict totalCapMs / maxAttempts limits until terminal verdict or cap reached.
 */
export async function pollVerdict(
  options: PollVerdictOptions
): Promise<Result<VerdictPollOutcome, HackerRankClientError>> {
  const baseDelayMs = options.baseDelayMs ?? 1500;
  const minDelayMs = options.minDelayMs ?? 1000;
  const maxDelayMs = options.maxDelayMs ?? 15_000;
  const jitterRatio = options.jitterRatio ?? 0.2;
  const totalCapMs = options.totalCapMs ?? 120_000;
  const maxAttempts = options.maxAttempts ?? 15;
  const randomFloat = options.randomFloat ?? (() => 0.5);

  if (options.initialSubmission) {
    const initialClass = classifySubmissionVerdict(options.initialSubmission);
    if (initialClass === 'accepted') {
      return ok({ outcome: 'accepted', submission: options.initialSubmission, attempts: 0 });
    }
    if (initialClass === 'rejected') {
      return ok({ outcome: 'rejected', submission: options.initialSubmission, attempts: 0 });
    }
  }

  const deadlineMs = options.clock.now() + totalCapMs;
  let lastStatus: string | undefined = options.initialSubmission?.status;
  let lastRetryableError: HackerRankClientError | null = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    attempts = attempt;
    const probe = await probeSubmissionVerdict(options.client, options.ref);

    if (probe.ok) {
      lastRetryableError = null;
      lastStatus = probe.value.submission.status;
      if (probe.value.classification === 'accepted') {
        return ok({ outcome: 'accepted', submission: probe.value.submission, attempts });
      }
      if (probe.value.classification === 'rejected') {
        return ok({ outcome: 'rejected', submission: probe.value.submission, attempts });
      }
    } else {
      const code = probe.error.code;
      if (
        code === ErrorCode.NEEDS_HR_LOGIN ||
        code === ErrorCode.ADAPTER_SCHEMA_MISMATCH ||
        code === ErrorCode.FORBIDDEN ||
        code === ErrorCode.UNKNOWN
      ) {
        return probe;
      }
      lastRetryableError = probe.error;
    }

    if (attempt >= maxAttempts) {
      break;
    }

    const remainingMs = deadlineMs - options.clock.now();
    if (remainingMs <= 0) {
      break;
    }

    const delayMs = computeVerdictPollDelayMs({
      attempt,
      baseDelayMs,
      minDelayMs,
      maxDelayMs,
      jitterRatio,
      randomFloat,
      retryAfterMs: !probe.ok ? probe.error.retryAfterMs : undefined,
      remainingMs,
    });

    if (delayMs <= 0) {
      break;
    }
    await options.wait(delayMs);
  }

  if (lastRetryableError) {
    return { ok: false, error: lastRetryableError };
  }

  return ok({
    outcome: 'timed_out',
    attempts,
    ...(lastStatus !== undefined ? { lastStatus } : {}),
  });
}
