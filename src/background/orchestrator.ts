/**
 * src/background/orchestrator.ts
 *
 * Resumable, persist-before-side-effect sync orchestrator.
 * - Persists every JobState transition to storage.local BEFORE running network/commit side effects.
 * - Serializes GitHub commits via an in-memory push lock.
 * - Reconciles local dedupe index + remote blob SHAs to guarantee zero duplicate commits.
 */

import '../shared/zod-config.ts';
import type { GitHubClient } from '../adapters/github/api.js';
import {
  computeGitBlobShaHex,
  inspectRemoteProblemFolder,
  ownedFoldersInDirectory,
  readSyncRecord,
  recordSyncedSolve,
  writeSyncRecord,
} from '../adapters/github/reconcile.js';
import type { HackerRankClient } from '../adapters/hackerrank/client.js';
import { evaluateAssessmentGuard, classifyChallenge } from '../adapters/hackerrank/guard.js';
import {
  buildProblemUrl,
  normalizeChallenge,
  normalizeSubmission,
} from '../adapters/hackerrank/normalize.js';
import { classifySubmissionVerdict } from '../adapters/hackerrank/verdict.js';
import { computeSolutionHash, sha256Hex } from '../core/hash.js';
import { createJob, isRunnableJob, isTerminalJobState, transitionJob } from '../core/jobs.js';
import { buildPaths, detectSlugCollision } from '../core/pathing.js';
import {
  formatCommitMessage,
  renderReadme,
  shouldIncludeStatement,
  type ReadmeSolutionEntry,
} from '../core/readme.js';
import { computeRetryDelayMs, shouldRetry } from '../core/retry.js';
import {
  JobSchema,
  JobState,
  normalizeDifficulty,
  type Job,
  type NormalizedChallenge,
  type NormalizedSubmission,
  type Settings,
} from '../shared/domain.js';
import { ErrorCode } from '../shared/errors.js';
import type { Logger } from '../shared/logger.js';
import type {
  AlarmsPort,
  BadgePort,
  ClockPort,
  Committer,
  NotificationsPort,
  RandomPort,
  StoragePort,
} from '../shared/ports.js';
import { getAuthState } from './auth-flow.js';
import { applySyncFeedback } from './feedback.js';
import { appendHistoryEntry } from './history.js';
import { getSettingsFromStorage } from './router.js';

export const JOBS_STORAGE_KEY = 'jobs';
export const RETRY_ALARM_NAME = 'hackersync:retry';

export interface SubmissionDetectedInput {
  readonly submissionId: string;
  readonly slug: string;
  readonly contestSlug?: string | undefined;
  readonly sourceUrl?: string | undefined;
}

export interface OrchestratorDeps {
  readonly storage: StoragePort;
  readonly alarms: AlarmsPort;
  readonly notifications: NotificationsPort;
  readonly badge: BadgePort;
  readonly clock: ClockPort;
  readonly random: RandomPort;
  readonly logger: Logger;
  readonly createHackerRankClient: () => HackerRankClient;
  readonly createGitHubClients: () => Promise<{
    readonly client: GitHubClient;
    readonly committer: Committer;
  } | null>;
}

export interface SyncOrchestrator {
  enqueueSubmission(input: SubmissionDetectedInput): Promise<Job>;
  processJob(jobId: string): Promise<Job | null>;
  flushRunnableJobs(): Promise<number>;
  listJobs(): Promise<Job[]>;
}

interface WorkingContext {
  normalized?: NormalizedSubmission;
  challenge?: NormalizedChallenge;
  folder?: string;
  solutionPath?: string;
  readmePath?: string;
  nameDir?: string;
  solutionHash?: string;
  files?: Array<{ path: string; content: string }>;
  commitMessage?: string;
  acceptedAt?: number;
  ownedFolders?: Set<string>;
}

async function readJobsMap(storage: StoragePort): Promise<Record<string, Job>> {
  const raw = await storage.get([JOBS_STORAGE_KEY]);
  const candidate = raw[JOBS_STORAGE_KEY];
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return {};
  }
  const map: Record<string, Job> = {};
  for (const [id, val] of Object.entries(candidate)) {
    const parsed = JobSchema.safeParse(val);
    if (parsed.success) {
      map[id] = parsed.data;
    }
  }
  return map;
}

