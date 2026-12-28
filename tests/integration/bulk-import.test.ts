import { createRouter } from '../../src/background/router.ts';
import { FakeAlarms } from '../fakes/FakeAlarms.ts';
import { Selection } from '../../src/ui/import/selection.ts';
import { readSyncSummary } from '../../src/ui/hooks/sync-summary.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGitHubClient } from '../../src/adapters/github/api.js';
import { createGitDataCommitter } from '../../src/adapters/github/committer.js';
import { createHackerRankClient } from '../../src/adapters/hackerrank/client.js';
import {
  BULK_IMPORT_NOTIFICATION_ID,
  createBulkImportExecutor,
} from '../../src/background/bulk-import.js';
import { DiagnosticsRingBuffer } from '../../src/shared/diagnostics.js';
import { defaultSettings, type Settings } from '../../src/shared/domain.js';
import { createLogger } from '../../src/shared/logger.js';
import type { MessagingPort } from '../../src/shared/ports.js';
import { mountBulkImportPanel } from '../../src/ui/import/index.js';
import { FakeBadge, FakeClock, FakeNotifications, FakeStorage } from '../fakes/index.js';
import { createMockGitHub, type MockRepo } from '../mocks/github/index.js';
import { createMockHackerRank } from '../mocks/hackerrank/index.js';
import { FakeDomElement, installFakeDocument } from '../unit/dom-shim.js';

function createBulkHarness() {
  const storage = new FakeStorage();
  const notifications = new FakeNotifications();
  const badge = new FakeBadge();
  const clock = new FakeClock(1_700_000_000_000);
  const diagnostics = new DiagnosticsRingBuffer(500);
  const logger = createLogger({ clock, sink: (e) => diagnostics.push(e) });

  const mockHr = createMockHackerRank();
  const mockGh = createMockGitHub({ clock });
  const token = 'gho_' + 'mock_default_token_secret_for_tests';

  const repo: MockRepo = {
    owner: 'octocat',
    name: 'bulk-repo',
    private: true,
    defaultBranch: 'main',
    canPush: true,
    branches: new Map([['main', 'commit-init-0']]),
    commits: new Map([
      [
        'commit-init-0',
        {
          sha: 'commit-init-0',
          message: 'Initial commit',
          treeSha: 'tree-init-0',
          author: {
            name: 'Octocat',
            email: 'octocat' + '@example.invalid',
            date: '2026-01-01T00:00:00Z',
          },
        },
      ],
    ]),
    trees: new Map([['tree-init-0', new Map([['README.md', '# Init\n']])]]),
    files: new Map([['README.md', '# Init\n']]),
  };
  mockGh.state.repos.set('octocat/bulk-repo', repo);

  const settings: Settings = {
    ...defaultSettings(),
    repo: {
      owner: 'octocat',
      name: 'bulk-repo',
      branch: 'main',
      private: true,
    },
  };

  async function initStorage(): Promise<void> {
    await storage.set({
      auth: { token, username: 'octocat', verified: true },
      settings,
    });
  }

  function seedDistinctAccepted(count: number): void {
    const baseEpoch = Math.floor(clock.now() / 1000);
    for (let i = 0; i < count; i += 1) {
      const id = 5000 + i;
      const slug = `problem-${i}`;
      const name = `Problem ${i}`;
      mockHr.inject.seedChallenge({
        slug,
        name,
        languages: ['python3'],
      });
      mockHr.state.submissions.set(id, {
        verdictSequence: ['Accepted'],
        pollStep: 0,
        createdAtEpochSeconds: baseEpoch + i,
        model: {
          id,
          challenge_id: 8000 + i,
          contest_id: 1,
          contest_slug: 'master',
          slug,
          name,
          status: 'Accepted',
          status_code: 2,
          solved: 1,
          score: '10.0',
          language: 'python3',
          code: `print(${i})\n`,
          created_at: new Date((baseEpoch + i) * 1000).toISOString(),
          created_at_epoch: baseEpoch + i,
          company: null,
          custom: false,
          is_custom: false,
        },
      });
    }
  }

  function buildExecutor() {
    return createBulkImportExecutor({
      storage,
      notifications,
      badge,
      clock,
      logger,
      createHackerRankClient: () => createHackerRankClient({ fetch: mockHr.fetch, clock }),
      createGitHubClients: async () => {
        const client = createGitHubClient({
          fetch: mockGh.fetch,
          clock,
          tokenProvider: () => token,
        });
        return {
          client,
          committer: createGitDataCommitter(client),
        };
      },
    });
  }

  return {
    logger,
    diagnostics,
    storage,
    notifications,
    badge,
    clock,
    mockHr,
    mockGh,
    repo,
    initStorage,
    seedDistinctAccepted,
    buildExecutor,
  };
}

