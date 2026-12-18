import { SyncRecordSchema, type Difficulty } from '../../shared/domain.ts';
import type { StoragePort } from '../../shared/ports.ts';

export type SyncSummary = Record<Difficulty | 'unrated' | 'total', number>;

export async function readSyncSummary(storage: StoragePort): Promise<SyncSummary> {
  const { synced } = await storage.get('synced');
  const parsed = SyncRecordSchema.safeParse(synced);
  const summary: SyncSummary = { total: 0, easy: 0, medium: 0, hard: 0, unrated: 0 };
  if (!parsed.success) return summary;

  const problems = new Map<string, { at: number; difficulty: Difficulty | undefined }>();
  for (const solve of Object.values(parsed.data.solves)) {
    const separator = solve.path.lastIndexOf('/');
    if (separator <= 0) continue;
    const folder = solve.path.slice(0, separator);
    const current = problems.get(folder);
    if (!current || (solve.difficulty && (!current.difficulty || solve.at >= current.at))) {
      problems.set(folder, { at: solve.at, difficulty: solve.difficulty });
    }
  }

  summary.total = problems.size;
  for (const { difficulty } of problems.values()) summary[difficulty ?? 'unrated'] += 1;
  return summary;
}
