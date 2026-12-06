import { afterEach, describe, expect, it, vi } from 'vitest';

import { computeSolutionHash } from '../../src/core/hash.js';
import { buildPaths } from '../../src/core/pathing.js';
import { renderReadme } from '../../src/core/readme.js';
import { defaultSettings } from '../../src/shared/domain.js';
import type { MessagingPort } from '../../src/shared/ports.js';
import { initPopup } from '../../src/ui/popup/index.js';
import { FakeStorage } from '../fakes/index.js';
import { FakeDomElement, installFakeDocument } from './dom-shim.js';

describe('P7-T3 performance budgets (QUALITY §7)', () => {
  let cleanupDoc: (() => void) | null = null;

  afterEach(() => {
    if (cleanupDoc) {
      cleanupDoc();
      cleanupDoc = null;
    }
  });

  it('popup interactive render from cached storage completes well under 150 ms', async () => {
    const doc = installFakeDocument();
    cleanupDoc = doc.cleanup;

    const storage = new FakeStorage();
    await storage.set({ history: [] });

    const messaging: MessagingPort = {
      send: vi.fn(async (msg: unknown) => {
        const type = (msg as { type: string }).type;
        if (type === 'PING')
          return { ok: true, data: { pong: true, time: 1, version: '0.1.0' } } as never;
        if (type === 'GET_STATUS')
          return {
            ok: true,
            data: { state: 'idle', activeJobCount: 0, paused: false, version: '0.1.0' },
          } as never;
        if (type === 'GET_AUTH_STATUS')
          return {
            ok: true,
            data: { authenticated: true, verified: true, username: 'octocat' },
          } as never;
        if (type === 'GET_SETTINGS') return { ok: true, data: defaultSettings() } as never;
        return { ok: false, error: { code: 'BAD_REQUEST', message: 'unexpected' } } as never;
      }),
      onMessage: vi.fn(() => () => {}),
    };

    const root = new FakeDomElement('div');
    const t0 = performance.now();
    await initPopup(root as unknown as HTMLElement, messaging, storage);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(150);
  });

  it('sync pipeline pure CPU overhead (pathing + hash + sanitize/README) is under 50 ms', () => {
    const t0 = performance.now();
    const paths = buildPaths({ rawSlug: 'two_sum', langId: 'python3', nameDir: '' });
    expect(paths.ok).toBe(true);

    const hash = computeSolutionHash({
      code: 'def two_sum(nums, target):\n    return [0, 1]\n',
      language: 'python3',
      slug: 'two_sum',
      templateVersion: 1,
    });
    expect(hash).toHaveLength(64);

    const readme = renderReadme({
      title: 'Two Sum',
      difficulty: 'Easy',
      domain: 'Algorithms',
      url: 'https://www.hackerrank.com/challenges/two_sum/problem',
      lastSolvedDate: '2026-12-05',
      solutions: [{ fileName: 'Solution.py', languageLabel: 'Python 3' }],
      statementHtml: '<p>Find two numbers adding to <code>target</code>.</p>',
      includeStatement: 'auto',
      isPrivateRepo: true,
    });
    expect(readme.length).toBeGreaterThan(50);

    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(50);
  });
});
