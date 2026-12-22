/**
 * src/background/bulk-import.ts
 *
 * Throttled, resumable Bulk Import executor with pause/cancel, batching (<=25 problems/commit),
 * cursor persistence, and per-item failure retry (P6-T3, PLAN §5, QUALITY §2).
 */

import '../shared/zod-config.ts';
import { z } from 'zod';
import type { GitHubClient } from '../adapters/github/api.js';
import {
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
import { renderReadme, shouldIncludeStatement } from '../core/readme.js';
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
  readonly createGitHubClients: () => Promise<{
    readonly client: GitHubClient;
    readonly committer: Committer;
  } | null>;
}

export interface BulkImportRunOptions {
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
  async function prepareItemFiles(
    item: PlannedImportItem,
    hrClient: HackerRankClient,
    options: {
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
    | { readonly ok: false; readonly failure: RejectedImportItem }
  > {
    const subRes = await hrClient.getSubmission({
      contestSlug: item.contestSlug,
      slug: item.rawSlug,
      submissionId: item.submissionId,
    });
    if (!subRes.ok) {
      return {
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
    const hash = computeSolutionHash({
      code: normalized.code,
      language: normalized.languageId,
      slug: normalized.slug,
      templateVersion: 1,
    });

    const files: Array<{ path: string; content: string }> = [
      { path: item.solutionPath, content: normalized.code },
    ];

    let difficulty: string | null = null;
    if (options.includeReadme) {
      let statementHtml: string | null = null;
      let domain: string | null = normalized.domain;

      if (shouldIncludeStatement(options.includeStatement, options.isPrivateRepo)) {
        const chRes = await hrClient.getChallenge(item.contestSlug, item.rawSlug);
        if (chRes.ok) {
          const normCh = normalizeChallenge(chRes.value);
          if (normCh.ok) {
            statementHtml = normCh.value.statementHtml;
            difficulty = normCh.value.difficulty;
            domain = normCh.value.domain ?? domain;
          }
        }
      }

      const readme = renderReadme({
        title: normalized.title || item.title,
        difficulty,
        domain,
        url: `https://www.hackerrank.com/challenges/${encodeURIComponent(item.rawSlug)}/problem`,
        lastSolvedDate: new Date(normalized.submittedAtMs).toISOString().slice(0, 10),
        solutions: [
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
      const scanning: BulkImportState = {
        ...defaultImportState(deps.clock.now()),
        state: 'scanning',
      };
      await writeBulkImportState(deps.storage, scanning);

      const hrClient = deps.createHackerRankClient();
      const historyRes = await listAcceptedHistory(hrClient, {
        assessmentGuardEnabled: settings.assessmentGuard,
      });
      if (!historyRes.ok) {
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
      const plan = planBulkImport({
        candidates: historyRes.value.candidates,
        synced,
        nameDir: settings.nameDir,
        skipLanguages: settings.skipLanguages,
      });

      const readyState: BulkImportState = {
        state: plan.toImport.length === 0 ? 'completed' : 'ready',
        cursor: 0,
        total: plan.toImport.length,
        done: 0,
        skipped: plan.alreadySyncedCount + historyRes.value.skippedAssessmentCount,
        items: plan.toImport,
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
          state: 'error',
          lastError: ErrorCode.REPO_MISSING,
          updatedAt: deps.clock.now(),
        };
        await writeBulkImportState(deps.storage, errState);
        return errState;
      }

      const auth = await getAuthState(deps.storage);
      const ghClients = await deps.createGitHubClients();
      if (!auth?.token || !ghClients) {
        const cur = await readBulkImportState(deps.storage, deps.clock.now());
        const errState: BulkImportState = {
          ...cur,
          state: 'error',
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

      state = { ...state, state: 'running', lastError: undefined, updatedAt: deps.clock.now() };
      await writeBulkImportState(deps.storage, state);
      await deps.badge.setColor('#2563eb');
      await deps.badge.setText('...');

      let batchesProcessed = 0;

      while (state.cursor < state.items.length && batchesProcessed < maxBatches) {
        // Check live state for pause/cancel between batches
        const latest = await readBulkImportState(deps.storage, deps.clock.now());
        if (latest.state === 'paused' || latest.state === 'cancelled') {
          return latest;
        }

        const batchEnd = Math.min(state.items.length, state.cursor + batchSize);
        const slice = state.items.slice(state.cursor, batchEnd);

        const preparedFiles: Array<{ path: string; content: string }> = [];
        const preparedMeta: Array<{
          item: PlannedImportItem;
          hash: string;
          difficulty: Difficulty | undefined;
        }> = [];
        const batchFailures: RejectedImportItem[] = [];

        for (const item of slice) {
          const prep = await prepareItemFiles(item, hrClient, {
            assessmentGuard: settings.assessmentGuard,
            includeReadme: settings.includeReadme,
            includeStatement: settings.includeStatement,
            isPrivateRepo: settings.repo.private,
          });
          if (!prep.ok) {
            batchFailures.push(prep.failure);
          } else {
            preparedFiles.push(...prep.files);
            preparedMeta.push({ item: prep.item, hash: prep.hash, difficulty: prep.difficulty });
          }
        }

        const beforeCommit = await readBulkImportState(deps.storage, deps.clock.now());
        if (beforeCommit.state === 'paused' || beforeCommit.state === 'cancelled')
          return beforeCommit;

        if (preparedFiles.length > 0) {
          const currentSynced = await readSyncRecord(deps.storage);
          const ownedFolders = ownedFoldersInDirectory(currentSynced, settings.nameDir);
          const commitRes = await ghClients.committer.commit({
            owner: settings.repo.owner,
            repo: settings.repo.name,
            branch: settings.repo.branch,
            files: preparedFiles,
            message: `Bulk import: ${preparedMeta.length} solution(s)`,
            nameDir: settings.nameDir,
            ownedFolders,
          });

          if (!commitRes.ok) {
            const errState: BulkImportState = {
              ...state,
              state: 'error',
              lastError: commitRes.error,
              updatedAt: deps.clock.now(),
            };
            await writeBulkImportState(deps.storage, errState);
            return errState;
          }

          let updatedSynced = currentSynced;
          const commitSha = commitRes.value.commitSha ?? 'tree-noop';
          const commitUrl =
            commitRes.value.url ??
            `https://github.com/${settings.repo.owner}/${settings.repo.name}`;

          for (const meta of preparedMeta) {
            updatedSynced = recordSyncedSolve(updatedSynced, {
              rawSlug: meta.item.rawSlug,
              folder: meta.item.folder,
              languageId: meta.item.languageId,
              solve: {
                hash: meta.hash,
                commitSha,
                commitUrl,
                path: meta.item.solutionPath,
                difficulty: meta.difficulty,
                at: deps.clock.now(),
              },
            });
          }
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
          done: state.done + preparedMeta.length,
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
        await writeBulkImportState(deps.storage, state);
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
          'HackerSync: Bulk Import Complete',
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
      if (!['ready', 'running', 'paused'].includes(cur.state)) return cur;
      const next: BulkImportState = {
        ...cur,
        state: 'cancelled',
        updatedAt: deps.clock.now(),
      };
      await writeBulkImportState(deps.storage, next);
      return next;
    },

    async retryFailedItem(submissionId: number): Promise<BulkImportState> {
      const settings = await getSettingsFromStorage(deps.storage);
      const ghClients = await deps.createGitHubClients();
      if (!settings.repo || !ghClients) {
        return readBulkImportState(deps.storage, deps.clock.now());
      }

      const cur = await readBulkImportState(deps.storage, deps.clock.now());
      const item = cur.items.find((i) => i.submissionId === submissionId);
      if (!item) {
        return cur;
      }

      const hrClient = deps.createHackerRankClient();
      const prep = await prepareItemFiles(item, hrClient, {
        assessmentGuard: settings.assessmentGuard,
        includeReadme: settings.includeReadme,
        includeStatement: settings.includeStatement,
        isPrivateRepo: settings.repo.private,
      });
      if (!prep.ok) {
        const updatedFailed = cur.failed.map((f) =>
          f.submissionId === submissionId ? prep.failure : f
        );
        const next = { ...cur, failed: updatedFailed, updatedAt: deps.clock.now() };
        await writeBulkImportState(deps.storage, next);
        return next;
      }

      const currentSynced = await readSyncRecord(deps.storage);
      const commitRes = await ghClients.committer.commit({
        owner: settings.repo.owner,
        repo: settings.repo.name,
        branch: settings.repo.branch,
        files: prep.files,
        message: `Add: ${item.title} [${item.languageLabel}]`,
        nameDir: settings.nameDir,
        ownedFolders: ownedFoldersInDirectory(currentSynced, settings.nameDir),
      });

      if (!commitRes.ok) {
        return cur;
      }

      const updatedSynced = recordSyncedSolve(currentSynced, {
        rawSlug: item.rawSlug,
        folder: item.folder,
        languageId: item.languageId,
        solve: {
          hash: prep.hash,
          commitSha: commitRes.value.commitSha ?? 'tree-noop',
          commitUrl:
            commitRes.value.url ??
            `https://github.com/${settings.repo.owner}/${settings.repo.name}`,
          path: item.solutionPath,
          difficulty: prep.difficulty,
          at: deps.clock.now(),
        },
      });
      await writeSyncRecord(deps.storage, updatedSynced);

      const next: BulkImportState = {
        ...cur,
        done: cur.done + 1,
        failed: cur.failed.filter((f) => f.submissionId !== submissionId),
        updatedAt: deps.clock.now(),
      };
      await writeBulkImportState(deps.storage, next);
      return next;
    },
  };
}
