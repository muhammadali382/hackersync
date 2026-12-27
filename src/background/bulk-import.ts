/**
 * src/background/bulk-import.ts
 *
 * Throttled, resumable Bulk Import executor with pause/cancel, batching (<=10 problems/commit),
 * cursor persistence, and per-item failure retry.
 */

import '../shared/zod-config.ts';
import { z } from 'zod';
import type { GitHubClient } from '../adapters/github/api.js';
import {
  inspectRemoteProblemFolder,
  readBranchFiles,
  ownedFoldersInDirectory,
  readSyncRecord,
  recordSyncedSolve,
  writeSyncRecord,
} from '../adapters/github/reconcile.js';
import type { HackerRankClient } from '../adapters/hackerrank/client.js';
import { evaluateAssessmentGuard } from '../adapters/hackerrank/guard.js';
import { listAcceptedHistory } from '../adapters/hackerrank/history.js';
import { normalizeChallenge, normalizeSubmission } from '../adapters/hackerrank/normalize.js';
import { computeSolutionHash } from '../core/hash.js';
import {
  MAX_IMPORT_BATCH_SIZE,
  planBulkImport,
  type PlannedImportItem,
  type RejectedImportItem,
} from '../core/import-planner.js';
import { formatCommitMessage, renderReadme, shouldIncludeStatement } from '../core/readme.js';
import { normalizeDifficulty, type Difficulty } from '../shared/domain.js';
import { ErrorCode } from '../shared/errors.js';
import type { Logger } from '../shared/logger.js';
import type {
  BadgePort,
  ClockPort,
  Committer,
  NotificationsPort,
  StoragePort,
} from '../shared/ports.js';
import { getAuthState } from './auth-flow.js';
import { getSettingsFromStorage } from './router.js';

export const IMPORT_STORAGE_KEY = 'import';
export const BULK_IMPORT_NOTIFICATION_ID = 'hackersync:bulk-import';

export const PlannedImportItemSchema = z
  .object({
    submissionId: z.number().int().positive(),
    contestSlug: z.string().min(1),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
    rawSlug: z.string().min(1),
    folder: z.string().min(1),
    solutionPath: z.string().min(1),
    readmePath: z.string().min(1),
    title: z.string().min(1),
    languageId: z.string().min(1),
    languageExt: z.string().min(1),
    languageLabel: z.string().min(1),
    submittedAtMs: z.number().int().nonnegative(),
  })
  .strict();

export const FailedImportItemSchema = z
  .object({
    submissionId: z.number().int().positive(),
    slug: z.string().min(1),
    title: z.string().min(1),
    languageId: z.string().min(1),
    errorCode: z.nativeEnum(ErrorCode),
    message: z.string().max(500),
  })
  .strict();

