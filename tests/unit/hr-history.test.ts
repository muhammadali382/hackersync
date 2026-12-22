import { describe, expect, it } from 'vitest';

import { createHackerRankClient } from '../../src/adapters/hackerrank/client.js';
import { listAcceptedHistory } from '../../src/adapters/hackerrank/history.js';
import { FakeClock } from '../fakes/index.js';
import { createMockHackerRank } from '../mocks/hackerrank/index.js';

describe('HackerRank accepted history pagination', () => {
  it('scans past page 100 and reports cumulative submission counts', async () => {
    const mock = createMockHackerRank();
    mock.inject.seedBulkSubmissions(103);
    const counts: number[] = [];
    const result = await listAcceptedHistory(
      createHackerRankClient({ fetch: mock.fetch, clock: new FakeClock(1700000000000) }),
      {
        pageSize: 1,
        progress: async (count) => {
          counts.push(count);
          return true;
        },
      }
    );
    expect(result.ok && result.value.scannedCount).toBe(103);
    expect(counts).toHaveLength(103);
    expect(counts.at(-1)).toBe(103);
  });

  it('paginates through all pages, skips non-Accepted & assessments, and dedupes by slug+language keeping latest', async () => {
    const mockHr = createMockHackerRank();
    const clock = new FakeClock(1_700_000_000_000);
    const client = createHackerRankClient({ fetch: mockHr.fetch, clock });

    // Seed 35 accepted items (spans 2 pages at pageSize=20)
    mockHr.inject.seedBulkSubmissions(35, { startId: 1000, contestId: 1, status: 'Accepted' });

    // Add a Wrong Answer submission that must be filtered out
    mockHr.inject.seedBulkSubmissions(1, { startId: 2000, contestId: 1, status: 'Wrong Answer' });

    // Add a non-practice contest submission (contest_id != 1) that must be skipped by guard
    mockHr.inject.seedBulkSubmissions(1, { startId: 3000, contestId: 42, status: 'Accepted' });

    const res = await listAcceptedHistory(client, { pageSize: 20, maxPages: 10 });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('expected ok');

    expect(res.value.pagesFetched).toBe(2);
    expect(res.value.scannedCount).toBe(37);
    expect(res.value.skippedAssessmentCount).toBe(1);
    expect(res.value.candidates).toHaveLength(3);
    expect(res.value.candidates.every((c) => c.verdictStatus === 'Accepted')).toBe(true);
  });
});
