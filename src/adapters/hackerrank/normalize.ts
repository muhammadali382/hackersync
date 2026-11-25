/**
 * src/adapters/hackerrank/normalize.ts
 *
 * Maps Zod-validated HackerRank adapter payloads into pure domain types (P3-T6).
 * Resolves HackerRank language IDs through core/languages.ts and keeps raw API shapes
 * strictly encapsulated inside adapters/hackerrank/ (AGENT_SPEC §9, PLAN §4.4).
 */

import { resolveLanguage } from '../../core/languages.ts';
import type {
  NormalizedChallenge,
  NormalizedSubmission,
  NormalizedSubmissionSummary,
} from '../../shared/domain.ts';
import { ErrorCode } from '../../shared/errors.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import type { ChallengeDetail, HackerRankSubmissionModel, SubmissionListItem } from './schema.ts';

function parseSubmittedTimestamp(
  createdAt: string | number,
  createdAtEpoch?: string | number | undefined
): { ms: number; iso: string } | null {
  let ms = NaN;

  if (createdAtEpoch !== undefined) {
    const rawNum =
      typeof createdAtEpoch === 'number' ? createdAtEpoch : Number(createdAtEpoch.trim());
    if (Number.isFinite(rawNum) && rawNum > 0) {
      ms = rawNum < 1_000_000_000_000 ? rawNum * 1000 : rawNum;
    }
  }

  if (!Number.isFinite(ms)) {
    if (typeof createdAt === 'number') {
      if (Number.isFinite(createdAt) && createdAt > 0) {
        ms = createdAt < 1_000_000_000_000 ? createdAt * 1000 : createdAt;
      }
    } else {
      const trimmed = createdAt.trim();
      if (/^\d+$/.test(trimmed)) {
        const rawNum = Number(trimmed);
        ms = rawNum < 1_000_000_000_000 ? rawNum * 1000 : rawNum;
      } else {
        ms = Date.parse(trimmed);
      }
    }
  }

  if (!Number.isFinite(ms) || ms <= 0) {
    return null;
  }

  return {
    ms,
    iso: new Date(ms).toISOString(),
  };
}

export function buildProblemUrl(contestSlug: string, slug: string): string {
  const encodedSlug = encodeURIComponent(slug);
  if (contestSlug === 'master') {
    return `https://www.hackerrank.com/challenges/${encodedSlug}/problem`;
  }
  return `https://www.hackerrank.com/contests/${encodeURIComponent(contestSlug)}/challenges/${encodedSlug}/problem`;
}

/**
 * Normalizes a full HackerRank submission model (from POST submit or GET submission)
 * into the pure NormalizedSubmission domain record.
 */
export function normalizeSubmission(
  model: HackerRankSubmissionModel
): Result<NormalizedSubmission, ErrorCode> {
  const ts = parseSubmittedTimestamp(model.created_at, model.created_at_epoch);
  if (!ts) {
    return err(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
  }

  const lang = resolveLanguage(model.language);
  const slug = (model.challenge_slug ?? model.slug).trim();
  if (!slug) {
    return err(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
  }

  return ok({
    submissionId: model.id,
    slug,
    contestSlug: model.contest_slug,
    title: model.name,
    code: model.code,
    languageId: model.language,
    languageExt: lang.ext,
    languageLabel: lang.label,
    languageKnown: lang.known,
    verdictStatus: model.status,
    solved: model.status === 'Accepted' && model.solved === 1,
    score: String(model.score),
    domain: model.track?.track_name ?? null,
    subdomain: model.track?.name ?? null,
    submittedAtMs: ts.ms,
    submittedAtIso: ts.iso,
  });
}

/**
 * Normalizes either a REST challenge model or embedded HTML initial-state detail object
 * into the pure NormalizedChallenge domain record (Decision D29).
 */
export function normalizeChallenge(
  detail: ChallengeDetail
): Result<NormalizedChallenge, ErrorCode> {
  const slug = detail.slug.trim();
  if (!slug || !detail.name.trim()) {
    return err(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
  }

  return ok({
    challengeId: detail.id,
    slug,
    contestSlug: detail.contest_slug,
    title: detail.name,
    difficulty: detail.difficulty_name ?? null,
    domain: detail.track?.track_name ?? null,
    subdomain: detail.track?.name ?? null,
    url: buildProblemUrl(detail.contest_slug, slug),
    statementHtml: detail.body_html ?? null,
    statementMarkdown: detail.problem_statement ?? null,
    languages: detail.languages ? [...detail.languages] : [],
  });
}

/**
 * Normalizes a submissions history list item (used for per-challenge fallback and bulk import).
 */
export function normalizeSubmissionSummary(
  item: SubmissionListItem
): Result<NormalizedSubmissionSummary, ErrorCode> {
  const ts = parseSubmittedTimestamp(item.created_at);
  if (!ts) {
    return err(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
  }

  const slug = item.challenge.slug.trim();
  if (!slug) {
    return err(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
  }

  const lang = resolveLanguage(item.language);

  return ok({
    submissionId: item.id,
    challengeId: item.challenge_id,
    contestId: item.contest_id,
    slug,
    title: item.challenge.name,
    contestSlug: item.contest_slug ?? null,
    verdictStatus: item.status,
    languageId: item.language,
    languageExt: lang.ext,
    languageLabel: lang.label,
    languageKnown: lang.known,
    score: String(item.score),
    submittedAtMs: ts.ms,
    submittedAtIso: ts.iso,
  });
}
