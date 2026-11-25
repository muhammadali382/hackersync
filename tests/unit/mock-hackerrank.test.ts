import { describe, it, expect } from 'vitest';
import * as zlib from 'node:zlib';
import { ErrorCode } from '../../src/shared/errors.ts';
import { FakeWebRequest } from '../fakes/FakeWebRequest.ts';
import { createHackerRankClient } from '../../src/adapters/hackerrank/client.ts';
import {
  attachSubmissionDetector,
  pollFallbackSubmission,
  type DetectedSubmission,
  type FallbackSubmissionHint,
} from '../../src/adapters/hackerrank/detect.ts';
import { pollVerdict } from '../../src/adapters/hackerrank/verdict.ts';
import {
  normalizeChallenge,
  normalizeSubmission,
} from '../../src/adapters/hackerrank/normalize.ts';
import { evaluateAssessmentGuard } from '../../src/adapters/hackerrank/guard.ts';
import { createMockHackerRank } from '../mocks/hackerrank/index.ts';

describe('Mock HackerRank Server & Full Phase 3 Adapter Flow (P3-T8)', () => {
  it('orchestrates full detect (gzipped stream) -> poll verdict -> REST challenge -> guard -> normalize end-to-end', async () => {
    let nowMs = 1_793_502_000_000;
    const clock = { now: () => nowMs };
    const mock = createMockHackerRank({ clock });
    const webRequest = new FakeWebRequest();

    mock.inject.scriptNextVerdict(['Processing', 'Processing', 'Accepted']);

    const detected: DetectedSubmission[] = [];
    const detector = attachSubmissionDetector({
      webRequestPort: webRequest,
      clock,
      onSubmissionDetected: (d) => {
        detected.push(d);
      },
      onFallbackNeeded: () => {},
    });

    // Perform POST submit via mock server and stream gzipped bytes through FakeWebRequest
    const postRes = await mock.fetch(
      'https://www.hackerrank.com/rest/contests/master/challenges/py-if-else/submissions',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: 'print("Weird")',
          language: 'pypy3',
          contest_slug: 'master',
        }),
      }
    );
    expect(postRes.status).toBe(200);
    const submitPlainBytes = new Uint8Array(await postRes.arrayBuffer());
    const gzipped = new Uint8Array(zlib.gzipSync(submitPlainBytes));

    await webRequest.simulateRequestWithStream(
      {
        requestId: 'req-e2e-1',
        url: 'https://www.hackerrank.com/rest/contests/master/challenges/py-if-else/submissions',
        method: 'POST',
        timeStamp: nowMs,
      },
      [gzipped.slice(0, 40), gzipped.slice(40)]
    );

    expect(detected).toHaveLength(1);
    const initialModel = detected[0]!.submission;
    expect(initialModel.status).toBe('Processing');

    // Poll until Accepted
    const client = createHackerRankClient({
      fetch: mock.fetch,
      clock,
    });
    const waits: number[] = [];
    const verdictRes = await pollVerdict({
      client,
      ref: {
        contestSlug: initialModel.contest_slug,
        slug: initialModel.slug,
        submissionId: initialModel.id,
      },
      clock,
      wait: async (ms) => {
        waits.push(ms);
        nowMs += ms;
      },
      jitterRatio: 0,
      baseDelayMs: 1000,
      minDelayMs: 1000,
    });

    expect(verdictRes.ok).toBe(true);
    if (!verdictRes.ok || verdictRes.value.outcome !== 'accepted') {
      throw new Error('Expected accepted verdict');
    }

    const acceptedModel = verdictRes.value.submission;
    expect(waits).toEqual([1000]);

    // Fetch challenge details (REST primary)
    const challengeRes = await client.getChallenge('master', acceptedModel.slug);
    expect(challengeRes.ok).toBe(true);
    if (!challengeRes.ok) throw new Error('Expected challenge');

    // Assessment guard
    const guardRes = evaluateAssessmentGuard({
      submission: acceptedModel,
      challenge: challengeRes.value,
      assessmentGuardEnabled: true,
    });
    expect(guardRes).toEqual({ ok: true, value: 'practice' });

    // Normalize both to domain records
    const normSub = normalizeSubmission(acceptedModel);
    const normChal = normalizeChallenge(challengeRes.value);
    expect(normSub.ok).toBe(true);
    expect(normChal.ok).toBe(true);
    if (normSub.ok && normChal.ok) {
      expect(normSub.value.solved).toBe(true);
      expect(normSub.value.languageExt).toBe('py');
      expect(normSub.value.code).toBe('print("Weird")');
      expect(normChal.value.slug).toBe('py-if-else');
      expect(normChal.value.difficulty).toBe('Easy');
    }

    detector.dispose();
  });

  it('supports fallback submission detection + HTML initial-state challenge fallback (D29) when stream & REST fail', async () => {
    let nowMs = 1_793_502_000_000;
    const clock = { now: () => nowMs };
    const mock = createMockHackerRank({ clock });
    const webRequest = new FakeWebRequest();

    // Mark cpp-hello-world REST route as 404 -> forces HTML initial-state fallback
    mock.inject.setHtmlOnlyChallenge('cpp-hello-world', 'master');

    const fallbacks: FallbackSubmissionHint[] = [];
    const detector = attachSubmissionDetector({
      webRequestPort: webRequest,
      clock,
      onSubmissionDetected: () => {},
      onFallbackNeeded: (h) => {
        fallbacks.push(h);
      },
    });

    // Server records POST submit, while browser stream errors cleanly
    const submitRes = await mock.fetch(
      'https://www.hackerrank.com/rest/contests/master/challenges/cpp-hello-world/submissions',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'int main(){}', language: 'cpp20', contest_slug: 'master' }),
      }
    );
    const createdJson = (await submitRes.json()) as { model: { id: number } };

    await webRequest.simulateRequestWithStream(
      {
        requestId: 'req-fail-stream',
        url: 'https://www.hackerrank.com/rest/contests/master/challenges/cpp-hello-world/submissions',
        method: 'POST',
        timeStamp: nowMs,
      },
      [new TextEncoder().encode('{corrupt')],
      { emitErrorAfterChunks: 1 }
    );

    expect(fallbacks).toHaveLength(1);
    const client = createHackerRankClient({ fetch: mock.fetch, clock });

    const fallbackRes = await pollFallbackSubmission({
      client,
      clock,
      wait: async (ms) => {
        nowMs += ms;
      },
      contestSlug: fallbacks[0]!.contestSlug,
      slug: fallbacks[0]!.slug,
      submittedAtMs: fallbacks[0]!.submittedAtMs,
    });

    expect(fallbackRes.ok).toBe(true);
    if (!fallbackRes.ok || !fallbackRes.value.found) {
      throw new Error('Expected fallback lookup to succeed');
    }
    expect(fallbackRes.value.candidate.submissionId).toBe(createdJson.model.id);

    // Challenge REST 404 -> HTML fallback succeeds seamlessly
    const chalRes = await client.getChallenge('master', 'cpp-hello-world');
    expect(chalRes.ok).toBe(true);
    if (chalRes.ok) {
      expect(chalRes.value.slug).toBe('cpp-hello-world');
      expect(chalRes.value.track?.track_name).toBe('C++');
    }

    detector.dispose();
  });

  it('simulates unauthenticated 401/redirect -> NEEDS_HR_LOGIN, 429 Retry-After, and schema drift', async () => {
    const nowMs = 1_793_502_000_000;
    const clock = { now: () => nowMs };
    const mock = createMockHackerRank({ clock });
    const client = createHackerRankClient({ fetch: mock.fetch, clock });

    // 1. Logged out 401
    mock.inject.setLoggedIn(false, '401');
    const r401 = await client.listGlobalSubmissions();
    expect(r401.ok).toBe(false);
    if (!r401.ok) expect(r401.error.code).toBe(ErrorCode.NEEDS_HR_LOGIN);

    // 2. Logged out redirect
    mock.inject.setLoggedIn(false, 'redirect');
    const rRedir = await client.listGlobalSubmissions();
    expect(rRedir.ok).toBe(false);
    if (!rRedir.ok) expect(rRedir.error.code).toBe(ErrorCode.NEEDS_HR_LOGIN);

    // 3. Re-authenticate + inject 429 rate limit
    mock.inject.setLoggedIn(true);
    mock.inject.setRateLimit(7, 1);
    const r429 = await client.listGlobalSubmissions();
    expect(r429.ok).toBe(false);
    if (!r429.ok) {
      expect(r429.error.code).toBe(ErrorCode.RATE_LIMITED);
      expect(r429.error.retryAfterMs).toBe(7000);
    }

    // 4. Next call succeeds; inject schema drift on REST challenge
    mock.inject.failRoute('/rest/contests/master/challenges/py-hello-world/', 200, {
      status: true,
      broken_schema: true,
    });
    mock.inject.failRoute('/challenges/py-hello-world/problem', 200, '<html>no script</html>');
    const rDrift = await client.getChallenge('master', 'py-hello-world');
    expect(rDrift.ok).toBe(false);
    if (!rDrift.ok) expect(rDrift.error.code).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
  });

  it('paginates global submissions history and enforces assessment guard on seeded non-master items', async () => {
    const clock = { now: () => 1_793_502_000_000 };
    const mock = createMockHackerRank({ clock });
    mock.inject.seedBulkSubmissions(25);

    const client = createHackerRankClient({ fetch: mock.fetch, clock });
    const page1 = await client.listGlobalSubmissions({ offset: 0, limit: 10 });
    const page2 = await client.listGlobalSubmissions({ offset: 10, limit: 10 });
    const page3 = await client.listGlobalSubmissions({ offset: 20, limit: 10 });

    expect(page1.ok && page2.ok && page3.ok).toBe(true);
    if (page1.ok && page2.ok && page3.ok) {
      expect(page1.value.models).toHaveLength(10);
      expect(page2.value.models).toHaveLength(10);
      expect(page3.value.models).toHaveLength(5);
      expect(page1.value.total).toBe(25);
    }

    // Non-master contest submit is rejected by Assessment Guard
    const contestPost = await mock.fetch(
      'https://www.hackerrank.com/rest/contests/acme-interview/challenges/q1/submissions',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: 'print(1)',
          language: 'python3',
          contest_slug: 'acme-interview',
        }),
      }
    );
    const { model } = (await contestPost.json()) as { model: { id: number } };
    const subRes = await client.getSubmission({
      contestSlug: 'acme-interview',
      slug: 'q1',
      submissionId: model.id,
    });
    expect(subRes.ok).toBe(true);
    if (subRes.ok) {
      const guardRes = evaluateAssessmentGuard({
        submission: subRes.value,
        assessmentGuardEnabled: true,
      });
      expect(guardRes.ok).toBe(false);
      if (!guardRes.ok) {
        expect(guardRes.error.code).toBe(ErrorCode.SKIPPED_ASSESSMENT);
      }
    }
  });
});