describe('bulk import integration', () => {
  let cleanupDoc: (() => void) | null = null;

  afterEach(() => {
    if (cleanupDoc) {
      cleanupDoc();
      cleanupDoc = null;
    }
  });

  it('groups extensions into a shared README and keeps only the latest accepted version', async () => {
    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(1);
    const original = h.mockHr.state.submissions.get(5000)!;
    for (const [id, language, code] of [
      [5100, 'python3', 'print(1)'],
      [5200, 'cpp20', 'int main() {}'],
    ] as const) {
      const timestamp = original.createdAtEpochSeconds + id;
      h.mockHr.state.submissions.set(id, {
        ...original,
        createdAtEpochSeconds: timestamp,
        model: {
          ...original.model,
          id,
          language,
          code,
          created_at: new Date(timestamp * 1000).toISOString(),
          created_at_epoch: timestamp,
        },
      });
    }
    const exec = h.buildExecutor();
    const plan = await exec.scan();
    expect(plan).toMatchObject({ scanned: 3, solved: 1, total: 2 });
    const result = await exec.run({ mode: 'sequential', ids: [5100, 5200] });
    expect(result.done).toBe(2);
    expect(h.repo.commits.size).toBe(2);
    expect(h.repo.files.get('problem-0/Solution.py')).toBe('print(1)');
    const readme = h.repo.files.get('problem-0/README.md');
    expect(readme).toContain('Solution.py');
    expect(readme).toContain('Solution.cpp');
    expect((await exec.scan()).total).toBe(0);
  });

  it('reopens missing files and excludes confirmed synced rows from selection', async () => {
    cleanupDoc = installFakeDocument().cleanup;
    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(2);
    const exec = h.buildExecutor();
    await exec.scan();
    expect((await exec.run()).done).toBe(2);
    const path = 'problem-0/Solution.py';
    const head = h.repo.commits.get(h.repo.branches.get('main')!)!;
    h.repo.files.delete(path);
    h.repo.trees.set('tree-after-removal', new Map(h.repo.files));
    h.repo.commits.set('removal', { ...head, sha: 'removal', treeSha: 'tree-after-removal' });
    h.repo.branches.set('main', 'removal');
    const plan = await exec.scan();
    expect(plan).toMatchObject({ state: 'ready', total: 1, skipped: 1 });
    const selection = new Selection();
    const view = () =>
      selection.render(plan.items, plan.syncedItems!, () => {}) as unknown as FakeDomElement;
    expect(view().findById('import-row-5001')).toBeNull();
    const box = view().findById('import-row-5000')!;
    expect(box.disabled).toBe(false);
    box.checked = true;
    box.dispatchEvent('change');
    expect([...selection.ids]).toEqual([5000]);
    expect(view().findById('import-row-5000')?.checked).toBe(true);
    const restored = await exec.run({ ids: [...selection.ids], mode: 'single' });
    expect(restored.done).toBe(1);
    expect(h.repo.files.get(path)).toBe('print(0)\n');
    expect((await exec.scan()).total).toBe(0);
  });

  it('does not treat incomplete GitHub results as missing files', async () => {
    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(1);
    const exec = h.buildExecutor();
    await exec.scan();
    await exec.run();
    const fetch = h.mockGh.fetch;
    h.mockGh.fetch = async (url, init) =>
      String(url).includes('/git/trees/')
        ? Response.json({ truncated: true, tree: [] })
        : fetch(url, init);
    expect(await exec.scan()).toMatchObject({ state: 'error', total: 0 });
  });

  it('selects every matching page and continues after an alarm and a background restart', async () => {
    cleanupDoc = installFakeDocument().cleanup;
    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(28);
    const exec = h.buildExecutor();
    const plan = await exec.scan();
    const selection = new Selection();
    const view = () => selection.render(plan.items, [], () => {}) as unknown as FakeDomElement;
    const checkbox = view().findById('import-page-check')!;
    checkbox.checked = true;
    checkbox.dispatchEvent('change');
    expect(selection.ids.size).toBe(25);
    view().findById('import-select-all')!.click();
    expect(selection.ids.size).toBe(28);
    const alarms = new FakeAlarms();
    const router = createRouter({ ...h, alarms, bulkImport: exec, version: 'test' });
    await router({
      v: 1,
      id: 'import',
      type: 'IMPORT_START',
      payload: {
        ids: [...selection.ids],
        mode: 'bulk',
        scanId: plan.scanId,
        message: 'Import practice solutions',
      },
    });
    expect((await exec.getState()).cursor).toBe(10);
    alarms.fire('hackersync:import-next');
    await vi.waitFor(async () => expect((await exec.getState()).cursor).toBe(20));
    const restarted = new FakeAlarms();
    createRouter({ ...h, alarms: restarted, bulkImport: h.buildExecutor(), version: 'test' });
    await vi.waitFor(async () =>
      expect(await restarted.get('hackersync:import-next')).toBeDefined()
    );
    restarted.fire('hackersync:import-next');
    await vi.waitFor(async () => expect((await exec.getState()).done).toBe(28));
    expect([...h.repo.commits.values()].slice(1).map((c) => c.message)).toEqual(
      Array(3).fill('Import practice solutions')
    );
  });

  it('respects Retry-After and retains the selected queue without duplicating commits', async () => {
    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(3);
    const orig = h.mockHr.fetch;
    let limited = true;
    h.mockHr.fetch = async (url, init) => {
      if (limited && String(url).endsWith('/submissions/5001')) {
        limited = false;
        return new Response('{}', { status: 429, headers: { 'retry-after': '120' } });
      }
      return orig(url, init);
    };
    const exec = h.buildExecutor();
    await exec.scan();
    const state = await exec.run({ mode: 'sequential', ids: [5001, 5002], automatic: true });
    expect(state.retryAt).toBe(h.clock.now() + 120000);
    expect((await exec.run()).done).toBe(0);
    h.clock.advance(120000);
    expect((await exec.run()).done).toBe(2);
    expect(h.repo.commits.size).toBe(3);
  });

  it.each(['single', 'bulk', 'sequential'] as const)(
    'imports every selected problem in %s mode across batches',
    async (mode) => {
      const h = createBulkHarness();
      await h.initStorage();
      h.seedDistinctAccepted(32);
      const executor = h.buildExecutor();
      const plan = await executor.scan();
      expect(plan.scanned).toBe(32);
      const result = await executor.run({
        mode,
        ids: plan.items.slice(1).map((i) => i.submissionId),
      });
      expect(result.done).toBe(31);
      expect(h.repo.files.has('problem-0/Solution.py')).toBe(false);
      expect(h.repo.commits.size).toBe(mode === 'bulk' ? 5 : 32);
      const first = [...h.repo.commits.values()][1]!;
      expect(first.message).toContain(mode === 'bulk' ? 'Import: 10' : 'Add: Problem 1');
      expect((await readSyncSummary(h.storage)).total).toBe(0);
      expect((await h.storage.get('importHistory')).importHistory).toHaveLength(1);
    }
  );

  it('1. 250 mock solutions -> 25 batched commits (<=10/commit), throttled, accurate progress, single notification', async () => {
    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(250);

    const exec = h.buildExecutor();
    const scanned = await exec.scan();
    expect(scanned.state).toBe('ready');
    expect(scanned.total).toBe(250);

    const waitCalls: number[] = [];
    const result = await exec.run({
      batchSize: 25,
      throttleMs: 10,
      wait: async (ms) => {
        waitCalls.push(ms);
      },
    });

    expect(result.state).toBe('completed');
    expect(result.done).toBe(250);
    expect(result.cursor).toBe(250);
    expect(result.failed).toHaveLength(0);

    // 1 initial commit + 25 bulk commits
    expect(h.repo.commits.size).toBe(26);
    expect(waitCalls).toHaveLength(24);
    expect(h.repo.files.get('problem-0/Solution.py')).toBe('print(0)\n');
    expect(h.repo.files.get('problem-249/Solution.py')).toBe('print(249)\n');
    expect(h.notifications.getShown().map((n) => n.id)).toEqual([BULK_IMPORT_NOTIFICATION_ID]);
  });

  it('2. Kill mid-import -> resumes from cursor without duplicates', async () => {
    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(100);

    const exec1 = h.buildExecutor();
    await exec1.scan();
    const partial = await exec1.run({ batchSize: 25, maxBatches: 2 });

    expect(partial.state).toBe('running');
    expect(partial.cursor).toBe(20);
    expect(partial.done).toBe(20);
    expect(h.repo.commits.size).toBe(3); // 1 init + 2 batches

    // Fresh executor simulating background restart
    const exec2 = h.buildExecutor();
    const resumed = await exec2.run({ batchSize: 25 });

    expect(resumed.state).toBe('completed');
    expect(resumed.cursor).toBe(100);
    expect(resumed.done).toBe(100);
    expect(h.repo.commits.size).toBe(11); // 1 init + 10 total batches (zero duplicates)
  });

  it('keeps the saved cursor when the user pauses between batches and resumes the remaining work', async () => {
    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(3);
    const executor = h.buildExecutor();
    await executor.scan();

    const paused = await executor.run({
      batchSize: 1,
      throttleMs: 1,
      wait: async () => {
        await executor.pause();
      },
    });
    expect(paused).toMatchObject({ state: 'paused', cursor: 1, done: 1 });
    expect(h.repo.commits.size).toBe(2);

    const resumed = await executor.run({ batchSize: 1 });
    expect(resumed).toMatchObject({ state: 'completed', cursor: 3, done: 3 });
    expect(h.repo.commits.size).toBe(4);
  });

  it('3. Partial failure -> failed items listed and individually retryable', async () => {
    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(5);

    // Fail submission 5002 on GET /submissions/5002 once
    let failOnce5002 = true;
    const origFetch = h.mockHr.fetch;
    h.mockHr.fetch = async (input, init) => {
      if (failOnce5002 && String(input).endsWith('/submissions/5002')) {
        failOnce5002 = false;
        return new Response(JSON.stringify({ message: 'boom' }), { status: 500 });
      }
      return origFetch(input, init);
    };

    const exec = h.buildExecutor();
    await exec.scan();
    const afterRun = await exec.run({ batchSize: 25 });

    expect(afterRun.state).toBe('completed');
    expect(afterRun.done).toBe(4);
    expect(afterRun.failed).toHaveLength(1);
    expect(afterRun.failed[0]?.submissionId).toBe(5002);
    expect(h.repo.files.has('problem-2/Solution.py')).toBe(false);

    // Retry failed item individually (mock failure was one-shot, now succeeds)
    const afterRetry = await exec.retryFailedItem(5002);
    expect(afterRetry.failed).toHaveLength(0);
    expect(afterRetry.done).toBe(5);
    expect(h.repo.files.get('problem-2/Solution.py')).toBe('print(2)\n');
  });

  it('4. Import UI renders scan summary, confirmation dialog, and individual retry button', async () => {
    const doc = installFakeDocument();
    cleanupDoc = doc.cleanup;

    const h = createBulkHarness();
    await h.initStorage();
    h.seedDistinctAccepted(2);
    let failOnce5001 = true;
    const origFetch = h.mockHr.fetch;
    h.mockHr.fetch = async (input, init) => {
      if (failOnce5001 && String(input).endsWith('/submissions/5001')) {
        failOnce5001 = false;
        return new Response(JSON.stringify({ message: 'err' }), { status: 500 });
      }
      return origFetch(input, init);
    };

    const exec = h.buildExecutor();
    const messaging: MessagingPort = {
      send: vi.fn(async (msg: unknown) => {
        const m = msg as { type: string; payload: Record<string, unknown> };
        if (m.type === 'GET_IMPORT_STATUS')
          return { ok: true, data: await exec.getState() } as never;
        if (m.type === 'IMPORT_SCAN') return { ok: true, data: await exec.scan() } as never;
        if (m.type === 'IMPORT_START') return { ok: true, data: await exec.run() } as never;
        if (m.type === 'IMPORT_RETRY_FAILED') {
          return {
            ok: true,
            data: await exec.retryFailedItem(Number(m.payload['submissionId'])),
          } as never;
        }
        return { ok: false, error: { code: 'BAD_REQUEST', message: 'unknown' } } as never;
      }),
      onMessage: vi.fn(() => () => {}),
    };

    const root = new FakeDomElement('div');
    const dispose = mountBulkImportPanel(root as unknown as HTMLElement, messaging, h.storage, {
      owner: 'octocat',
      name: 'bulk-repo',
      branch: 'main',
      private: true,
    });
    await vi.waitFor(() => expect(root.findById('import-scan-btn')?.disabled).toBe(false));

    root.findById('import-scan-btn')?.click();
    await vi.waitFor(() =>
      expect(root.findById('import-summary')?.textContent).toBe('Ready to import')
    );

    // Start opens confirmation dialog
    const check = root.findById('import-page-check')!;
    check.checked = true;
    check.dispatchEvent('change');
    root.findById('import-start-btn')?.click();
    expect(root.findById('import-confirm-dialog')).not.toBeNull();
    root.findById('import-confirm-dialog-confirm')?.click();
    await vi.waitFor(() => expect(root.findById('import-retry-5001')).not.toBeNull());
    root.findById('import-retry-5001')?.click();
    await vi.waitFor(() => expect(root.findById('import-retry-5001')).toBeNull());
    expect(root.findById('import-summary')?.textContent).toBe('Import complete');
    dispose();
  });
});
it('honours the saved import directory', async () => {
  const h = createBulkHarness();
  await h.initStorage();
  h.seedDistinctAccepted(1);
  await h.storage.set({
    settings: { ...((await h.storage.get('settings')).settings as Settings), nameDir: 'practice' },
  });
  const executor = h.buildExecutor();
  const scan = await executor.scan();
  await executor.run({ scanId: scan.scanId!, ids: [5000], mode: 'single' });
  expect([...h.repo.files.keys()]).toContain('practice/problem-0/Solution.py');
});
it('rejects company challenges during import', async () => {
  const h = createBulkHarness();
  await h.initStorage();
  h.seedDistinctAccepted(1);
  Object.assign(h.mockHr.state.challenges.get('master/problem-0')!.detail, { company_id: 42 });
  const executor = h.buildExecutor();
  const scan = await executor.scan();
  await executor.run({ scanId: scan.scanId!, ids: [5000], mode: 'single' });
  expect(h.repo.commits.size).toBe(1);
});
