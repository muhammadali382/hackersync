/**
 * src/adapters/hackerrank/history.ts
 *
 * Paginated Accepted submission history listing for Bulk Import (P6-T1, PLAN §6).
 */

import type { NormalizedSubmissionSummary } from '../../shared/domain.js';
import { ErrorCode } from '../../shared/errors.js';
import { err, ok, type Result } from '../../shared/result.js';
import type { HackerRankClient } from './client.js';
import { classifyListItemContext } from './guard.js';
import { normalizeSubmissionSummary } from './normalize.js';

export interface ListAcceptedHistoryOptions {
  readonly pageSize?: number | undefined;
  readonly maxPages?: number | undefined;
  readonly assessmentGuardEnabled?: boolean | undefined;
}

export interface ListAcceptedHistoryResult {
  readonly candidates: NormalizedSubmissionSummary[];
  readonly pagesFetched: number;
  readonly scannedCount: number;
  readonly skippedAssessmentCount: number;
}

/**
 * Paginate GET /rest/contests/master/submissions, filter to Accepted practice submissions,
 * and deduplicate by (slug, languageId) keeping the most recent submission.
 */
export async function listAcceptedHistory(
  client: HackerRankClient,
  options: ListAcceptedHistoryOptions = {}
): Promise<Result<ListAcceptedHistoryResult, ErrorCode>> {
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 50));
  const maxPages = Math.max(1, options.maxPages ?? 100);
  const guardEnabled = options.assessmentGuardEnabled ?? true;

  let offset = 0;
  let pagesFetched = 0;
  let scannedCount = 0;
  let skippedAssessmentCount = 0;

  const latestByKey = new Map<string, NormalizedSubmissionSummary>();

  for (let page = 0; page < maxPages; page += 1) {
    const res = await client.listGlobalSubmissions({ offset, limit: pageSize });
    if (!res.ok) {
      return err(res.error.code);
    }

    pagesFetched += 1;
    const models = res.value.models;
    if (models.length === 0) {
      break;
    }

    scannedCount += models.length;

    for (const item of models) {
      if (item.status !== 'Accepted') {
        continue;
      }

      if (guardEnabled) {
        const guard = classifyListItemContext(item);
        if (!guard.allowed) {
          skippedAssessmentCount += 1;
          continue;
        }
      }

      const norm = normalizeSubmissionSummary(item);
      if (!norm.ok) {
        continue;
      }

      const key = `${norm.value.slug}::${norm.value.languageId}`;
      const prev = latestByKey.get(key);
      if (!prev || norm.value.submittedAtMs > prev.submittedAtMs) {
        latestByKey.set(key, norm.value);
      }
    }

    if (models.length < pageSize) {
      break;
    }
    offset += models.length;
    if (res.value.total !== undefined && offset >= res.value.total) {
      break;
    }
  }

  const candidates = [...latestByKey.values()].sort((a, b) => a.submittedAtMs - b.submittedAtMs);

  return ok({
    candidates,
    pagesFetched,
    scannedCount,
    skippedAssessmentCount,
  });
}
