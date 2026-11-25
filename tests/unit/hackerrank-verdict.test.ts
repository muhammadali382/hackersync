import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ErrorCode } from '../../src/shared/errors.ts';
import { createHackerRankClient } from '../../src/adapters/hackerrank/client.ts';
import type { HackerRankSubmissionModel } from '../../src/adapters/hackerrank/schema.ts';
import {
  classifySubmissionVerdict,
  computeVerdictPollDelayMs,
  pollVerdict,
} from '../../src/adapters/hackerrank/verdict.ts';

function loadSubmissionFixture(filename: string): HackerRankSubmissionModel {
  const fullPath = path.resolve(process.cwd(), 'tests/fixtures/hackerrank', filename);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as {
    response: { body: { model: HackerRankSubmissionModel } };
  };
  return raw.response.body.model;
}

describe('HackerRank Verdict Polling with Backoff & Total Cap (P3-T5)', () => {
  const ref = { contestSlug: 'master', slug: 'py-hello-world', submissionId: 486422465 };

  it('classifies Accepted+solved=1 as accepted, Processing as pending, and requires both Accepted AND solved===1', () => {
    const accepted = loadSubmissionFixture('submission-accepted.json');
    expect(classifySubmissionVerdict(accepted)).toBe('accepted');

    const acceptedZeroSolved: HackerRankSubmissionModel = { ...accepted, solved: 0 };
    expect(classifySubmissionVerdict(acceptedZeroSolved)).toBe('rejected');

    const processing = loadSubmissionFixture('submission-submit.json');
    expect(classifySubmissionVerdict(processing)).toBe('pending');
  });

  it('polls Processing -> Processing -> Accepted with exponential backoff, jitter, and minimum floor', async () => {
    const processing = loadSubmissionFixture('submission-submit.json');
    const accepted = loadSubmissionFixture('submission-accepted.json');

    let calls = 0;
    const mockFetch = vi.fn(async () => {
      calls++;
      const model = calls < 3 ? processing : accepted;
      return new Response(JSON.stringify({ model }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    let nowMs = 1_700_000_000_000;
    const clock = { now: () => nowMs };
    const waits: number[] = [];
    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
    });

    // Fixed RNG = 0.5 => zero jitter offset (centered)
    const res = await pollVerdict({
      client,
      ref,
      clock,
      wait: async (ms) => {
        waits.push(ms);
        nowMs += ms;
      },
      randomFloat: () => 0.5,
      baseDelayMs: 1500,
      minDelayMs: 1000,
      maxDelayMs: 10000,
      jitterRatio: 0.2,
      totalCapMs: 60000,
      maxAttempts: 10,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.outcome).toBe('accepted');
      if (res.value.outcome === 'accepted') {
        expect(res.value.submission.id).toBe(486422465);
        expect(res.value.attempts).toBe(3);
      }
    }
    // Attempt 1 delay: 1500 * 2^0 = 1500; Attempt 2 delay: 1500 * 2^1 = 3000
    expect(waits).toEqual([1500, 3000]);
  });

  it('applies bounded jitter while enforcing minDelayMs floor and maxDelayMs ceiling', () => {
    const dMin = computeVerdictPollDelayMs({
      attempt: 1,
      baseDelayMs: 1000,
      minDelayMs: 1000,
      maxDelayMs: 10000,
      jitterRatio: 0.25,
      randomFloat: () => 0, // minimum extreme (-25%) -> clamped to minDelayMs (1000)
      remainingMs: 30000,
    });
    expect(dMin).toBe(1000);

    const dMax = computeVerdictPollDelayMs({
      attempt: 5,
      baseDelayMs: 2000,
      minDelayMs: 1000,
      maxDelayMs: 8000,
      jitterRatio: 0.25,
      randomFloat: () => 1, // capped below ceiling / remaining
      remainingMs: 30000,
    });
    expect(dMax).toBeLessThanOrEqual(8000 * 1.25);
    expect(dMax).toBeGreaterThanOrEqual(1000);

    const dCap = computeVerdictPollDelayMs({
      attempt: 3,
      baseDelayMs: 2000,
      minDelayMs: 1000,
      maxDelayMs: 20000,
      jitterRatio: 0,
      randomFloat: () => 0.5,
      remainingMs: 1200,
    });
    expect(dCap).toBe(1200);
  });

  it.each([
    'submission-wrong-answer.json',
    'submission-partial-score.json',
    'submission-compilation-error.json',
    'submission-timeout.json',
    'submission-runtime-error.json',
  ])('stops polling immediately on terminal rejected fixture %s', async (fixtureFile) => {
    const rejectedModel = loadSubmissionFixture(fixtureFile);
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ model: rejectedModel }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    );

    let nowMs = 1_700_000_000_000;
    const clock = { now: () => nowMs };
    const waits: number[] = [];
    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
    });

    const res = await pollVerdict({
      client,
      ref,
      clock,
      wait: async (ms) => {
        waits.push(ms);
        nowMs += ms;
      },
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.outcome).toBe('rejected');
      if (res.value.outcome === 'rejected') {
        expect(res.value.attempts).toBe(1);
      }
    }
    expect(waits).toEqual([]);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('enforces totalCapMs wall-clock limit and stops cleanly with timed_out', async () => {
    const processing = loadSubmissionFixture('submission-submit.json');
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ model: processing }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    );

    const startMs = 1_700_000_000_000;
    let nowMs = startMs;
    const clock = { now: () => nowMs };
    const waits: number[] = [];
    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
    });

    const res = await pollVerdict({
      client,
      ref,
      clock,
      wait: async (ms) => {
        waits.push(ms);
        nowMs += ms;
      },
      randomFloat: () => 0.5,
      baseDelayMs: 2000,
      minDelayMs: 1000,
      maxDelayMs: 16000,
      jitterRatio: 0,
      totalCapMs: 5000,
      maxAttempts: 20,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.outcome).toBe('timed_out');
    }
    expect(nowMs - startMs).toBeLessThanOrEqual(5000);
    // Delays should sum up to <= 5000: 2000 + 3000 (remaining)
    expect(waits).toEqual([2000, 3000]);
  });

  it('honors Retry-After on 429 and retries transient 5xx before succeeding', async () => {
    const accepted = loadSubmissionFixture('submission-accepted.json');
    let attempt = 0;
    const mockFetch = vi.fn(async () => {
      attempt++;
      if (attempt === 1) {
        return new Response('Rate limited', {
          status: 429,
          headers: { 'retry-after': '4' },
        });
      }
      if (attempt === 2) {
        return new Response('Bad gateway', { status: 502 });
      }
      return new Response(JSON.stringify({ model: accepted }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    let nowMs = 1_700_000_000_000;
    const clock = { now: () => nowMs };
    const waits: number[] = [];
    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
    });

    const res = await pollVerdict({
      client,
      ref,
      clock,
      wait: async (ms) => {
        waits.push(ms);
        nowMs += ms;
      },
      randomFloat: () => 0.5,
      baseDelayMs: 1500,
      minDelayMs: 1000,
      maxDelayMs: 10000,
      jitterRatio: 0,
      totalCapMs: 30000,
      maxAttempts: 10,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.outcome).toBe('accepted');
    }
    // 1st wait honored Retry-After: 4s = 4000ms (> 1500ms); 2nd wait was backoff 3000ms
    expect(waits).toEqual([4000, 3000]);
  });

  it('aborts immediately on NEEDS_HR_LOGIN (401) and ADAPTER_SCHEMA_MISMATCH', async () => {
    const fetch401 = vi.fn(async () => new Response('Unauthorized', { status: 401 }));
    let nowMs = 1_700_000_000_000;
    const clock = { now: () => nowMs };
    const c1 = createHackerRankClient({
      fetch: fetch401 as unknown as typeof globalThis.fetch,
      clock,
    });

    const r1 = await pollVerdict({
      client: c1,
      ref,
      clock,
      wait: async (ms) => {
        nowMs += ms;
      },
    });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error.code).toBe(ErrorCode.NEEDS_HR_LOGIN);
    expect(fetch401).toHaveBeenCalledTimes(1);

    const fetchDrift = vi.fn(
      async () =>
        new Response(JSON.stringify({ model: { wrong: 'shape' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    );
    const c2 = createHackerRankClient({
      fetch: fetchDrift as unknown as typeof globalThis.fetch,
      clock,
    });
    const r2 = await pollVerdict({
      client: c2,
      ref,
      clock,
      wait: async (ms) => {
        nowMs += ms;
      },
    });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error.code).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
    expect(fetchDrift).toHaveBeenCalledTimes(1);
  });

  it('returns accepted/rejected immediately with 0 HTTP calls if initialSubmission is already terminal', async () => {
    const accepted = loadSubmissionFixture('submission-accepted.json');
    const mockFetch = vi.fn();
    const clock = { now: () => 1_700_000_000_000 };
    const client = createHackerRankClient({
      fetch: mockFetch as unknown as typeof globalThis.fetch,
      clock,
    });

    const res = await pollVerdict({
      client,
      ref,
      clock,
      wait: async () => {},
      initialSubmission: accepted,
    });

    expect(res.ok).toBe(true);
    if (res.ok && res.value.outcome === 'accepted') {
      expect(res.value.attempts).toBe(0);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
