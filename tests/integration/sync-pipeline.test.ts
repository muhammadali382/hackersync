import { describe, expect, it } from 'vitest';

import { createGitHubClient } from '../../src/adapters/github/api.js';
import { createGitDataCommitter } from '../../src/adapters/github/committer.js';
import { createHackerRankClient } from '../../src/adapters/hackerrank/client.js';
import { readHistory } from '../../src/background/history.js';
import {
  JOBS_STORAGE_KEY,
  RETRY_ALARM_NAME,
  createSyncOrchestrator,
} from '../../src/background/orchestrator.js';
import { createSyncScheduler } from '../../src/background/scheduler.js';
import { OWNERSHIP_MARKER } from '../../src/core/pathing.js';
import { DiagnosticsRingBuffer } from '../../src/shared/diagnostics.js';
import { JobState, defaultSettings, type Settings } from '../../src/shared/domain.js';
import { createLogger } from '../../src/shared/logger.js';
import {
  FakeAlarms,
  FakeBadge,
  FakeClock,
  FakeNotifications,
  FakeRandom,
  FakeStorage,
} from '../fakes/index.js';
import { createMockGitHub, type MockRepo } from '../mocks/github/index.js';
import { createMockHackerRank } from '../mocks/hackerrank/index.js';
import { ErrorCode } from '../../src/shared/errors.js';

