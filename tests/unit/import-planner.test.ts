import { describe, expect, it } from 'vitest';

import {
  MAX_IMPORT_BATCH_SIZE,
  chunkImportItems,
  planBulkImport,
} from '../../src/core/import-planner.js';
import type { NormalizedSubmissionSummary, SyncRecord } from '../../src/shared/domain.js';
import { ErrorCode } from '../../src/shared/errors.js';

function makeCandidate(i: number, slug = `prob-${i}`): NormalizedSubmissionSummary {
  return {
    submissionId: 1000 + i,
    challengeId: 2000 + i,
    contestId: 1,
    slug,
    title: `Problem ${i}`,
    contestSlug: 'master',
    verdictStatus: 'Accepted',
    languageId: 'python3',
    languageExt: 'py',
    languageLabel: 'Python 3',
    languageKnown: true,
    score: '10.0',
    submittedAtMs: 1_700_000_000_000 + i * 1000,
    submittedAtIso: '2026-01-01T00:00:00.000Z',
  };
}

describe('bulk import planner (P6-T2)', () => {
  it('plans 250 solutions into batches of <= 25 problems/commit', () => {
    const candidates = Array.from({ length: 250 }, (_, i) => makeCandidate(i));
    const synced: SyncRecord = { solves: {}, slugFolders: {} };

    const plan = planBulkImport({ candidates, synced, nameDir: '', batchSize: 25 });
    expect(plan.toImport).toHaveLength(250);
    expect(plan.alreadySyncedCount).toBe(0);
    expect(plan.rejected).toHaveLength(0);
    expect(plan.batches).toHaveLength(10);
    expect(plan.batches.every((b) => b.length <= MAX_IMPORT_BATCH_SIZE)).toBe(true);
  });

  it('skips already-synced items and isolates slug normalization collisions', () => {
    const synced: SyncRecord = {
      solves: {
        'prob-0::python3': {
          hash: 'h0',
          commitSha: 'c0',
          commitUrl: 'https://github.com/o/r/commit/c0',
          path: 'prob-0/Solution.py',
          at: 1000,
        },
      },
      slugFolders: {
        'prob-0': 'prob-0',
        foo_bar: 'foo-bar',
      },
    };

    const candidates = [
      makeCandidate(0, 'prob-0'),
      { ...makeCandidate(1, 'foo.bar'), title: 'Foo Bar' }, // collides with the saved folder
      makeCandidate(2, 'valid-new'),
    ];

    const plan = planBulkImport({ candidates, synced, nameDir: '' });
    expect(plan.alreadySyncedCount).toBe(1);
    expect(plan.rejected).toHaveLength(1);
    expect(plan.rejected[0]?.errorCode).toBe(ErrorCode.COLLISION_SLUG_NORMALIZATION);
    expect(plan.toImport).toHaveLength(1);
    expect(plan.toImport[0]?.folder).toBe('problem-2');
    expect(chunkImportItems(plan.toImport, 25)).toHaveLength(1);
  });
});
