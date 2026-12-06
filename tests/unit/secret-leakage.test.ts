import { describe, expect, it } from 'vitest';

import { DiagnosticsStore } from '../../src/background/diagnostics-store.js';
import { DiagnosticsRingBuffer } from '../../src/shared/diagnostics.js';
import { createLogger } from '../../src/shared/logger.js';
import { FakeClock, FakeStorage } from '../fakes/index.js';

describe('P7-T2 secret & PII leakage audit', () => {
  it('redacts GitHub tokens, Bearer headers, cookies, CSRF tokens, and query secrets in logs & diagnostics', async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const storage = new FakeStorage();
    const ring = new DiagnosticsRingBuffer(100);
    const store = new DiagnosticsStore(storage, ring, 1);
    const logger = createLogger({
      clock,
      sink: (entry) => {
        void store.record(entry);
      },
    });

    const fakeGhp = 'ghp_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
    const fakeGho = 'gho_' + '1234567890abcdefghijklmnopqrstuvwxyz';
    const fakeSession = 'session_secret_value_999';

    logger.error('leak.probe', {
      token: fakeGhp,
      authorization: `Bearer ${fakeGho}`,
      cookie: `_hrank_session=${fakeSession}`,
      csrf: 'csrf-secret-xyz',
      nested: {
        url: `https://api.github.com/user?access_token=${fakeGho}&code=oauth_code_123`,
        solutionCode: 'print("secret solution")',
      },
    });

    await store.flush();

    const exported = JSON.stringify(ring.snapshot());
    expect(exported).not.toContain(fakeGhp);
    expect(exported).not.toContain(fakeGho);
    expect(exported).not.toContain(fakeSession);
    expect(exported).not.toContain('csrf-secret-xyz');
    expect(exported).not.toContain('oauth_code_123');

    const stored = await storage.get(['diagnostics']);
    const serialized = JSON.stringify(stored);
    expect(serialized).not.toContain(fakeGhp);
    expect(serialized).not.toContain(fakeGho);
    expect(serialized).not.toContain(fakeSession);
  });
});
