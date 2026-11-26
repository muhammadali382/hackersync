import { describe, expect, it } from 'vitest';

import { JobState } from '../../src/shared/domain.js';
import { ErrorCode } from '../../src/shared/errors.js';
import {
  createJob,
  isRunnableJob,
  isTerminalJobState,
  transitionJob,
} from '../../src/core/jobs.js';

describe('job state machine reducer', () => {
  it('walks through the happy path DETECTED -> ... -> COMPLETED', () => {
    let job = createJob({
      id: 'job-1',
      submissionId: 'sub-1',
      slug: 'two-sum',
      contestSlug: 'master',
      nowMs: 1000,
    });
    expect(job.state).toBe(JobState.DETECTED);

    const steps: JobState[] = [
      JobState.ENQUEUED,
      JobState.FETCHING_SUBMISSION,
      JobState.FETCHING_STATEMENT,
      JobState.RENDERING,
      JobState.COMMITTING,
      JobState.COMPLETED,
    ];

    let t = 1100;
    for (const next of steps) {
      const res = transitionJob(job, next, { nowMs: t });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error('unexpected transition failure');
      job = res.value;
      expect(job.state).toBe(next);
      expect(job.updatedAt).toBe(t);
      t += 100;
    }

    expect(isTerminalJobState(job.state)).toBe(true);
    expect(isRunnableJob(job, t)).toBe(false);
  });

  it('rejects illegal transitions and terminal state mutations', () => {
    const detected = createJob({
      id: 'job-2',
      submissionId: 'sub-2',
      slug: 'two-sum',
      nowMs: 1000,
    });
    // Cannot jump directly from DETECTED to COMMITTING
    const badJump = transitionJob(detected, JobState.COMMITTING, { nowMs: 1100 });
    expect(badJump.ok).toBe(false);

    // Terminal FAILED cannot transition further
    const failed = transitionJob(detected, JobState.FAILED, {
      nowMs: 1200,
      error: { code: ErrorCode.SKIPPED_ASSESSMENT, message: 'contest' },
    });
    expect(failed.ok).toBe(true);
    if (!failed.ok) throw new Error('expected ok');
    expect(isTerminalJobState(failed.value.state)).toBe(true);

    const afterFailed = transitionJob(failed.value, JobState.ENQUEUED, { nowMs: 1300 });
    expect(afterFailed.ok).toBe(false);
  });

  it('requires error + nextRetryAt for RETRYING and clears error on retry resume', () => {
    const job0 = createJob({
      id: 'job-3',
      submissionId: 'sub-3',
      slug: 'two-sum',
      nowMs: 1000,
    });
    const enq = transitionJob(job0, JobState.ENQUEUED, { nowMs: 1010 });
    if (!enq.ok) throw new Error('expected ok');

    const missingMeta = transitionJob(enq.value, JobState.RETRYING, { nowMs: 1020 });
    expect(missingMeta.ok).toBe(false);

    const retrying = transitionJob(enq.value, JobState.RETRYING, {
      nowMs: 1020,
      error: { code: ErrorCode.NETWORK, message: 'timeout' },
      nextRetryAt: 16_020,
      incrementAttempt: true,
    });
    expect(retrying.ok).toBe(true);
    if (!retrying.ok) throw new Error('expected ok');
    expect(retrying.value.attempts).toBe(1);
    expect(isRunnableJob(retrying.value, 5000)).toBe(false);
    expect(isRunnableJob(retrying.value, 16_020)).toBe(true);

    const resumed = transitionJob(retrying.value, JobState.FETCHING_SUBMISSION, { nowMs: 16_020 });
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) throw new Error('expected ok');
    expect(resumed.value.error).toBeUndefined();
    expect(resumed.value.nextRetryAt).toBeUndefined();
    expect(resumed.value.attempts).toBe(1);
  });
});
