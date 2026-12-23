/**
 * src/core/import-planner.ts
 *
 * Pure Bulk Import planner.
 * Deduplicates against SyncRecord, validates paths & slug collisions, and chunks into <= 10 problem batches.
 */

import type { NormalizedSubmissionSummary, SyncRecord } from '../shared/domain.js';
import { ErrorCode } from '../shared/errors.js';
import { buildPaths, detectSlugCollision } from './pathing.js';

export const MAX_IMPORT_BATCH_SIZE = 10;

export interface PlannedImportItem {
  readonly submissionId: number;
  readonly contestSlug: string;
  readonly difficulty?: import('../shared/domain.js').Difficulty | undefined;
  readonly rawSlug: string;
  readonly folder: string;
  readonly solutionPath: string;
  readonly readmePath: string;
  readonly title: string;
  readonly languageId: string;
  readonly languageExt: string;
  readonly languageLabel: string;
  readonly submittedAtMs: number;
}

export interface RejectedImportItem {
  readonly submissionId: number;
  readonly slug: string;
  readonly title: string;
  readonly languageId: string;
  readonly errorCode: ErrorCode;
  readonly message: string;
}

export interface BulkImportPlan {
  readonly syncedItems: PlannedImportItem[];
  readonly toImport: PlannedImportItem[];
  readonly batches: PlannedImportItem[][];
  readonly alreadySyncedCount: number;
  readonly rejected: RejectedImportItem[];
}

export function chunkImportItems<T>(items: readonly T[], batchSize = MAX_IMPORT_BATCH_SIZE): T[][] {
  const clamped = Math.min(MAX_IMPORT_BATCH_SIZE, Math.max(1, Math.floor(batchSize)));
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += clamped) {
    batches.push(items.slice(i, i + clamped));
  }
  return batches;
}

export function planBulkImport(input: {
  readonly candidates: readonly NormalizedSubmissionSummary[];
  readonly synced: SyncRecord;
  readonly branchFiles?: ReadonlySet<string>;
  readonly nameDir?: string | undefined;
  readonly batchSize?: number | undefined;
  readonly skipLanguages?: readonly string[] | undefined;
}): BulkImportPlan {
  const skipSet = new Set(input.skipLanguages ?? []);
  const slugFoldersCopy: Record<string, string> = { ...input.synced.slugFolders };

  const toImport: PlannedImportItem[] = [];
  const syncedItems: PlannedImportItem[] = [];
  const paths = new Map(Object.values(input.synced.solves).map((s) => [s.path, s]));
  const dirs = new Map(
    Object.values(input.synced.solves).map((s) => [
      s.path.split('/').at(-2),
      s.path.split('/').slice(0, -2).join('/'),
    ])
  );
  const rejected: RejectedImportItem[] = [];
  let alreadySyncedCount = 0;

  for (const cand of input.candidates) {
    if (skipSet.has(cand.languageId)) {
      continue;
    }

    const pathsRes = buildPaths({
      rawSlug: cand.slug,
      title: cand.title,
      existingFolder: Object.hasOwn(slugFoldersCopy, cand.slug)
        ? slugFoldersCopy[cand.slug]
        : undefined,
      langId: cand.languageId,
      nameDir: dirs.get(slugFoldersCopy[cand.slug]) ?? input.nameDir ?? '',
    });
    if (!pathsRes.ok) {
      rejected.push({
        submissionId: cand.submissionId,
        slug: cand.slug,
        title: cand.title,
        languageId: cand.languageId,
        errorCode: pathsRes.error,
        message: `Unsafe or rejected problem slug: ${cand.slug}`,
      });
      continue;
    }

    const collision = detectSlugCollision(cand.slug, pathsRes.value.folder, slugFoldersCopy);
    if (!collision.ok) {
      rejected.push({
        submissionId: cand.submissionId,
        slug: cand.slug,
        title: cand.title,
        languageId: cand.languageId,
        errorCode: collision.error,
        message: `Slug normalization collision for ${cand.slug}`,
      });
      continue;
    }

    const previous = paths.get(pathsRes.value.solutionPath);
    const synced =
      previous &&
      (!input.branchFiles || input.branchFiles.has(pathsRes.value.solutionPath)) &&
      (previous.submittedAtMs === undefined || previous.submittedAtMs >= cand.submittedAtMs);
    if (synced) alreadySyncedCount++;

    slugFoldersCopy[cand.slug] = pathsRes.value.folder;
    (synced ? syncedItems : toImport).push({
      submissionId: cand.submissionId,
      contestSlug: cand.contestSlug ?? 'master',
      rawSlug: cand.slug,
      folder: pathsRes.value.folder,
      solutionPath: pathsRes.value.solutionPath,
      readmePath: pathsRes.value.readmePath,
      title: cand.title,
      languageId: cand.languageId,
      languageExt: cand.languageExt,
      languageLabel: cand.languageLabel,
      submittedAtMs: cand.submittedAtMs,
    });
  }

  const batches = chunkImportItems(toImport, input.batchSize ?? MAX_IMPORT_BATCH_SIZE);
  return {
    toImport,
    syncedItems,
    batches,
    alreadySyncedCount,
    rejected,
  };
}