export const BulkImportStateSchema = z
  .object({
    state: z.enum([
      'idle',
      'scanning',
      'ready',
      'running',
      'paused',
      'completed',
      'cancelled',
      'error',
    ]),
    checking: z.number().optional(),
    scanned: z.number().optional(),
    scanTotal: z.number().optional(),
    scanId: z.number().optional(),
    solved: z.number().optional(),
    syncedItems: z.array(PlannedImportItemSchema).optional(),
    mode: z.enum(['single', 'sequential', 'bulk']).optional(),
    message: z.string().optional(),
    started: z.number().optional(),
    retryAt: z.number().optional(),
    attempts: z.number().optional(),
    receipts: z
      .array(
        z.object({
          id: z.number(),
          at: z.number(),
          sha: z.string(),
          message: z.string(),
          difficulty: z.string().optional(),
        })
      )
      .optional(),
    cursor: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    items: z.array(PlannedImportItemSchema),
    failed: z.array(FailedImportItemSchema),
    lastError: z.string().max(500).optional(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export type BulkImportState = z.infer<typeof BulkImportStateSchema>;

export interface BulkImportDeps {
  readonly storage: StoragePort;
  readonly notifications: NotificationsPort;
  readonly badge: BadgePort;
  readonly clock: ClockPort;
  readonly logger: Logger;
  readonly createHackerRankClient: () => HackerRankClient;
  readonly createGitHubClients: (onRateLimit: (delay: number) => void) => Promise<{
    readonly client: GitHubClient;
    readonly committer: Committer;
  } | null>;
}

export interface BulkImportRunOptions {
  readonly ids?: number[] | undefined;
  readonly scanId?: number | undefined;
  readonly mode?: 'single' | 'bulk' | 'sequential' | undefined;
  readonly message?: string | undefined;
  readonly automatic?: boolean;
  readonly batchSize?: number | undefined;
  readonly maxBatches?: number | undefined;
  readonly throttleMs?: number | undefined;
  readonly wait?: ((ms: number) => Promise<void>) | undefined;
}

export interface BulkImportExecutor {
  getState(): Promise<BulkImportState>;
  scan(): Promise<BulkImportState>;
  run(options?: BulkImportRunOptions): Promise<BulkImportState>;
  pause(): Promise<BulkImportState>;
  cancel(): Promise<BulkImportState>;
  retryFailedItem(submissionId: number): Promise<BulkImportState>;
}

function defaultImportState(nowMs: number): BulkImportState {
  return {
    state: 'idle',
    cursor: 0,
    total: 0,
    done: 0,
    skipped: 0,
    items: [],
    failed: [],
    updatedAt: nowMs,
  };
}

export async function readBulkImportState(
  storage: StoragePort,
  nowMs: number
): Promise<BulkImportState> {
  const raw = await storage.get([IMPORT_STORAGE_KEY]);
  const parsed = BulkImportStateSchema.safeParse(raw[IMPORT_STORAGE_KEY]);
  if (parsed.success) {
    return parsed.data;
  }
  return defaultImportState(nowMs);
}

async function writeBulkImportState(storage: StoragePort, state: BulkImportState): Promise<void> {
  await storage.set({ [IMPORT_STORAGE_KEY]: state });
}

export function createBulkImportExecutor(deps: BulkImportDeps): BulkImportExecutor {
  async function save(state: BulkImportState): Promise<BulkImportState> {
    if (state.started === undefined || !['completed', 'cancelled', 'error'].includes(state.state)) {
      await writeBulkImportState(deps.storage, state);
      return state;
    }
    const { repo } = await getSettingsFromStorage(deps.storage);
    const raw = (await deps.storage.get('importHistory')).importHistory;
    const history = Array.isArray(raw) ? raw : [];
    const receipts = new Map(state.receipts?.map((r) => [r.id, r]));
    const entry = {
      started: state.started,
      at: state.updatedAt,
      repo,
      mode: state.mode ?? 'bulk',
      status: state.state,
      done: state.done,
      failed: state.failed.length,
      items: state.items.map((item) => ({
        title: item.title,
        language: item.languageLabel,
        submitted: item.submittedAtMs,
        ...receipts.get(item.submissionId),
        error: state.failed.find((f) => f.submissionId === item.submissionId)?.errorCode,
      })),
    };
    await deps.storage.set({
      import: state,
      importHistory: [entry, ...history.filter((e) => e?.started !== entry.started)].slice(0, 200),
    });
    return state;
  }

  async function defer(state: BulkImportState, code: ErrorCode, delay = 0) {
    const latest = await readBulkImportState(deps.storage, deps.clock.now());
    if (latest.state !== 'running') return latest;
    const attempts = (state.attempts ?? 0) + 1;
    const canRetry =
      code === ErrorCode.RATE_LIMITED ||
      ((code === ErrorCode.NETWORK || code === ErrorCode.REF_CONFLICT) && attempts <= 4);
    return save({
      ...state,
      attempts,
      state: canRetry ? 'running' : 'error',
      lastError: code,
      retryAt: canRetry
        ? deps.clock.now() +
          Math.max(
            delay,
            code === ErrorCode.RATE_LIMITED ? 60000 : 0,
            Math.min(60000, 2000 * 2 ** attempts)
          )
        : undefined,
      updatedAt: deps.clock.now(),
    });
  }

  async function prepareItemFiles(
    item: PlannedImportItem,
    hrClient: HackerRankClient,
    options: {
      readonly otherSolutions: readonly { fileName: string; languageLabel: string }[];
      readonly assessmentGuard: boolean;
      readonly includeReadme: boolean;
      readonly includeStatement: 'auto' | 'always' | 'never';
      readonly isPrivateRepo: boolean;
    }
  ): Promise<
    | {
        readonly ok: true;
        readonly files: Array<{ path: string; content: string }>;
        readonly hash: string;
        readonly difficulty: Difficulty | undefined;
        readonly item: PlannedImportItem;
      }
    | {
        readonly ok: false;
        readonly retryAfterMs?: number | undefined;
        readonly failure: RejectedImportItem;
      }
  > {
    const subRes = await hrClient.getSubmission({
      contestSlug: item.contestSlug,
      slug: item.rawSlug,
      submissionId: item.submissionId,
    });
    if (!subRes.ok) {
      return {
        retryAfterMs: subRes.error.retryAfterMs,
        ok: false,
        failure: {
          submissionId: item.submissionId,
          slug: item.rawSlug,
          title: item.title,
          languageId: item.languageId,
          errorCode: subRes.error.code,
          message: subRes.error.message,
        },
      };
    }

    const guard = evaluateAssessmentGuard({
      submission: subRes.value,
      assessmentGuardEnabled: options.assessmentGuard,
    });
    if (!guard.ok) {
      return {
        ok: false,
        failure: {
          submissionId: item.submissionId,
          slug: item.rawSlug,
          title: item.title,
          languageId: item.languageId,
          errorCode: guard.error.code,
          message: guard.error.reason,
        },
      };
    }

    const normRes = normalizeSubmission(subRes.value);
    if (!normRes.ok) {
      return {
        ok: false,
        failure: {
          submissionId: item.submissionId,
          slug: item.rawSlug,
          title: item.title,
          languageId: item.languageId,
          errorCode: normRes.error,
          message: 'Failed to normalize submission',
        },
      };
    }

    const normalized = normRes.value;
    if (
      !normalized.solved ||
      normalized.submissionId !== item.submissionId ||
      normalized.slug !== item.rawSlug ||
      normalized.languageId !== item.languageId ||
      normalized.contestSlug !== item.contestSlug
    ) {
      return {
        ok: false,
        failure: {
          submissionId: item.submissionId,
          slug: item.rawSlug,
          title: item.title,
          languageId: item.languageId,
          errorCode: ErrorCode.VALIDATION_FAILED,
          message: 'Submission no longer matches the accepted practice result.',
        },
      };
    }
    const hash = computeSolutionHash({
      code: normalized.code,
      language: normalized.languageId,
      slug: normalized.slug,
      templateVersion: 1,
    });

    const files: Array<{ path: string; content: string }> = [
      { path: item.solutionPath, content: normalized.code },
    ];

    let difficulty: string | null = item.difficulty ?? null;
    let statementHtml: string | null = null;
    let domain: string | null = normalized.domain;
    const includeStatement =
      options.includeReadme &&
      shouldIncludeStatement(options.includeStatement, options.isPrivateRepo);
    if (options.assessmentGuard || includeStatement) {
      const chRes = await hrClient.getChallenge(item.contestSlug, item.rawSlug);
      if (!chRes.ok && (options.assessmentGuard || chRes.error.code === ErrorCode.RATE_LIMITED))
        return {
          ok: false,
          retryAfterMs: chRes.error.retryAfterMs,
          failure: {
            submissionId: item.submissionId,
            slug: item.rawSlug,
            title: item.title,
            languageId: item.languageId,
            errorCode: chRes.error.code,
            message: chRes.error.message,
          },
        };
      if (chRes.ok) {
        const decision = evaluateAssessmentGuard({
          submission: subRes.value,
          challenge: chRes.value,
          assessmentGuardEnabled: options.assessmentGuard,
        });
        if (
          !decision.ok ||
          chRes.value.slug !== item.rawSlug ||
          chRes.value.contest_slug !== item.contestSlug
        ) {
          return {
            ok: false,
            failure: {
              submissionId: item.submissionId,
              slug: item.rawSlug,
              title: item.title,
              languageId: item.languageId,
              errorCode: decision.ok ? ErrorCode.VALIDATION_FAILED : decision.error.code,
              message: decision.ok ? 'Challenge does not match submission.' : decision.error.reason,
            },
          };
        }
        const normCh = normalizeChallenge(chRes.value);
        if (normCh.ok) {
          if (includeStatement) statementHtml = normCh.value.statementHtml;
          difficulty = normCh.value.difficulty;
          domain = normCh.value.domain ?? domain;
        }
      }
    }

    if (options.includeReadme) {
      const readme = renderReadme({
        title: normalized.title || item.title,
        difficulty,
        domain,
        url: `https://www.hackerrank.com/challenges/${encodeURIComponent(item.rawSlug)}/problem`,
        lastSolvedDate: new Date(normalized.submittedAtMs).toISOString().slice(0, 10),
        solutions: [
          ...options.otherSolutions,
          {
            fileName: `Solution.${item.languageExt}`,
            languageLabel: normalized.languageLabel,
          },
        ],
        statementHtml,
        includeStatement: options.includeStatement,
        isPrivateRepo: options.isPrivateRepo,
      });
      files.push({ path: item.readmePath, content: readme });
    }

    return { ok: true, files, hash, difficulty: normalizeDifficulty(difficulty), item };
  }

  return {
    async getState(): Promise<BulkImportState> {
      return readBulkImportState(deps.storage, deps.clock.now());
    },

    async scan(): Promise<BulkImportState> {
      const settings = await getSettingsFromStorage(deps.storage);
      const prior = await readBulkImportState(deps.storage, deps.clock.now());
      if (prior.state === 'running' || prior.state === 'paused') return prior;
      const scanning: BulkImportState = {
        ...defaultImportState(deps.clock.now()),
        state: 'scanning',
        scanId: deps.clock.now(),
        scanned: 0,
      };
      await writeBulkImportState(deps.storage, scanning);

      const hrClient = deps.createHackerRankClient();
      let retry = 0;
      const historyRes = await listAcceptedHistory(hrClient, {
        onRateLimit: (ms) => {
          retry = ms;
        },
        assessmentGuardEnabled: true,
        progress: async (scanned, scanTotal) => {
          if ((await readBulkImportState(deps.storage, deps.clock.now())).state !== 'scanning')
            return false;
          scanning.scanned = scanned;
          scanning.scanTotal = scanTotal;
          await save(scanning);
          return true;
        },
      });
      const latest = await readBulkImportState(deps.storage, deps.clock.now());
      if (latest.state !== 'scanning') return latest;
      if (!historyRes.ok) {
        if (retry) return save({ ...scanning, retryAt: deps.clock.now() + Math.max(1000, retry) });
        const errState: BulkImportState = {
          ...scanning,
          state: 'error',
          lastError: `History scan failed (${historyRes.error})`,
          updatedAt: deps.clock.now(),
        };
        await writeBulkImportState(deps.storage, errState);
        return errState;
      }

      const synced = await readSyncRecord(deps.storage);
      const inputs = {
        candidates: historyRes.value.candidates,
        synced,
        nameDir: settings.nameDir,
        skipLanguages: settings.skipLanguages,
      };
      let plan = planBulkImport(inputs);
      if (plan.syncedItems.length) {
        const clients = await deps.createGitHubClients((ms) => {
          retry = ms;
        });
        const files =
          clients && settings.repo ? await readBranchFiles(clients.client, settings.repo) : null;
        const current = await readBulkImportState(deps.storage, deps.clock.now());
        if (current.state !== 'scanning' || current.scanId !== scanning.scanId) return current;
        if (!files?.ok) {
          if (retry || files?.error.code === ErrorCode.RATE_LIMITED)
            return save({ ...scanning, retryAt: deps.clock.now() + (retry || 60000) });
          return save({
            ...scanning,
            state: 'error',
            lastError:
              'Could not verify the linked GitHub branch. Check repository access and scan again.',
          });
        }
        plan = planBulkImport({ ...inputs, branchFiles: files.value });
      }

      const groups = new Map<string, PlannedImportItem[]>();
      for (const item of plan.toImport) {
        const group = groups.get(item.rawSlug) ?? [];
        group.push(item);
        groups.set(item.rawSlug, group);
      }
      const levels = new Map(
        Object.values(synced.solves).map((s) => [s.path.split('/').at(-2), s.difficulty])
      );
      scanning.solved = new Set(historyRes.value.candidates.map((i) => i.slug)).size;
      scanning.checking = 0;
      await save(scanning);
      for (const group of groups.values()) {
        const item = group[0]!;
        if (!levels.get(item.folder)) {
          const detail = await hrClient.getChallengeRest(item.contestSlug, item.rawSlug);
          const current = await readBulkImportState(deps.storage, deps.clock.now());
          if (current.state !== 'scanning') return current;
          if (detail.ok) levels.set(item.folder, normalizeDifficulty(detail.value.difficulty_name));
          else if (detail.error.code === ErrorCode.RATE_LIMITED) {
            scanning.retryAt = deps.clock.now() + (detail.error.retryAfterMs ?? 60000);
            break;
          }
        }
        scanning.checking++;
        if (scanning.checking % 5 === 0) await save(scanning);
      }
      const withLevel = (item: PlannedImportItem) => ({
        ...item,
        difficulty: levels.get(item.folder),
      });
      const beforeReady = await readBulkImportState(deps.storage, deps.clock.now());
      if (beforeReady.state !== 'scanning') return beforeReady;
      const readyState: BulkImportState = {
        ...scanning,
        syncedItems: plan.syncedItems.map(withLevel),
        solved: new Set(historyRes.value.candidates.map((i) => i.slug)).size,
        state: plan.toImport.length === 0 ? 'completed' : 'ready',
        cursor: 0,
        total: plan.toImport.length,
        done: 0,
        skipped: plan.alreadySyncedCount + historyRes.value.skippedAssessmentCount,
        items: [...groups.values()].flat().map(withLevel),
        failed: plan.rejected,
        updatedAt: deps.clock.now(),
      };
      await writeBulkImportState(deps.storage, readyState);
      return readyState;
    },

    async run(options: BulkImportRunOptions = {}): Promise<BulkImportState> {
      const settings = await getSettingsFromStorage(deps.storage);
      if (!settings.repo) {
        const cur = await readBulkImportState(deps.storage, deps.clock.now());
        const errState: BulkImportState = {
          ...cur,
          state: cur.started === undefined ? 'ready' : 'error',
          lastError: ErrorCode.REPO_MISSING,
          updatedAt: deps.clock.now(),
        };
        await writeBulkImportState(deps.storage, errState);
        return errState;
      }

      const auth = await getAuthState(deps.storage);
      let githubDelay = 0;
      const ghClients = await deps.createGitHubClients((ms) => {
        githubDelay = ms;
      });
      if (!auth?.token || !ghClients) {
        const cur = await readBulkImportState(deps.storage, deps.clock.now());
        const errState: BulkImportState = {
          ...cur,
          state: cur.started === undefined ? 'ready' : 'error',
          lastError: ErrorCode.NEEDS_AUTH,
          updatedAt: deps.clock.now(),
        };
        await writeBulkImportState(deps.storage, errState);
        return errState;
      }

      const hrClient = deps.createHackerRankClient();
      const batchSize = Math.min(
        MAX_IMPORT_BATCH_SIZE,
        Math.max(1, options.batchSize ?? MAX_IMPORT_BATCH_SIZE)
      );
      const maxBatches = options.maxBatches ?? Number.POSITIVE_INFINITY;
      const throttleMs = options.throttleMs ?? 0;

      let state = await readBulkImportState(deps.storage, deps.clock.now());
      if (!['ready', 'paused', 'running', 'error'].includes(state.state)) {
        return state;
      }

      if (options.scanId !== undefined && state.scanId !== options.scanId) return state;
      if (options.ids) {
        if (state.state !== 'ready') return state;
        const ids = new Set(options.ids);
        const items = state.items.filter((i) => ids.has(i.submissionId));
        if (!items.length || items.length !== ids.size) return state;
        state = {
          ...state,
          items,
          total: items.length,
          mode: options.mode ?? 'sequential',
          message: options.message,
          skipped: 0,
          failed: [],
          syncedItems: undefined,
        };
      }
      if (!state.items.length) return state;
      if (state.retryAt && state.retryAt > deps.clock.now())
        return save({ ...state, state: 'running', started: state.started ?? deps.clock.now() });
      state = {
        ...state,
        started: state.started ?? deps.clock.now(),
        state: 'running',
        lastError: undefined,
        retryAt: undefined,
        updatedAt: deps.clock.now(),
      };
      await writeBulkImportState(deps.storage, state);
      await deps.badge.setColor('#2563eb');
      await deps.badge.setText('...');

      let batchesProcessed = 0;

      while (state.cursor < state.items.length && batchesProcessed < maxBatches) {
        // Check live state for pause/cancel between batches
        const latest = await readBulkImportState(deps.storage, deps.clock.now());
        if (latest.state !== 'running') {
          return latest;
        }

        const limit = state.mode === 'bulk' ? MAX_IMPORT_BATCH_SIZE : state.mode ? 1 : batchSize;
        const directory = state.items[state.cursor]!.solutionPath.split('/').slice(0, -2).join('/');
        const problems = new Set<string>();
        let batchEnd = state.cursor;
        while (batchEnd < state.items.length) {
          const next = state.items[batchEnd]!;
          if (
            next.solutionPath.split('/').slice(0, -2).join('/') !== directory ||
            (!problems.has(next.rawSlug) && problems.size >= limit)
          )
            break;
          problems.add(next.rawSlug);
          batchEnd++;
        }
        const slice = state.items.slice(state.cursor, batchEnd);

        const preparedFiles: Array<{ path: string; content: string }> = [];
        const preparedMeta: Array<{
          item: PlannedImportItem;
          hash: string;
          difficulty: Difficulty | undefined;
        }> = [];
        const batchFailures: RejectedImportItem[] = [];

        const synced = await readSyncRecord(deps.storage);
        const ownedFolders = ownedFoldersInDirectory(synced, directory);
        const inspections = new Map<
          string,
          import('../adapters/github/reconcile.js').RemoteFolderInspection
        >();
        for (const item of slice) {
          if (preparedMeta.length || batchFailures.length) {
            const live = await readBulkImportState(deps.storage, deps.clock.now());
            if (live.state !== 'running') return live;
          }
          if (!inspections.has(item.folder)) {
            let delay = 0;
            const remote = await inspectRemoteProblemFolder(ghClients.client, {
              owner: settings.repo.owner,
              repo: settings.repo.name,
              branch: settings.repo.branch,
              knownOwned: ownedFolders.has(item.folder),
              folderRelPath: item.readmePath.slice(0, -10),
              problemUrl:
                'https://www.hackerrank.com/challenges/' +
                encodeURIComponent(item.rawSlug) +
                '/problem',
              onRateLimit: (ms) => {
                delay = ms;
              },
            });
            if (!remote.ok) {
              if (remote.error !== ErrorCode.COLLISION_UNOWNED_PATH)
                return defer(state, remote.error, Math.max(delay, githubDelay));
              batchFailures.push({
                submissionId: item.submissionId,
                slug: item.rawSlug,
                title: item.title,
                languageId: item.languageId,
                errorCode: remote.error,
                message: 'Existing folder is not owned by HackerSync.',
              });
              continue;
            }
            inspections.set(item.folder, remote.value);
          }
          const siblings = new Map(
            inspections.get(item.folder)!.existingSolutions.map((e) => [e.fileName, e])
          );
          for (const meta of preparedMeta.filter((m) => m.item.folder === item.folder)) {
            const fileName = 'Solution.' + meta.item.languageExt;
            siblings.set(fileName, { fileName, languageLabel: meta.item.languageLabel });
          }
          siblings.delete('Solution.' + item.languageExt);
          const prep = await prepareItemFiles(item, hrClient, {
            otherSolutions: [...siblings.values()],
            assessmentGuard: true,
            includeReadme: settings.includeReadme,
            includeStatement: settings.includeStatement,
            isPrivateRepo: settings.repo.private,
          });
          if (!prep.ok) {
            if (
              prep.failure.errorCode === ErrorCode.RATE_LIMITED ||
              prep.failure.errorCode === ErrorCode.NEEDS_HR_LOGIN ||
              (options.automatic &&
                prep.failure.errorCode === ErrorCode.NETWORK &&
                (state.attempts ?? 0) < 3)
            )
              return defer(state, prep.failure.errorCode, prep.retryAfterMs);
            batchFailures.push(prep.failure);
          } else {
            const duplicate = preparedFiles.findIndex((f) => f.path === item.readmePath);
            if (duplicate >= 0) preparedFiles.splice(duplicate, 1);
            preparedFiles.push(...prep.files);
            preparedMeta.push({ item: prep.item, hash: prep.hash, difficulty: prep.difficulty });
          }
        }

        const beforeCommit = await readBulkImportState(deps.storage, deps.clock.now());
        if (beforeCommit.state !== 'running') return beforeCommit;

        if (preparedFiles.length > 0) {
          const first = preparedMeta[0]!.item;
          const count = new Set(preparedMeta.map((m) => m.item.rawSlug)).size;
          const message =
            state.message ??
            (state.mode === 'bulk' || count > 1
              ? 'Import: ' + count + ' HackerRank ' + (count === 1 ? 'problem' : 'problems')
              : formatCommitMessage({
                  isUpdate: preparedMeta.some(
                    (m) =>
                      inspections.get(m.item.folder)?.remoteBlobs['Solution.' + m.item.languageExt]
                  ),
                  title: first.title,
                  slug: first.rawSlug,
                  languageLabel: preparedMeta.map((m) => m.item.languageLabel).join(', '),
                  template: settings.commitTemplate,
                }));
          const commitRes = await ghClients.committer.commit({
            owner: settings.repo.owner,
            repo: settings.repo.name,
            branch: settings.repo.branch,
            files: preparedFiles,
            message,
            nameDir: directory,
            ownedFolders,
          });

          if (!commitRes.ok) return defer(state, commitRes.error, githubDelay);
          let updatedSynced = await readSyncRecord(deps.storage);
          const receipts = [...(state.receipts ?? [])];
          const noop = commitRes.value.status === 'noop';
          const commitSha = commitRes.value.commitSha ?? 'tree-noop';
          const commitUrl =
            commitRes.value.url ??
            `https://github.com/${settings.repo.owner}/${settings.repo.name}`;

          for (const meta of preparedMeta) {
            receipts.push({
              id: meta.item.submissionId,
              sha: noop ? '' : commitSha,
              at: deps.clock.now(),
              message,
              difficulty: meta.difficulty,
            });
            updatedSynced = recordSyncedSolve(updatedSynced, {
              rawSlug: meta.item.rawSlug,
              folder: meta.item.folder,
              languageId: meta.item.languageId,
              solve: {
                hash: meta.hash,
                submissionId: meta.item.submissionId,
                submittedAtMs: meta.item.submittedAtMs,
                imported: !Object.hasOwn(synced.slugFolders, meta.item.rawSlug),
                commitSha,
                commitUrl,
                path: meta.item.solutionPath,
                difficulty: meta.difficulty,
                at: deps.clock.now(),
              },
            });
          }
          state = {
            ...state,
            receipts,
            skipped: state.skipped + (noop ? preparedMeta.length : 0),
            done: state.done + (noop ? 0 : preparedMeta.length),
          };
          await writeSyncRecord(deps.storage, updatedSynced);
        }

        // Deduplicate failed list by submissionId
        const failedMap = new Map(state.failed.map((f) => [f.submissionId, f]));
        for (const f of batchFailures) {
          failedMap.set(f.submissionId, f);
        }

        const afterCommit = await readBulkImportState(deps.storage, deps.clock.now());
        const interrupted = afterCommit.state === 'paused' || afterCommit.state === 'cancelled';
        state = {
          ...state,
          cursor: batchEnd,
          attempts: 0,
          failed: [...failedMap.values()],
          state:
            afterCommit.state === 'cancelled'
              ? 'cancelled'
              : batchEnd >= state.items.length
                ? 'completed'
                : afterCommit.state === 'paused'
                  ? 'paused'
                  : 'running',
          updatedAt: deps.clock.now(),
        };
        await save(state);
        batchesProcessed += 1;
        if (interrupted && state.state !== 'completed') return state;

        if (throttleMs > 0 && options.wait && state.cursor < state.items.length) {
          await options.wait(throttleMs);
        }
      }

      if (state.state === 'completed') {
        await deps.badge.setColor('#16a34a');
        await deps.badge.setText('✓');
        await deps.notifications.show(
          BULK_IMPORT_NOTIFICATION_ID,
          'HackerSync: Import complete',
          `Imported ${state.done} solution(s)${state.failed.length > 0 ? `, ${state.failed.length} failed` : ''}.`
        );
      }

      return state;
    },

    async pause(): Promise<BulkImportState> {
      const cur = await readBulkImportState(deps.storage, deps.clock.now());
      if (cur.state !== 'running') return cur;
      const next: BulkImportState = {
        ...cur,
        state: 'paused',
        updatedAt: deps.clock.now(),
      };
      await writeBulkImportState(deps.storage, next);
      return next;
    },

    async cancel(): Promise<BulkImportState> {
      const cur = await readBulkImportState(deps.storage, deps.clock.now());
      if (!['ready', 'scanning', 'error', 'running', 'paused'].includes(cur.state)) return cur;
      const next: BulkImportState = {
        ...cur,
        state: 'cancelled',
        updatedAt: deps.clock.now(),
      };
      await save(next);
      return next;
    },

    async retryFailedItem(submissionId: number): Promise<BulkImportState> {
      const cur = await readBulkImportState(deps.storage, deps.clock.now());
      const index = cur.items.findIndex((i) => i.submissionId === submissionId);
      if (
        cur.state !== 'completed' ||
        index < 0 ||
        !cur.failed.some((f) => f.submissionId === submissionId)
      )
        return cur;
      const items = cur.items.filter((i) => i.submissionId !== submissionId);
      items.push(cur.items[index]!);
      await save({
        ...cur,
        state: 'paused',
        items,
        cursor: items.length - 1,
        failed: cur.failed.filter((f) => f.submissionId !== submissionId),
      });
      return this.run();
    },
  };
}