function createTestHarness(initialSettings?: Partial<Settings>) {
  const storage = new FakeStorage();
  const alarms = new FakeAlarms();
  const notifications = new FakeNotifications();
  const badge = new FakeBadge();
  const clock = new FakeClock(1_700_000_000_000);
  const random = new FakeRandom();
  const diagnostics = new DiagnosticsRingBuffer(200);
  const logger = createLogger({
    clock,
    sink: (entry) => diagnostics.push(entry),
  });

  const mockHr = createMockHackerRank();
  const mockGh = createMockGitHub({ clock });

  const token = 'gho_' + 'mock_default_token_secret_for_tests';
  const repo: MockRepo = {
    owner: 'octocat',
    name: 'hackerrank-solutions',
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
  mockGh.state.repos.set('octocat/hackerrank-solutions', repo);

  const settings: Settings = {
    ...defaultSettings(),
    repo: {
      owner: 'octocat',
      name: 'hackerrank-solutions',
      branch: 'main',
      private: true,
    },
    ...initialSettings,
  };

  function buildOrchestrator() {
    const orchestrator = createSyncOrchestrator({
      storage,
      alarms,
      notifications,
      badge,
      clock,
      random,
      logger,
      createHackerRankClient: () =>
        createHackerRankClient({
          fetch: mockHr.fetch,
          clock,
        }),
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
    const scheduler = createSyncScheduler({
      alarms,
      orchestrator,
      logger,
    });
    return { orchestrator, scheduler };
  }

  async function initStorage(): Promise<void> {
    await storage.set({
      auth: { token, username: 'octocat', verified: true },
      settings,
    });
  }

  function seedSubmission(params: {
    id: number;
    slug: string;
    name: string;
    language: string;
    code: string;
    status?: 'Accepted' | 'Wrong Answer';
  }): void {
    const status = params.status ?? 'Accepted';
    const solved = status === 'Accepted' ? 1 : 0;
    const epochSec = Math.floor(clock.now() / 1000);
    mockHr.inject.seedChallenge({
      slug: params.slug,
      name: params.name,
      languages: ['python3', 'cpp14'],
    });
    mockHr.state.submissions.set(params.id, {
      verdictSequence: [status],
      pollStep: 0,
      createdAtEpochSeconds: epochSec,
      model: {
        id: params.id,
        challenge_id: 100 + params.id,
        contest_id: 1,
        contest_slug: 'master',
        slug: params.slug,
        name: params.name,
        status,
        status_code: solved === 1 ? 2 : 4,
        solved,
        score: solved === 1 ? '10.0' : '0.0',
        language: params.language,
        code: params.code,
        created_at: new Date(clock.now()).toISOString(),
        created_at_epoch: epochSec,
        company: null,
        custom: false,
        is_custom: false,
      },
    });
  }

  return {
    storage,
    alarms,
    notifications,
    badge,
    clock,
    mockHr,
    mockGh,
    repo,
    buildOrchestrator,
    initStorage,
    seedSubmission,
  };
}

describe('sync pipeline integration', () => {
  it('1. Accepted submission -> files in repo, 1 commit, history entry, single notification', async () => {
    const h = createTestHarness();
    await h.initStorage();
    h.seedSubmission({
      id: 101,
      slug: 'two-sum',
      name: 'Two Sum',
      language: 'python3',
      code: 'print("two sum")\n',
    });

    const { scheduler } = h.buildOrchestrator();
    await scheduler.enqueueAndRun({ submissionId: '101', slug: 'two-sum', contestSlug: 'master' });

    expect(h.repo.commits.size).toBe(2);
    expect(h.repo.files.get('two-sum/Solution.py')).toBe('print("two sum")\n');
    const readme = h.repo.files.get('two-sum/README.md') ?? '';
    expect(readme.startsWith(`${OWNERSHIP_MARKER}\n`)).toBe(true);
    expect(readme).toContain('# Two Sum');
    expect(readme).toContain('## Problem');

    const history = await readHistory(h.storage);
    expect(history).toHaveLength(1);
    expect(history[0]?.status).toBe('synced');
    expect(history[0]?.acceptedAt).toEqual(expect.any(Number));
    expect(history[0]?.acceptedAt).toBeLessThanOrEqual(history[0]!.at);
    expect(h.notifications.getShown()).toHaveLength(1);
    expect(h.badge.getText()).toBe('✓');
  });

  it('uses the problem title and keeps the same folder when that title changes', async () => {
    const h = createTestHarness({ nameDir: 'legacy' });
    await h.initStorage();
    h.seedSubmission({
      id: 109,
      slug: 'canonical-problem',
      name: 'Árray and Numbers!',
      language: 'python3',
      code: 'print(1)\n',
    });
    const { scheduler } = h.buildOrchestrator();
    await scheduler.enqueueAndRun({
      submissionId: '109',
      slug: 'canonical-problem',
      contestSlug: 'master',
    });
    expect(h.repo.files.get('array-and-numbers/Solution.py')).toBe('print(1)\n');

    h.seedSubmission({
      id: 110,
      slug: 'canonical-problem',
      name: 'Updated Problem Title',
      language: 'cpp20',
      code: 'int main() {}\n',
    });
    await scheduler.enqueueAndRun({
      submissionId: '110',
      slug: 'canonical-problem',
      contestSlug: 'master',
    });
    expect(h.repo.files.get('array-and-numbers/Solution.cpp')).toBe('int main() {}\n');
    expect(h.repo.files.has('updated-problem-title/Solution.cpp')).toBe(false);
    expect(h.repo.files.get('array-and-numbers/README.md')).toContain('Solution.py');
  });

  it('refuses to overwrite the folder of a different challenge with the same title', async () => {
    const h = createTestHarness();
    await h.initStorage();
    const { scheduler } = h.buildOrchestrator();
    for (const [id, slug] of [
      [111, 'first-challenge'],
      [112, 'second-challenge'],
    ] as const) {
      h.seedSubmission({
        id,
        slug,
        name: 'Shared Title',
        language: 'python3',
        code: `print(${id})\n`,
      });
      await scheduler.enqueueAndRun({ submissionId: String(id), slug, contestSlug: 'master' });
      // Force the second submission to rely on the source link stored in the remote README.
      await h.storage.remove('synced');
    }
    expect(h.repo.files.get('shared-title/Solution.py')).toBe('print(111)\n');
    expect(
      (await readHistory(h.storage)).some(
        (entry) => entry.errorCode === ErrorCode.COLLISION_UNOWNED_PATH
      )
    ).toBe(true);
  });

  it('2. Same solution twice -> zero second commits', async () => {
    const h = createTestHarness();
    await h.initStorage();
    h.seedSubmission({
      id: 201,
      slug: 'solve-me-first',
      name: 'Solve Me First',
      language: 'python3',
      code: 'print(1 + 2)\n',
    });
    h.seedSubmission({
      id: 202,
      slug: 'solve-me-first',
      name: 'Solve Me First',
      language: 'python3',
      code: 'print(1 + 2)\n',
    });

    const { scheduler } = h.buildOrchestrator();
    await scheduler.enqueueAndRun({ submissionId: '201', slug: 'solve-me-first' });
    const commitCountAfterFirst = h.repo.commits.size;
    await scheduler.enqueueAndRun({ submissionId: '202', slug: 'solve-me-first' });

    expect(h.repo.commits.size).toBe(commitCountAfterFirst);
  });

  it('3. Tree-level / remote reconciliation deduplication when local index is cleared -> zero new commits', async () => {
    const h = createTestHarness();
    await h.initStorage();
    h.seedSubmission({
      id: 301,
      slug: 'array-sum',
      name: 'Array Sum',
      language: 'python3',
      code: 'print(sum([1, 2, 3]))\n',
    });

    const { scheduler } = h.buildOrchestrator();
    await scheduler.enqueueAndRun({ submissionId: '301', slug: 'array-sum' });
    const commitsAfterFirst = h.repo.commits.size;

    // Clear local synced index & jobs, submit identical code again
    await h.storage.remove(['synced', JOBS_STORAGE_KEY]);
    h.seedSubmission({
      id: 302,
      slug: 'array-sum',
      name: 'Array Sum',
      language: 'python3',
      code: 'print(sum([1, 2, 3]))\n',
    });

    await scheduler.enqueueAndRun({ submissionId: '302', slug: 'array-sum' });
    expect(h.repo.commits.size).toBe(commitsAfterFirst);
  });

  it('4. Same problem, new code -> one new commit in same folder', async () => {
    const h = createTestHarness({ commitTemplate: '{action} {slug} [{language}]' });
    await h.initStorage();
    h.seedSubmission({
      id: 401,
      slug: 'two-sum',
      name: 'Two Sum',
      language: 'python3',
      code: 'print("v1")\n',
    });

    const { scheduler } = h.buildOrchestrator();
    await scheduler.enqueueAndRun({ submissionId: '401', slug: 'two-sum' });
    expect(h.repo.commits.get(h.repo.branches.get('main')!)?.message).toBe(
      'Add two-sum [Python 3]'
    );
    const commitsAfterV1 = h.repo.commits.size;

    h.seedSubmission({
      id: 402,
      slug: 'two-sum',
      name: 'Two Sum',
      language: 'python3',
      code: 'print("v2")\n',
    });
    await scheduler.enqueueAndRun({ submissionId: '402', slug: 'two-sum' });

    expect(h.repo.commits.size).toBe(commitsAfterV1 + 1);
    expect(h.repo.commits.get(h.repo.branches.get('main')!)?.message).toBe(
      'Update two-sum [Python 3]'
    );
    expect(h.repo.files.get('two-sum/Solution.py')).toBe('print("v2")\n');
  });

  it('5. Same problem, second language -> second code file + README updated in one commit', async () => {
    const h = createTestHarness();
    await h.initStorage();
    h.seedSubmission({
      id: 501,
      slug: 'two-sum',
      name: 'Two Sum',
      language: 'python3',
      code: 'print("py")\n',
    });
    h.seedSubmission({
      id: 502,
      slug: 'two-sum',
      name: 'Two Sum',
      language: 'cpp14',
      code: 'int main() { return 0; }\n',
    });

    const { scheduler } = h.buildOrchestrator();
    await scheduler.enqueueAndRun({ submissionId: '501', slug: 'two-sum' });
    const commitsAfterPy = h.repo.commits.size;
    await scheduler.enqueueAndRun({ submissionId: '502', slug: 'two-sum' });

    expect(h.repo.commits.size).toBe(commitsAfterPy + 1);
    expect(h.repo.files.get('two-sum/Solution.py')).toBe('print("py")\n');
    expect(h.repo.files.get('two-sum/Solution.cpp')).toBe('int main() { return 0; }\n');
    const readme = h.repo.files.get('two-sum/README.md') ?? '';
    expect(readme).toContain('Solution.py');
    expect(readme).toContain('Solution.cpp');
  });

  it('6. Wrong Answer -> nothing pushed, status recorded cleanly', async () => {
    const h = createTestHarness();
    await h.initStorage();
    h.seedSubmission({
      id: 601,
      slug: 'wrong-prob',
      name: 'Wrong Prob',
      language: 'python3',
      code: 'print("wrong")\n',
      status: 'Wrong Answer',
    });

    const { scheduler } = h.buildOrchestrator();
    await scheduler.enqueueAndRun({ submissionId: '601', slug: 'wrong-prob' });

    expect(h.repo.commits.size).toBe(1);
    expect(h.repo.files.has('wrong-prob/Solution.py')).toBe(false);
    const history = await readHistory(h.storage);
    expect(history[0]?.status).toBe('skipped');
  });

  it('7. Kill background page at each state boundary -> resumes cleanly with zero duplicates', async () => {
    const statesToResumeFrom: JobState[] = [
      JobState.ENQUEUED,
      JobState.FETCHING_SUBMISSION,
      JobState.FETCHING_STATEMENT,
      JobState.RENDERING,
      JobState.COMMITTING,
    ];

    for (let i = 0; i < statesToResumeFrom.length; i += 1) {
      const state = statesToResumeFrom[i]!;
      const h = createTestHarness();
      await h.initStorage();
      const subId = 700 + i;
      const slug = `resume-${i}`;
      h.seedSubmission({
        id: subId,
        slug,
        name: `Resume ${i}`,
        language: 'python3',
        code: `print(${i})\n`,
      });

      // Seed an interrupted job frozen at `state` before background restart
      const pending = await h.buildOrchestrator().orchestrator.enqueueSubmission({
        submissionId: String(subId),
        slug,
        contestSlug: 'master',
      });
      await h.storage.set({ [JOBS_STORAGE_KEY]: { [pending.id]: { ...pending, state } } });

      // Fresh orchestrator + scheduler simulating background restart
      const { orchestrator, scheduler } = h.buildOrchestrator();
      const resumedCount = await scheduler.resumePending();
      expect(resumedCount).toBe(1);

      const jobs = await orchestrator.listJobs();
      expect(jobs[0]?.state).toBe(JobState.COMPLETED);
      expect(h.repo.commits.size).toBe(2);
      expect(h.repo.files.get(`${slug}/Solution.py`)).toBe(`print(${i})\n`);

      // Resuming again must not create a second commit
      await scheduler.resumePending();
      expect(h.repo.commits.size).toBe(2);
    }
  });

  it('8. Offline during push -> queued as RETRYING, later succeeds after online + alarm', async () => {
    const h = createTestHarness();
    await h.initStorage();
    h.seedSubmission({
      id: 801,
      slug: 'offline-prob',
      name: 'Offline Prob',
      language: 'python3',
      code: 'print("offline")\n',
    });

    // Inject network outage during GitHub remote inspection
    h.mockGh.inject.throwNextNetworkError('offline');

    const { orchestrator, scheduler } = h.buildOrchestrator();
    await scheduler.enqueueAndRun({ submissionId: '801', slug: 'offline-prob' });

    let jobs = await orchestrator.listJobs();
    expect(jobs[0]?.state).toBe(JobState.RETRYING);
    expect(h.repo.commits.size).toBe(1);

    // Advance clock past 15s backoff and fire retry alarm now that network is back
    h.clock.advance(20_000);
    await scheduler.handleAlarm({ name: RETRY_ALARM_NAME, scheduledTime: h.clock.now() });

    jobs = await orchestrator.listJobs();
    expect(jobs[0]?.state).toBe(JobState.COMPLETED);
    expect(h.repo.commits.size).toBe(2);
    expect(h.repo.files.get('offline-prob/Solution.py')).toBe('print("offline")\n');
  });

  it('9. Paused setting -> jobs held, unpaused flushes them in chronological order', async () => {
    const h = createTestHarness({ paused: true });
    await h.initStorage();
    h.seedSubmission({
      id: 901,
      slug: 'first-prob',
      name: 'First Prob',
      language: 'python3',
      code: 'print(1)\n',
    });

    const { orchestrator, scheduler } = h.buildOrchestrator();
    await scheduler.enqueueAndRun({ submissionId: '901', slug: 'first-prob' });

    h.clock.advance(1000);
    h.seedSubmission({
      id: 902,
      slug: 'second-prob',
      name: 'Second Prob',
      language: 'python3',
      code: 'print(2)\n',
    });
    await scheduler.enqueueAndRun({ submissionId: '902', slug: 'second-prob' });

    expect(h.repo.commits.size).toBe(1);

    // Unpause and flush
    const current = await h.storage.get(['settings']);
    await h.storage.set({
      settings: { ...(current.settings as Settings), paused: false },
    });
    const flushed = await scheduler.resumePending();
    expect(flushed).toBe(2);
    expect(h.repo.commits.size).toBe(3);

    const history = await readHistory(h.storage);
    // Newest first in history -> second-prob at [0], first-prob at [1]
    expect(history[0]?.slug).toBe('second-prob');
    expect(history[1]?.slug).toBe('first-prob');
    const jobs = await orchestrator.listJobs();
    expect(jobs.every((j) => j.state === JobState.COMPLETED)).toBe(true);
  });

  it('10. Two submissions at once -> serialized push lock, both land cleanly', async () => {
    const h = createTestHarness();
    await h.initStorage();
    h.seedSubmission({
      id: 1001,
      slug: 'concurrent-a',
      name: 'Concurrent A',
      language: 'python3',
      code: 'print("a")\n',
    });
    h.seedSubmission({
      id: 1002,
      slug: 'concurrent-b',
      name: 'Concurrent B',
      language: 'python3',
      code: 'print("b")\n',
    });

    const { scheduler } = h.buildOrchestrator();
    await Promise.all([
      scheduler.enqueueAndRun({ submissionId: '1001', slug: 'concurrent-a' }),
      scheduler.enqueueAndRun({ submissionId: '1002', slug: 'concurrent-b' }),
    ]);

    expect(h.repo.commits.size).toBe(3);
    expect(h.repo.files.get('concurrent-a/Solution.py')).toBe('print("a")\n');
    expect(h.repo.files.get('concurrent-b/Solution.py')).toBe('print("b")\n');
  });
});

it.each(['company challenge', 'wrong submission ID', 'wrong slug', 'custom submission'])(
  'blocks %s before writing',
  async (scenario) => {
    const h = createTestHarness();
    await h.initStorage();
    h.seedSubmission({
      id: 101,
      slug: 'two-sum',
      name: 'Two Sum',
      language: 'python3',
      code: 'print(1)',
    });
    const model = h.mockHr.state.submissions.get(101)!.model;
    if (scenario === 'company challenge')
      Object.assign(h.mockHr.state.challenges.get('master/two-sum')!.detail, { company_id: 42 });
    if (scenario === 'wrong submission ID') Object.assign(model, { id: 999 });
    if (scenario === 'wrong slug') Object.assign(model, { slug: 'different' });
    if (scenario === 'custom submission') Object.assign(model, { custom: true });
    await h
      .buildOrchestrator()
      .scheduler.enqueueAndRun({ submissionId: '101', slug: 'two-sum', contestSlug: 'master' });
    expect(h.repo.commits.size).toBe(1);
  }
);

it('tracks the current file across runtime aliases', async () => {
  const h = createTestHarness();
  await h.initStorage();
  const { scheduler } = h.buildOrchestrator();
  for (const id of [101, 102, 103]) {
    h.seedSubmission({
      id,
      slug: 'two-sum',
      name: 'Two Sum',
      language: id === 102 ? 'pypy3' : 'python3',
      code: id === 102 ? 'print(2)' : 'print(1)',
    });
    await scheduler.enqueueAndRun({ submissionId: String(id), slug: 'two-sum' });
  }
  expect(h.repo.files.get('two-sum/Solution.py')).toBe('print(1)');
});

it('holds legacy jobs without an original destination', async () => {
  const h = createTestHarness();
  await h.initStorage();
  h.seedSubmission({ id: 101, slug: 'sum', name: 'Sum', language: 'python3', code: 'print(1)' });
  await h.storage.set({
    [JOBS_STORAGE_KEY]: {
      old: {
        id: 'old',
        submissionId: '101',
        slug: 'sum',
        state: JobState.ENQUEUED,
        createdAt: 1,
        updatedAt: 1,
        attempts: 0,
      },
    },
  });
  await h.buildOrchestrator().scheduler.resumePending();
  expect(h.repo.commits.size).toBe(1);
});
it('keeps private retries out of a new public repository', async () => {
  const h = createTestHarness();
  await h.initStorage();
  const { scheduler } = h.buildOrchestrator();
  h.mockGh.inject.throwNextNetworkError('offline');
  h.seedSubmission({ id: 801, slug: 'sum', name: 'Sum', language: 'python3', code: 'print(801)' });
  await scheduler.enqueueAndRun({ submissionId: '801', slug: 'sum' });
  const publicRepo = { ...structuredClone(h.repo), name: 'public', private: false };
  h.mockGh.state.repos.set('octocat/public', publicRepo);
  const { createRouter } = await import('../../src/background/router.ts');
  const router = createRouter({
    ...h,
    diagnostics: new DiagnosticsRingBuffer(20),
    logger: createLogger({ clock: h.clock, sink: () => {} }),
    fetch: h.mockGh.fetch,
    version: '1.0.0',
  });
  expect(
    (
      await router({
        v: 1,
        id: 'switch',
        type: 'SELECT_REPO',
        payload: { owner: 'octocat', name: 'public', expectedPrivate: false },
      })
    ).ok
  ).toBe(true);
  h.clock.advance(20000);
  await scheduler.resumePending();
  expect(publicRepo.files.get('sum/Solution.py')).toBeUndefined();
});
it('preserves newer solutions when a delayed retry runs', async () => {
  const h = createTestHarness();
  await h.initStorage();
  const { scheduler } = h.buildOrchestrator();
  h.mockGh.inject.throwNextNetworkError('offline');
  for (const id of [801, 802]) {
    h.seedSubmission({
      id,
      slug: 'sum',
      name: 'Sum',
      language: 'python3',
      code: 'print(' + id + ')',
    });
    await scheduler.enqueueAndRun({ submissionId: String(id), slug: 'sum' });
    h.clock.advance(2000);
  }
  expect(h.repo.files.get('sum/Solution.py')).toBe('print(802)');
  h.clock.advance(20000);
  await scheduler.resumePending();
  expect(h.repo.files.get('sum/Solution.py')).toBe('print(802)');
});

it('keeps an in-flight commit out of the replacement repository index', async () => {
  const h = createTestHarness();
  await h.initStorage();
  h.seedSubmission({ id: 201, slug: 'sum', name: 'Sum', language: 'python3', code: 'print(1)' });
  const send = h.mockGh.fetch;
  h.mockGh.fetch = async (url, init) => {
    const response = await send(url, init);
    if (init?.method === 'PATCH') {
      await h.storage.set({
        settings: {
          ...defaultSettings(),
          repo: { owner: 'octocat', name: 'other', branch: 'main', private: true },
        },
        synced: { solves: {}, slugFolders: {} },
      });
    }
    return response;
  };
  await h.buildOrchestrator().scheduler.enqueueAndRun({ submissionId: '201', slug: 'sum' });
  expect(h.repo.files.get('sum/Solution.py')).toBe('print(1)');
  expect((await h.storage.get('synced')).synced).toEqual({ solves: {}, slugFolders: {} });
});
