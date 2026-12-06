import { describe, expect, it } from 'vitest';

import { createGitHubClient } from '../../src/adapters/github/api.js';
import { createGitDataCommitter } from '../../src/adapters/github/committer.js';
import { createHackerRankClient } from '../../src/adapters/hackerrank/client.js';
import { runStorageMigrations } from '../../src/background/migrations.js';
import { RETRY_ALARM_NAME, createSyncOrchestrator } from '../../src/background/orchestrator.js';
import { createSyncScheduler } from '../../src/background/scheduler.js';
import { DiagnosticsRingBuffer } from '../../src/shared/diagnostics.js';
import { JobState, defaultSettings, type Settings } from '../../src/shared/domain.js';
import { ErrorCode } from '../../src/shared/errors.js';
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

function createFailureHarness() {
  const storage = new FakeStorage();
  const alarms = new FakeAlarms();
  const notifications = new FakeNotifications();
  const badge = new FakeBadge();
  const clock = new FakeClock(1_700_000_000_000);
  const random = new FakeRandom();
  const diagnostics = new DiagnosticsRingBuffer(200);
  const logger = createLogger({ clock, sink: (e) => diagnostics.push(e) });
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
  };

  async function initStorage() {
    await storage.set({
      auth: { token, username: 'octocat', verified: true },
      settings,
    });
  }

  function seedAccepted(id: number, slug: string) {
    const epochSec = Math.floor(clock.now() / 1000);
    mockHr.inject.seedChallenge({ slug, name: slug, languages: ['python3'] });
    mockHr.state.submissions.set(id, {
      verdictSequence: ['Accepted'],
      pollStep: 0,
      createdAtEpochSeconds: epochSec,
      model: {
        id,
        challenge_id: 2000 + id,
        contest_id: 1,
        contest_slug: 'master',
        slug,
        name: slug,
        status: 'Accepted',
        status_code: 2,
        solved: 1,
        score: '10.0',
        language: 'python3',
        code: `print("${slug}")\n`,
        created_at: new Date(clock.now()).toISOString(),
        created_at_epoch: epochSec,
        company: null,
        custom: false,
        is_custom: false,
      },
    });
  }

  function build() {
    const orchestrator = createSyncOrchestrator({
      storage,
      alarms,
      notifications,
      badge,
      clock,
      random,
      logger,
      createHackerRankClient: () => createHackerRankClient({ fetch: mockHr.fetch, clock }),
      createGitHubClients: async () => {
        const client = createGitHubClient({
          fetch: mockGh.fetch,
          clock,
          tokenProvider: () => token,
        });
        return { client, committer: createGitDataCommitter(client) };
      },
    });
    const scheduler = createSyncScheduler({ alarms, orchestrator, logger });
    return { orchestrator, scheduler };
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
    initStorage,
    seedAccepted,
    build,
  };
}

