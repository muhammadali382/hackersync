/**
 * src/background/history.ts
 *
 * Sync history log persisted in storage.local, capped at MAX_HISTORY_ENTRIES (PLAN §5, P4-T7).
 */

import '../shared/zod-config.ts';
import { z } from 'zod';
import { ErrorCode } from '../shared/errors.js';
import type { StoragePort } from '../shared/ports.js';

export const HISTORY_STORAGE_KEY = 'history';
export const MAX_HISTORY_ENTRIES = 200;

export const HistoryEntrySchema = z
  .object({
    id: z.string().min(1).max(128),
    submissionId: z.string().min(1).max(128),
    slug: z.string().min(1).max(128),
    title: z.string().min(1).max(200),
    languageLabel: z.string().min(1).max(64),
    status: z.enum(['synced', 'noop', 'failed', 'skipped']),
    commitUrl: z.string().url().max(500).optional(),
    errorCode: z.nativeEnum(ErrorCode).optional(),
    message: z.string().max(300).optional(),
    acceptedAt: z.number().int().nonnegative().optional(),
    at: z.number().int().nonnegative(),
  })
  .strict();

export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

/**
 * Read validated history entries (newest first).
 */
export async function readHistory(storage: StoragePort): Promise<HistoryEntry[]> {
  const raw = await storage.get([HISTORY_STORAGE_KEY]);
  const list = raw[HISTORY_STORAGE_KEY];
  if (!Array.isArray(list)) {
    return [];
  }
  const entries: HistoryEntry[] = [];
  for (const item of list) {
    const parsed = HistoryEntrySchema.safeParse(item);
    if (parsed.success) {
      entries.push(parsed.data);
    }
  }
  return entries.slice(0, MAX_HISTORY_ENTRIES);
}

/**
 * Append a history entry (newest first) and enforce the 200-entry cap.
 */
export async function appendHistoryEntry(
  storage: StoragePort,
  entry: HistoryEntry
): Promise<HistoryEntry[]> {
  const existing = await readHistory(storage);
  const next = [entry, ...existing].slice(0, MAX_HISTORY_ENTRIES);
  await storage.set({ [HISTORY_STORAGE_KEY]: next });
  return next;
}
