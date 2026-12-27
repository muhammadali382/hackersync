import { JobState, type Job, type JobError } from '../shared/domain.js';
import { ErrorCode } from '../shared/errors.js';
import { err, ok, type Result } from '../shared/result.js';

export interface CreateJobInput {
  readonly id: string;
  readonly submissionId: string;
  readonly slug: string;
  readonly contestSlug?: string | undefined;
  readonly nowMs: number;
}

export interface TransitionJobOptions {
  readonly nowMs: number;
  readonly error?: JobError | undefined;
  readonly nextRetryAt?: number | undefined;
  readonly incrementAttempt?: boolean | undefined;
}

const ALLOWED_TRANSITIONS: Readonly<Record<JobState, readonly JobState[]>> = {
  [JobState.DETECTED]: [JobState.ENQUEUED, JobState.FAILED],
  [JobState.ENQUEUED]: [
    JobState.FETCHING_SUBMISSION,
    JobState.RETRYING,
    JobState.FAILED,
    JobState.COMPLETED,
  ],
  [JobState.FETCHING_SUBMISSION]: [
    JobState.FETCHING_STATEMENT,
    JobState.COMPLETED,
    JobState.RETRYING,
    JobState.FAILED,
  ],
  [JobState.FETCHING_STATEMENT]: [
    JobState.COMPLETED,
    JobState.RENDERING,
    JobState.RETRYING,
    JobState.FAILED,
  ],
  [JobState.RENDERING]: [
    JobState.COMMITTING,
    JobState.COMPLETED,
    JobState.RETRYING,
    JobState.FAILED,
  ],
  [JobState.COMMITTING]: [JobState.COMPLETED, JobState.RETRYING, JobState.FAILED],
  [JobState.RETRYING]: [JobState.ENQUEUED, JobState.FETCHING_SUBMISSION, JobState.FAILED],
  [JobState.COMPLETED]: [],
  [JobState.FAILED]: [],
};

/**
 * Create a new job in DETECTED state.
 */
export function createJob(input: CreateJobInput): Job {
  const base: Job = {
    id: input.id,
    submissionId: input.submissionId,
    slug: input.slug,
    state: JobState.DETECTED,
    createdAt: input.nowMs,
    updatedAt: input.nowMs,
    attempts: 0,
  };
  if (input.contestSlug !== undefined) {
    return { ...base, contestSlug: input.contestSlug };
  }
  return base;
}

/**
 * Pure state-machine reducer for sync jobs.
 */
export function transitionJob(
  job: Job,
  nextState: JobState,
  opts: TransitionJobOptions
): Result<Job, ErrorCode> {
  const allowed = ALLOWED_TRANSITIONS[job.state];
  if (!allowed.includes(nextState)) {
    return err(ErrorCode.INVALID_PAYLOAD);
  }

  if (nextState === JobState.RETRYING) {
    if (opts.error === undefined || opts.nextRetryAt === undefined) {
      return err(ErrorCode.INVALID_PAYLOAD);
    }
  }

  if (nextState === JobState.FAILED && opts.error === undefined) {
    return err(ErrorCode.INVALID_PAYLOAD);
  }

  const attempts =
    opts.incrementAttempt === true || nextState === JobState.RETRYING
      ? job.attempts + 1
      : job.attempts;

  const updated: Job = {
    id: job.id,
    ...(job.destination ? { destination: job.destination } : {}),
    submissionId: job.submissionId,
    slug: job.slug,
    ...(job.contestSlug !== undefined ? { contestSlug: job.contestSlug } : {}),
    state: nextState,
    createdAt: job.createdAt,
    updatedAt: opts.nowMs,
    attempts,
  };

  if (nextState === JobState.RETRYING) {
    return ok({
      ...updated,
      error: opts.error,
      nextRetryAt: opts.nextRetryAt,
    });
  }

  if (nextState === JobState.FAILED) {
    return ok({
      ...updated,
      error: opts.error,
    });
  }

  return ok(updated);
}

/**
 * Return true if the job is in a terminal state (COMPLETED or FAILED).
 */
export function isTerminalJobState(state: JobState): boolean {
  return state === JobState.COMPLETED || state === JobState.FAILED;
}

/**
 * Return true if the job is eligible to run at `nowMs`.
 * In-flight states are runnable so startup/crash recovery can resume them.
 */
export function isRunnableJob(job: Job, nowMs: number): boolean {
  if (isTerminalJobState(job.state)) return false;
  if (job.state === JobState.RETRYING) {
    return (job.nextRetryAt ?? 0) <= nowMs;
  }
  return true;
}