async function saveJob(storage: StoragePort, job: Job): Promise<void> {
  const map = await readJobsMap(storage);
  map[job.id] = job;
  await storage.set({ [JOBS_STORAGE_KEY]: map });
}

// A job needs to compare its destination across restarts without duplicating account data.
function destinationKey(
  settings: Settings,
  username: string | null | undefined
): string | undefined {
  const repo = settings.repo;
  if (!repo || !username) return undefined;
  return sha256Hex(JSON.stringify([username, repo.owner, repo.name, repo.branch, repo.private]));
}

function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function createSyncOrchestrator(deps: OrchestratorDeps): SyncOrchestrator {
  let activeQueue: Promise<void> = Promise.resolve();
  let pushLock: Promise<void> = Promise.resolve();

  function withPushLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = pushLock.then(fn, fn);
    pushLock = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = activeQueue.then(fn, fn);
    activeQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async function transitionAndPersist(
    job: Job,
    nextState: JobState,
    opts?: {
      readonly error?: { readonly code: ErrorCode; readonly message: string } | undefined;
      readonly nextRetryAt?: number | undefined;
      readonly incrementAttempt?: boolean | undefined;
    }
  ): Promise<Job> {
    const res = transitionJob(job, nextState, {
      nowMs: deps.clock.now(),
      error: opts?.error,
      nextRetryAt: opts?.nextRetryAt,
      incrementAttempt: opts?.incrementAttempt,
    });
    if (!res.ok) {
      throw new Error(`Illegal job transition ${job.state} -> ${nextState}`);
    }
    await saveJob(deps.storage, res.value);
    return res.value;
  }

  async function handleStepFailure(
    job: Job,
    errorCode: ErrorCode,
    message: string,
    retryAfterMs?: number
  ): Promise<Job> {
    if (shouldRetry({ attempts: job.attempts, errorCode })) {
      const retryAfterSeconds =
        retryAfterMs !== undefined && retryAfterMs > 0 ? Math.ceil(retryAfterMs / 1000) : undefined;
      const delayMs = computeRetryDelayMs({
        attempt: job.attempts,
        errorCode,
        retryAfterSeconds,
        jitterRatio: 0.5,
      });
      const nextRetryAt = deps.clock.now() + delayMs;
      const retrying = await transitionAndPersist(job, JobState.RETRYING, {
        error: { code: errorCode, message },
        nextRetryAt,
        incrementAttempt: true,
      });
      await deps.alarms.create(RETRY_ALARM_NAME, { when: nextRetryAt });
      deps.logger.warn('sync.job.retry_scheduled', {
        jobId: retrying.id,
        submissionId: retrying.submissionId,
        errorCode,
        attempts: retrying.attempts,
        delayMs,
      });
      return retrying;
    }

    const failed = await transitionAndPersist(job, JobState.FAILED, {
      error: { code: errorCode, message },
    });
    await appendHistoryEntry(deps.storage, {
      id: deps.random.randomId(),
      submissionId: failed.submissionId,
      slug: failed.slug,
      title: failed.slug,
      languageLabel: 'Unknown',
      status: errorCode === ErrorCode.SKIPPED_ASSESSMENT ? 'skipped' : 'failed',
      errorCode,
      message,
      at: deps.clock.now(),
    });
    if (errorCode === ErrorCode.SKIPPED_ASSESSMENT) {
      await applySyncFeedback(deps.notifications, deps.badge, { kind: 'skipped' });
    } else {
      await applySyncFeedback(deps.notifications, deps.badge, {
        kind: 'failed',
        reason: `${failed.slug}: ${message}`,
      });
    }
    return failed;
  }

  async function fetchAndNormalizeSubmission(
    job: Job,
    settings: Settings,
    hrClient: HackerRankClient
  ): Promise<
    | { readonly kind: 'ok'; readonly normalized: NormalizedSubmission }
    | { readonly kind: 'stop'; readonly job: Job }
    | {
        readonly kind: 'err';
        readonly code: ErrorCode;
        readonly message: string;
        readonly retryAfterMs?: number | undefined;
      }
  > {
    const contestSlug = job.contestSlug ?? 'master';
    const subRes = await hrClient.getSubmission({
      contestSlug,
      slug: job.slug,
      submissionId: job.submissionId,
    });
    if (!subRes.ok) {
      return {
        kind: 'err',
        code: subRes.error.code,
        message: subRes.error.message,
        retryAfterMs: subRes.error.retryAfterMs,
      };
    }

    if (
      String(subRes.value.id) !== job.submissionId ||
      (subRes.value.challenge_slug ?? subRes.value.slug) !== job.slug ||
      subRes.value.contest_slug !== contestSlug
    ) {
      return {
        kind: 'err',
        code: ErrorCode.VALIDATION_FAILED,
        message: 'Submission does not match the requested problem.',
      };
    }
    const verdict = classifySubmissionVerdict(subRes.value);
    if (verdict === 'pending') {
      return {
        kind: 'err',
        code: ErrorCode.NETWORK,
        message: 'Submission still evaluating',
      };
    }

    if (verdict === 'rejected') {
      const done = await transitionAndPersist(job, JobState.COMPLETED);
      await appendHistoryEntry(deps.storage, {
        id: deps.random.randomId(),
        submissionId: done.submissionId,
        slug: done.slug,
        title: subRes.value.name || done.slug,
        languageLabel: subRes.value.language,
        status: 'skipped',
        message: `Verdict ${subRes.value.status} not pushed`,
        at: deps.clock.now(),
      });
      await applySyncFeedback(deps.notifications, deps.badge, { kind: 'skipped' });
      return { kind: 'stop', job: done };
    }

    const guard = evaluateAssessmentGuard({
      submission: subRes.value,
      assessmentGuardEnabled: settings.assessmentGuard,
    });
    if (!guard.ok) {
      return {
        kind: 'err',
        code: guard.error.code,
        message: guard.error.reason,
      };
    }

    const normRes = normalizeSubmission(subRes.value);
    if (!normRes.ok) {
      return {
        kind: 'err',
        code: normRes.error,
        message: 'Failed to normalize submission payload',
      };
    }

    if (settings.skipLanguages.includes(normRes.value.languageId)) {
      const done = await transitionAndPersist(job, JobState.COMPLETED);
      await appendHistoryEntry(deps.storage, {
        id: deps.random.randomId(),
        submissionId: done.submissionId,
        slug: done.slug,
        title: normRes.value.title,
        languageLabel: normRes.value.languageLabel,
        status: 'skipped',
        message: `Language ${normRes.value.languageId} skipped by settings`,
        at: deps.clock.now(),
      });
      await applySyncFeedback(deps.notifications, deps.badge, { kind: 'skipped' });
      return { kind: 'stop', job: done };
    }

    return { kind: 'ok', normalized: normRes.value };
  }

  async function matchesDestination(job: Job): Promise<boolean> {
    const [settings, auth] = await Promise.all([
      getSettingsFromStorage(deps.storage),
      getAuthState(deps.storage),
    ]);
    return !!job.destination && job.destination === destinationKey(settings, auth?.username);
  }

  async function processJobInternal(jobId: string): Promise<Job | null> {
    const jobsMap = await readJobsMap(deps.storage);
    let job = jobsMap[jobId];
    if (!job || isTerminalJobState(job.state)) {
      return job ?? null;
    }

    const settings = await getSettingsFromStorage(deps.storage);
    if (settings.paused) {
      return job;
    }

    if (job.state === JobState.RETRYING && !isRunnableJob(job, deps.clock.now())) {
      return job;
    }

    if (!settings.repo) {
      return handleStepFailure(job, ErrorCode.REPO_MISSING, 'No target GitHub repository selected');
    }

    const auth = await getAuthState(deps.storage);
    if (!auth || !auth.token) {
      return handleStepFailure(job, ErrorCode.NEEDS_AUTH, 'GitHub sign-in required');
    }

    if (!job.destination || job.destination !== destinationKey(settings, auth.username)) {
      return handleStepFailure(
        job,
        ErrorCode.VALIDATION_FAILED,
        'Sync destination changed or could not be verified. Use Import history to select this solution again.'
      );
    }
    const ghClients = await deps.createGitHubClients();
    if (!ghClients) {
      return handleStepFailure(job, ErrorCode.NEEDS_AUTH, 'GitHub token unavailable');
    }

    const hrClient = deps.createHackerRankClient();
    const ctx: WorkingContext = {};

    await applySyncFeedback(deps.notifications, deps.badge, { kind: 'syncing' });

    if (job.state === JobState.DETECTED) {
      job = await transitionAndPersist(job, JobState.ENQUEUED);
    }

    if (job.state === JobState.ENQUEUED || job.state === JobState.RETRYING) {
      job = await transitionAndPersist(job, JobState.FETCHING_SUBMISSION);
    }

    // Step 1: Fetch & validate submission (also runs if resuming at later step to hydrate ctx)
    if (
      job.state === JobState.FETCHING_SUBMISSION ||
      job.state === JobState.FETCHING_STATEMENT ||
      job.state === JobState.RENDERING ||
      job.state === JobState.COMMITTING
    ) {
      const subOutcome = await fetchAndNormalizeSubmission(job, settings, hrClient);
      if (subOutcome.kind === 'stop') {
        return subOutcome.job;
      }
      if (subOutcome.kind === 'err') {
        return handleStepFailure(job, subOutcome.code, subOutcome.message, subOutcome.retryAfterMs);
      }

      const normalized = subOutcome.normalized;
      ctx.normalized = normalized;
      ctx.acceptedAt = deps.clock.now();

      const syncRecord = await readSyncRecord(deps.storage);
      const mappedFolder = Object.hasOwn(syncRecord.slugFolders, normalized.slug)
        ? syncRecord.slugFolders[normalized.slug]
        : undefined;
      const previousPath = mappedFolder
        ? Object.entries(syncRecord.solves).find(([key]) =>
            key.startsWith(`${mappedFolder}::`)
          )?.[1].path
        : undefined;
      const pathOptions = {
        rawSlug: normalized.slug,
        langId: normalized.languageId,
        nameDir:
          previousPath?.split('/').slice(0, -2).join('/') ?? (mappedFolder ? settings.nameDir : ''),
      };
      let pathsRes = buildPaths({
        ...pathOptions,
        title: normalized.title,
        existingFolder: mappedFolder,
      });
      const canonicalPaths = buildPaths(pathOptions);
      if (
        !mappedFolder &&
        pathsRes.ok &&
        canonicalPaths.ok &&
        canonicalPaths.value.folder !== pathsRes.value.folder
      ) {
        let retryDelay: number | undefined;
        const existing = await inspectRemoteProblemFolder(ghClients.client, {
          owner: settings.repo.owner,
          repo: settings.repo.name,
          branch: settings.repo.branch,
          folderRelPath: canonicalPaths.value.readmePath.slice(0, -'/README.md'.length),
          problemUrl: buildProblemUrl(normalized.contestSlug, normalized.slug),
          requireProblemLink: true,
          onRateLimit: (delay) => {
            retryDelay = delay;
          },
        });
        if (existing.ok && existing.value.exists) pathsRes = canonicalPaths;
        if (!existing.ok && existing.error !== ErrorCode.COLLISION_UNOWNED_PATH) {
          return handleStepFailure(
            job,
            existing.error,
            'Existing problem folder lookup failed',
            retryDelay
          );
        }
      }
      if (!pathsRes.ok) {
        return handleStepFailure(job, pathsRes.error, 'Problem slug failed path allowlist');
      }
      ctx.folder = pathsRes.value.folder;
      ctx.solutionPath = pathsRes.value.solutionPath;
      ctx.readmePath = pathsRes.value.readmePath;
      ctx.nameDir = pathOptions.nameDir;

      ctx.ownedFolders = ownedFoldersInDirectory(syncRecord, pathOptions.nameDir);

      const collision = detectSlugCollision(
        normalized.slug,
        pathsRes.value.folder,
        syncRecord.slugFolders
      );
      if (!collision.ok) {
        return handleStepFailure(
          job,
          collision.error,
          `Slug normalization collision on ${normalized.slug}`
        );
      }

      const solutionHash = computeSolutionHash({
        code: normalized.code,
        language: normalized.languageId,
        slug: normalized.slug,
        templateVersion: 1,
      });
      ctx.solutionHash = solutionHash;

      // Multiple runtime IDs can target the same file. Legacy records lack a submission ID.
      const previous = Object.values(syncRecord.solves)
        .filter((s) => s.path === ctx.solutionPath)
        .sort(
          (a, b) =>
            (b.submittedAtMs ?? 0) - (a.submittedAtMs ?? 0) ||
            (b.submissionId ?? 0) - (a.submissionId ?? 0) ||
            b.at - a.at
        )[0];
      const obsolete =
        previous?.submittedAtMs !== undefined &&
        (previous.submittedAtMs > normalized.submittedAtMs ||
          (previous.submittedAtMs === normalized.submittedAtMs &&
            (previous.submissionId ?? 0) > normalized.submissionId));
      if (obsolete || (previous?.hash === solutionHash && previous.submissionId !== undefined)) {
        if (!obsolete && previous && (await matchesDestination(job))) {
          await writeSyncRecord(
            deps.storage,
            recordSyncedSolve(syncRecord, {
              rawSlug: normalized.slug,
              folder: pathsRes.value.folder,
              languageId: normalized.languageId,
              solve: {
                ...previous,
                submittedAtMs: normalized.submittedAtMs,
                submissionId: normalized.submissionId,
              },
            })
          );
        }
        const done = await transitionAndPersist(job, JobState.COMPLETED);
        await appendHistoryEntry(deps.storage, {
          id: deps.random.randomId(),
          submissionId: done.submissionId,
          slug: done.slug,
          title: normalized.title,
          languageLabel: normalized.languageLabel,
          status: 'noop',
          message: obsolete
            ? 'A newer solution is already synced.'
            : 'Solution already synced (local dedupe match)',
          at: deps.clock.now(),
        });
        await applySyncFeedback(deps.notifications, deps.badge, { kind: 'noop' });
        return done;
      }

      if (job.state === JobState.FETCHING_SUBMISSION) {
        job = await transitionAndPersist(job, JobState.FETCHING_STATEMENT);
      }
    }

    // Step 2: Fetch challenge statement & metadata if needed
    if (
      job.state === JobState.FETCHING_STATEMENT ||
      job.state === JobState.RENDERING ||
      job.state === JobState.COMMITTING
    ) {
      const normalized = ctx.normalized;
      if (!normalized) {
        return handleStepFailure(job, ErrorCode.INTERNAL_ERROR, 'Missing normalized submission');
      }

      const needStatement =
        settings.includeReadme &&
        shouldIncludeStatement(settings.includeStatement, settings.repo.private);

      const challengeRes = await hrClient.getChallenge(normalized.contestSlug, normalized.slug);
      if (challengeRes.ok) {
        const decision = classifyChallenge(challengeRes.value);
        if (settings.assessmentGuard && !decision.allowed)
          return handleStepFailure(job, decision.code, decision.reason);
        if (
          challengeRes.value.slug !== normalized.slug ||
          challengeRes.value.contest_slug !== normalized.contestSlug
        )
          return handleStepFailure(
            job,
            ErrorCode.VALIDATION_FAILED,
            'Challenge does not match submission.'
          );
        const normChallenge = normalizeChallenge(challengeRes.value);
        if (normChallenge.ok) {
          ctx.challenge = normChallenge.value;
        }
      } else if (settings.assessmentGuard) {
        return handleStepFailure(
          job,
          challengeRes.error.code,
          challengeRes.error.message,
          challengeRes.error.retryAfterMs
        );
      } else if (needStatement && challengeRes.error.code !== ErrorCode.REPO_MISSING) {
        // Non-404 transient failure when statement is explicitly required -> retryable
        if (shouldRetry({ attempts: job.attempts, errorCode: challengeRes.error.code })) {
          return handleStepFailure(
            job,
            challengeRes.error.code,
            challengeRes.error.message,
            challengeRes.error.retryAfterMs
          );
        }
      }

      if (job.state === JobState.FETCHING_STATEMENT) {
        job = await transitionAndPersist(job, JobState.RENDERING);
      }
    }

    // Step 3: Render files + reconcile remote folder / blob SHAs
    if (job.state === JobState.RENDERING || job.state === JobState.COMMITTING) {
      const normalized = ctx.normalized;
      const folder = ctx.folder;
      const solutionPath = ctx.solutionPath;
      const readmePath = ctx.readmePath;
      const solutionHash = ctx.solutionHash;
      if (!normalized || !folder || !solutionPath || !readmePath || !solutionHash) {
        return handleStepFailure(job, ErrorCode.INTERNAL_ERROR, 'Missing render context');
      }

      const folderRelPath = readmePath.slice(0, -'/README.md'.length);
      const knownOwned = ctx.ownedFolders?.has(folder) ?? false;
      let rateLimitMs: number | undefined;
      const remoteRes = await inspectRemoteProblemFolder(ghClients.client, {
        owner: settings.repo.owner,
        repo: settings.repo.name,
        branch: settings.repo.branch,
        folderRelPath,
        knownOwned,
        problemUrl: buildProblemUrl(normalized.contestSlug, normalized.slug),
        onRateLimit: (ms) => {
          rateLimitMs = ms;
        },
      });

      if (!remoteRes.ok) {
        return handleStepFailure(
          job,
          remoteRes.error,
          'Remote folder inspection failed',
          rateLimitMs
        );
      }

      const currentFileName = `Solution.${normalized.languageExt}`;
      const mergedSolutions = new Map<string, ReadmeSolutionEntry>();
      for (const existing of remoteRes.value.existingSolutions) {
        mergedSolutions.set(existing.fileName, existing);
      }
      mergedSolutions.set(currentFileName, {
        fileName: currentFileName,
        languageLabel: normalized.languageLabel,
      });

      const files: Array<{ path: string; content: string }> = [
        { path: solutionPath, content: normalized.code },
      ];

      let readmeContent = '';
      if (settings.includeReadme) {
        readmeContent = renderReadme({
          title: ctx.challenge?.title ?? normalized.title,
          difficulty: ctx.challenge?.difficulty,
          domain: ctx.challenge?.domain ?? normalized.domain,
          url: ctx.challenge?.url ?? buildProblemUrl(normalized.contestSlug, normalized.slug),
          lastSolvedDate: formatUtcDate(normalized.submittedAtMs),
          solutions: [...mergedSolutions.values()],
          statementHtml: ctx.challenge?.statementHtml,
          includeStatement: settings.includeStatement,
          isPrivateRepo: settings.repo.private,
        });
        files.push({ path: readmePath, content: readmeContent });
      }

      // Remote blob-SHA reconciliation: if every file already matches remote SHA, skip commit
      const solutionBlobSha = computeGitBlobShaHex(normalized.code);
      const remoteSolutionSha = remoteRes.value.remoteBlobs[currentFileName];
      const readmeMatches =
        !settings.includeReadme ||
        computeGitBlobShaHex(readmeContent) === remoteRes.value.remoteBlobs['README.md'];

      if (remoteRes.value.exists && remoteSolutionSha === solutionBlobSha && readmeMatches) {
        const currentRecord = await readSyncRecord(deps.storage);
        const updatedRecord = recordSyncedSolve(currentRecord, {
          rawSlug: normalized.slug,
          folder,
          languageId: normalized.languageId,
          solve: {
            hash: solutionHash,
            submissionId: normalized.submissionId,
            submittedAtMs: normalized.submittedAtMs,
            commitSha: 'remote-reconciled',
            commitUrl: `https://github.com/${settings.repo.owner}/${settings.repo.name}`,
            path: solutionPath,
            difficulty: normalizeDifficulty(ctx.challenge?.difficulty),
            at: deps.clock.now(),
          },
        });
        if (await matchesDestination(job)) await writeSyncRecord(deps.storage, updatedRecord);
        const done = await transitionAndPersist(job, JobState.COMPLETED);
        await appendHistoryEntry(deps.storage, {
          id: deps.random.randomId(),
          submissionId: done.submissionId,
          slug: done.slug,
          title: normalized.title,
          languageLabel: normalized.languageLabel,
          status: 'noop',
          message: 'Remote blob SHAs already match',
          at: deps.clock.now(),
        });
        await applySyncFeedback(deps.notifications, deps.badge, { kind: 'noop' });
        return done;
      }

      ctx.files = files;
      const isUpdate = remoteRes.value.existingSolutions.some(
        ({ fileName }) => fileName === currentFileName
      );
      ctx.commitMessage = formatCommitMessage({
        isUpdate,
        title: ctx.challenge?.title ?? normalized.title,
        languageLabel: normalized.languageLabel,
        slug: normalized.slug,
        template: settings.commitTemplate,
      });

      if (job.state === JobState.RENDERING) {
        job = await transitionAndPersist(job, JobState.COMMITTING);
      }
    }

    // Step 4: Serialized atomic commit via push lock
    if (job.state === JobState.COMMITTING) {
      const files = ctx.files;
      const commitMessage = ctx.commitMessage;
      const normalized = ctx.normalized;
      const folder = ctx.folder;
      const solutionPath = ctx.solutionPath;
      const solutionHash = ctx.solutionHash;

      if (!files || !commitMessage || !normalized || !folder || !solutionPath || !solutionHash) {
        return handleStepFailure(job, ErrorCode.INTERNAL_ERROR, 'Missing commit payload');
      }

      if (!(await matchesDestination(job))) {
        return handleStepFailure(
          job,
          ErrorCode.VALIDATION_FAILED,
          'Destination changed during sync. Select the solution in Import history.'
        );
      }
      const repoSettings = settings.repo;
      const commitRes = await withPushLock(async () =>
        ghClients.committer.commit({
          owner: repoSettings.owner,
          repo: repoSettings.name,
          branch: repoSettings.branch,
          files,
          message: commitMessage,
          nameDir: ctx.nameDir,
          ownedFolders: ctx.ownedFolders,
        })
      );

      if (!commitRes.ok) {
        return handleStepFailure(job, commitRes.error, 'GitHub commit failed');
      }

      const commitSha = commitRes.value.commitSha ?? 'tree-noop';
      const commitUrl =
        commitRes.value.url ?? `https://github.com/${repoSettings.owner}/${repoSettings.name}`;

      const currentRecord = await readSyncRecord(deps.storage);
      const updatedRecord = recordSyncedSolve(currentRecord, {
        rawSlug: normalized.slug,
        folder,
        languageId: normalized.languageId,
        solve: {
          hash: solutionHash,
          submissionId: normalized.submissionId,
          submittedAtMs: normalized.submittedAtMs,
          commitSha,
          commitUrl,
          path: solutionPath,
          difficulty: normalizeDifficulty(ctx.challenge?.difficulty),
          at: deps.clock.now(),
        },
      });
      if (await matchesDestination(job)) await writeSyncRecord(deps.storage, updatedRecord);

      const done = await transitionAndPersist(job, JobState.COMPLETED);
      await appendHistoryEntry(deps.storage, {
        id: deps.random.randomId(),
        submissionId: done.submissionId,
        slug: done.slug,
        title: ctx.challenge?.title ?? normalized.title,
        languageLabel: normalized.languageLabel,
        status: commitRes.value.status === 'committed' ? 'synced' : 'noop',
        acceptedAt: ctx.acceptedAt,
        commitUrl,
        at: deps.clock.now(),
      });

      if (commitRes.value.status === 'committed') {
        await applySyncFeedback(deps.notifications, deps.badge, {
          kind: 'committed',
          title: ctx.challenge?.title ?? normalized.title,
          languageLabel: normalized.languageLabel,
        });
      } else {
        await applySyncFeedback(deps.notifications, deps.badge, { kind: 'noop' });
      }

      return done;
    }

    return job;
  }

  return {
    async enqueueSubmission(input: SubmissionDetectedInput): Promise<Job> {
      return withQueueLock(async () => {
        const map = await readJobsMap(deps.storage);
        for (const existing of Object.values(map)) {
          if (existing.submissionId === input.submissionId) {
            return existing;
          }
        }

        const settings = await getSettingsFromStorage(deps.storage);
        const auth = await getAuthState(deps.storage);
        const detected = createJob({
          id: deps.random.randomId(),
          submissionId: input.submissionId,
          slug: input.slug,
          contestSlug: input.contestSlug,
          nowMs: deps.clock.now(),
        });
        detected.destination = destinationKey(settings, auth?.username);
        await saveJob(deps.storage, detected);
        return transitionAndPersist(detected, JobState.ENQUEUED);
      });
    },

    async processJob(jobId: string): Promise<Job | null> {
      return processJobInternal(jobId);
    },

    async flushRunnableJobs(): Promise<number> {
      const settings = await getSettingsFromStorage(deps.storage);
      if (settings.paused) {
        return 0;
      }
      const map = await readJobsMap(deps.storage);
      const nowMs = deps.clock.now();
      const runnable = Object.values(map)
        .filter((j) => isRunnableJob(j, nowMs))
        .sort((a, b) => a.createdAt - b.createdAt);

      let processed = 0;
      for (const job of runnable) {
        await processJobInternal(job.id);
        processed += 1;
      }
      return processed;
    },

    async listJobs(): Promise<Job[]> {
      const map = await readJobsMap(deps.storage);
      return Object.values(map).sort((a, b) => a.createdAt - b.createdAt);
    },
  };
}