describe('P7-T6 failure injection pass', () => {
  it('1. Offline -> RETRYING with alarm -> succeeds when network returns', async () => {
    const h = createFailureHarness();
    await h.initStorage();
    h.seedAccepted(1, 'offline-case');
    h.mockHr.inject.throwNextNetworkError('ECONNRESET');

    const { orchestrator, scheduler } = h.build();
    await scheduler.enqueueAndRun({ submissionId: '1', slug: 'offline-case' });

    let jobs = await orchestrator.listJobs();
    expect(jobs[0]?.state).toBe(JobState.RETRYING);
    expect(jobs[0]?.error?.code).toBe(ErrorCode.NETWORK);

    h.clock.advance(20_000);
    await scheduler.handleAlarm({ name: RETRY_ALARM_NAME, scheduledTime: h.clock.now() });
    jobs = await orchestrator.listJobs();
    expect(jobs[0]?.state).toBe(JobState.COMPLETED);
    expect(h.repo.files.get('offline-case/Solution.py')).toBe('print("offline-case")\n');
  });

  it('2. GitHub 401 -> non-retryable FAILED with NEEDS_AUTH', async () => {
    const h = createFailureHarness();
    await h.initStorage();
    h.seedAccepted(2, 'gh-401');
    h.mockGh.inject.failNext(401, {}, { message: 'Bad credentials' });

    const { orchestrator, scheduler } = h.build();
    await scheduler.enqueueAndRun({ submissionId: '2', slug: 'gh-401' });

    const jobs = await orchestrator.listJobs();
    expect(jobs[0]?.state).toBe(JobState.FAILED);
    expect(jobs[0]?.error?.code).toBe(ErrorCode.NEEDS_AUTH);
  });

  it('3. HackerRank 401 -> non-retryable FAILED with NEEDS_HR_LOGIN', async () => {
    const h = createFailureHarness();
    await h.initStorage();
    h.seedAccepted(3, 'hr-401');
    h.mockHr.inject.setLoggedIn(false, '401');

    const { orchestrator, scheduler } = h.build();
    await scheduler.enqueueAndRun({ submissionId: '3', slug: 'hr-401' });

    const jobs = await orchestrator.listJobs();
    expect(jobs[0]?.state).toBe(JobState.FAILED);
    expect(jobs[0]?.error?.code).toBe(ErrorCode.NEEDS_HR_LOGIN);
  });

  it('4. GitHub 403 rate limit -> RETRYING with RATE_LIMITED honoring reset header', async () => {
    const h = createFailureHarness();
    await h.initStorage();
    h.seedAccepted(4, 'gh-ratelimit');
    const resetEpoch = Math.floor((h.clock.now() + 90_000) / 1000);
    h.mockGh.inject.failNext(
      403,
      { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetEpoch) },
      { message: 'API rate limit exceeded' }
    );

    const { orchestrator, scheduler } = h.build();
    await scheduler.enqueueAndRun({ submissionId: '4', slug: 'gh-ratelimit' });

    let jobs = await orchestrator.listJobs();
    expect(jobs[0]?.state).toBe(JobState.RETRYING);
    expect(jobs[0]?.error?.code).toBe(ErrorCode.RATE_LIMITED);
    expect((jobs[0]?.nextRetryAt ?? 0) - h.clock.now()).toBeGreaterThanOrEqual(89_000);

    h.clock.advance(95_000);
    await scheduler.handleAlarm({ name: RETRY_ALARM_NAME, scheduledTime: h.clock.now() });
    jobs = await orchestrator.listJobs();
    expect(jobs[0]?.state).toBe(JobState.COMPLETED);
  });

  it('5. Persistent 5xx exhausts MAX_RETRY_ATTEMPTS -> FAILED without blocking healthy queued jobs', async () => {
    const h = createFailureHarness();
    await h.initStorage();
    h.seedAccepted(5, 'always-500');
    h.seedAccepted(6, 'healthy-job');

    const origHrFetch = h.mockHr.fetch;
    h.mockHr.fetch = async (input, init) => {
      if (String(input).includes('/submissions/5')) {
        return new Response(JSON.stringify({ message: 'upstream 502' }), { status: 502 });
      }
      return origHrFetch(input, init);
    };

    const { orchestrator, scheduler } = h.build();
    await scheduler.enqueueAndRun({ submissionId: '5', slug: 'always-500' });

    for (let i = 0; i < 8; i += 1) {
      h.clock.advance(3 * 60 * 60 * 1000);
      await scheduler.resumePending();
    }

    await scheduler.enqueueAndRun({ submissionId: '6', slug: 'healthy-job' });
    const jobs = await orchestrator.listJobs();
    const failedJob = jobs.find((j) => j.submissionId === '5');
    const healthyJob = jobs.find((j) => j.submissionId === '6');
    expect(failedJob?.state).toBe(JobState.FAILED);
    expect(healthyJob?.state).toBe(JobState.COMPLETED);
    expect(h.repo.files.get('healthy-job/Solution.py')).toBe('print("healthy-job")\n');
  });

  it('6. Corrupted storage.local is repaired by migrations and pipeline proceeds cleanly', async () => {
    const h = createFailureHarness();
    await h.storage.set({
      settings: 'corrupted',
      synced: 12345,
      history: 'not-an-array',
      jobs: { bad: { id: 'bad' } },
    });

    const mig = await runStorageMigrations(h.storage);
    expect(mig.migrated).toBe(true);
    expect(mig.repairedKeys).toEqual(['settings', 'synced', 'history', 'jobs']);

    await h.initStorage();
    h.seedAccepted(7, 'post-repair');
    const { scheduler } = h.build();
    await scheduler.enqueueAndRun({ submissionId: '7', slug: 'post-repair' });
    expect(h.repo.files.get('post-repair/Solution.py')).toBe('print("post-repair")\n');
  });
});
