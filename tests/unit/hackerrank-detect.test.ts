import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { FakeClock, FakeWebRequest } from '../fakes/index.ts';
import {
  attachSubmissionDetector,
  type DetectedSubmission,
  type FallbackSubmissionHint,
} from '../../src/adapters/hackerrank/detect.ts';
import { createLogger, type LogEntry } from '../../src/shared/logger.ts';

function loadSubmitFixtureBytes(): Uint8Array {
  const fullPath = path.resolve(process.cwd(), 'tests/fixtures/hackerrank/submission-submit.json');
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as {
    response: { body: unknown };
  };
  return new TextEncoder().encode(JSON.stringify(raw.response.body));
}

function splitIntoChunks(bytes: Uint8Array, sizes: number[]): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  let i = 0;
  while (offset < bytes.byteLength) {
    const size = sizes[i % sizes.length] ?? 64;
    chunks.push(bytes.slice(offset, offset + size));
    offset += size;
    i++;
  }
  return chunks;
}

describe('HackerRank Submission Detector (P3-T3: webRequest + filterResponseData pass-through)', () => {
  const SUBMIT_URL =
    'https://www.hackerrank.com/rest/contests/master/challenges/py-hello-world/submissions';

  it('MANDATORY: passes multi-chunk UTF-8 response through byte-for-byte unchanged while detecting submission', async () => {
    const webRequest = new FakeWebRequest();
    const clock = new FakeClock(1_700_000_000_000);
    const detected: DetectedSubmission[] = [];
    const fallbacks: FallbackSubmissionHint[] = [];

    const detector = attachSubmissionDetector({
      webRequestPort: webRequest,
      clock,
      onSubmissionDetected: (s) => {
        detected.push(s);
      },
      onFallbackNeeded: (hint) => {
        fallbacks.push(hint);
      },
    });

    const inputBytes = loadSubmitFixtureBytes();
    const chunks = splitIntoChunks(inputBytes, [17, 64, 128, 31]);

    const filter = await webRequest.simulateRequestWithStream(
      { requestId: 'req-utf8', url: SUBMIT_URL, method: 'POST', timeStamp: 1_700_000_000_123 },
      chunks
    );

    expect(filter).toBeDefined();
    // Byte-identical pass-through verification
    const outputBytes = filter!.getWrittenBytes();
    expect(outputBytes.byteLength).toBe(inputBytes.byteLength);
    expect(Buffer.compare(Buffer.from(outputBytes), Buffer.from(inputBytes))).toBe(0);
    expect(filter!.closed).toBe(true);

    expect(fallbacks).toHaveLength(0);
    expect(detected).toHaveLength(1);
    expect(detected[0]?.submission.id).toBe(486422449);
    expect(detected[0]?.submission.slug).toBe('py-hello-world');
    expect(detected[0]?.submission.contest_slug).toBe('master');
    expect(detected[0]?.submission.status).toBe('Processing');

    detector.dispose();
  });

  it('MANDATORY: passes multi-chunk gzipped response through byte-for-byte unchanged and decompresses via DecompressionStream', async () => {
    const webRequest = new FakeWebRequest();
    const clock = new FakeClock(1_700_000_000_000);
    const detected: DetectedSubmission[] = [];
    const fallbacks: FallbackSubmissionHint[] = [];

    const detector = attachSubmissionDetector({
      webRequestPort: webRequest,
      clock,
      onSubmissionDetected: (s) => {
        detected.push(s);
      },
      onFallbackNeeded: (hint) => {
        fallbacks.push(hint);
      },
    });

    const plainBytes = loadSubmitFixtureBytes();
    const gzippedBytes = new Uint8Array(zlib.gzipSync(plainBytes));
    const chunks = splitIntoChunks(gzippedBytes, [13, 37, 29, 71]);

    const filter = await webRequest.simulateRequestWithStream(
      { requestId: 'req-gzip', url: SUBMIT_URL, method: 'POST', timeStamp: 1_700_000_000_500 },
      chunks
    );

    expect(filter).toBeDefined();
    // Byte-identical pass-through check on compressed wire bytes
    const outputBytes = filter!.getWrittenBytes();
    expect(outputBytes.byteLength).toBe(gzippedBytes.byteLength);
    expect(Buffer.compare(Buffer.from(outputBytes), Buffer.from(gzippedBytes))).toBe(0);
    expect(filter!.closed).toBe(true);

    expect(fallbacks).toHaveLength(0);
    expect(detected).toHaveLength(1);
    expect(detected[0]?.submission.id).toBe(486422449);
    expect(detected[0]?.submission.language).toBe('pypy3');

    detector.dispose();
  });

  it('triggers disconnect() and fallback without breaking page if write() throws or stream errors', async () => {
    const webRequest = new FakeWebRequest();
    const clock = new FakeClock(1_700_000_000_000);
    const fallbacks: FallbackSubmissionHint[] = [];

    const detector = attachSubmissionDetector({
      webRequestPort: webRequest,
      clock,
      onSubmissionDetected: () => {},
      onFallbackNeeded: (hint) => {
        fallbacks.push(hint);
      },
    });

    const inputBytes = loadSubmitFixtureBytes();
    const chunks = splitIntoChunks(inputBytes, [64, 64, 64]);

    // Case 1: error thrown on filter.write
    const filterWriteErr = await webRequest.simulateRequestWithStream(
      { requestId: 'req-werr', url: SUBMIT_URL, method: 'POST', timeStamp: 1_700_000_001_000 },
      chunks,
      { throwOnWriteChunk: 1 }
    );
    expect(filterWriteErr?.disconnected).toBe(true);

    // Case 2: filter.onerror fired mid-stream
    const filterOnErr = await webRequest.simulateRequestWithStream(
      { requestId: 'req-onerror', url: SUBMIT_URL, method: 'POST', timeStamp: 1_700_000_002_000 },
      chunks,
      { emitErrorAfterChunks: 1 }
    );
    expect(filterOnErr?.disconnected).toBe(true);
    expect(fallbacks.some((f) => f.slug === 'py-hello-world' && f.contestSlug === 'master')).toBe(
      true
    );

    detector.dispose();
  });

  it('never breaks the page when response JSON/schema fails or consumer callback throws, and emits fallback hint', async () => {
    const webRequest = new FakeWebRequest();
    const clock = new FakeClock(1_700_000_000_000);
    const logs: LogEntry[] = [];
    const logger = createLogger({ clock, sink: (e) => logs.push(e) });
    const fallbacks: FallbackSubmissionHint[] = [];

    // Callback throws intentionally to simulate downstream listener exception
    const detector = attachSubmissionDetector({
      webRequestPort: webRequest,
      clock,
      logger,
      onSubmissionDetected: () => {
        throw new Error('Downstream handler blew up');
      },
      onFallbackNeeded: (hint) => {
        fallbacks.push(hint);
      },
    });

    // Case 1: valid bytes + throwing listener -> bytes passed untouched, filter disconnected safely, fallback emitted
    const inputBytes = loadSubmitFixtureBytes();
    const f1 = await webRequest.simulateRequestWithStream(
      { requestId: 'req-throw-cb', url: SUBMIT_URL, method: 'POST', timeStamp: 1_700_000_003_000 },
      [inputBytes]
    );
    expect(Buffer.compare(Buffer.from(f1!.getWrittenBytes()), Buffer.from(inputBytes))).toBe(0);
    expect(f1!.disconnected).toBe(true);
    expect(fallbacks.length).toBeGreaterThanOrEqual(1);

    // Case 2: invalid JSON -> bytes passed untouched, fallback emitted cleanly
    const corruptBytes = new TextEncoder().encode('<html>maintenance</html>');
    const f2 = await webRequest.simulateRequestWithStream(
      { requestId: 'req-corrupt', url: SUBMIT_URL, method: 'POST', timeStamp: 1_700_000_004_000 },
      [corruptBytes]
    );
    expect(Buffer.compare(Buffer.from(f2!.getWrittenBytes()), Buffer.from(corruptBytes))).toBe(0);
    expect(fallbacks.length).toBeGreaterThanOrEqual(2);

    // Ensure logs never contain submitted code
    expect(JSON.stringify(logs)).not.toContain('Neutral test solution');

    detector.dispose();
  });

  it('ignores GET requests cleanly without attaching StreamFilter', async () => {
    const webRequest = new FakeWebRequest();
    const clock = new FakeClock(1_700_000_000_000);
    const filterSpy = vi.spyOn(webRequest, 'filterResponseData');

    const detector = attachSubmissionDetector({
      webRequestPort: webRequest,
      clock,
      onSubmissionDetected: () => {},
      onFallbackNeeded: () => {},
    });

    webRequest.triggerBeforeRequest({
      requestId: 'req-get',
      url: 'https://www.hackerrank.com/rest/contests/master/challenges/py-hello-world/submissions/486422449',
      method: 'GET',
      timeStamp: 1_700_000_005_000,
    });

    expect(filterSpy).not.toHaveBeenCalled();
    detector.dispose();
  });

  it('captures ephemeral x-csrf-token in memory only without logging it', () => {
    const webRequest = new FakeWebRequest();
    const clock = new FakeClock(1_700_000_000_000);
    const logs: LogEntry[] = [];
    const logger = createLogger({ clock, sink: (e) => logs.push(e) });
    const csrfVal = 'csrf_secret_' + 'xyz987';

    const detector = attachSubmissionDetector({
      webRequestPort: webRequest,
      clock,
      logger,
      onSubmissionDetected: () => {},
      onFallbackNeeded: () => {},
    });

    expect(detector.getEphemeralCsrfToken()).toBeNull();

    webRequest.triggerBeforeSendHeaders({
      requestId: 'req-hdr',
      url: 'https://www.hackerrank.com/rest/contests/master/challenges/py-hello-world/submissions',
      method: 'POST',
      timeStamp: 1_700_000_006_000,
      requestHeaders: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'X-CSRF-Token', value: csrfVal },
      ],
    });

    expect(detector.getEphemeralCsrfToken()).toBe(csrfVal);
    expect(JSON.stringify(logs)).not.toContain(csrfVal);

    detector.dispose();
    expect(detector.getEphemeralCsrfToken()).toBeNull();
  });
});
