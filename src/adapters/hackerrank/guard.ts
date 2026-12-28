/**
 * src/adapters/hackerrank/guard.ts
 *
 * Fail-closed HackerRank Assessment Guard.
 * Default rule: sync ONLY verified practice submissions:
 *   contest_slug === 'master' && company === null && custom === false && is_custom === false
 *   and (when present) source URL matches an observed practice route.
 * Anything resembling a company test, interview, private contest, or unclassifiable route/payload
 * fails closed with ErrorCode.SKIPPED_ASSESSMENT.
 */

import { ErrorCode } from '../../shared/errors.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import type { ChallengeDetail, HackerRankSubmissionModel, SubmissionListItem } from './schema.ts';

export type ContextClassification =
  'practice' | 'contest' | 'company_assessment' | 'unclassifiable';

export type GuardDecision =
  | {
      allowed: true;
      classification: 'practice';
    }
  | {
      allowed: false;
      code: typeof ErrorCode.SKIPPED_ASSESSMENT;
      classification: Exclude<ContextClassification, 'practice'>;
      reason: string;
    };

export interface AssessmentGuardError {
  code: typeof ErrorCode.SKIPPED_ASSESSMENT;
  classification: Exclude<ContextClassification, 'practice'>;
  reason: string;
}

const COMPANY_PATH_REGEX = /^\/(?:test|tests|recruit|work|interview|assessment)(?:\/|$)/i;
const CONTEST_PATH_REGEX = /^\/(?:rest\/)?contests\/([^/]+)(?:\/|$)/;
const PRACTICE_CHALLENGE_REGEX = /^\/challenges\/[^/]+(?:\/problem)?\/?$/;

/**
 * Classifies a HackerRank URL strictly by origin and pathname.
 * Unrecognized paths, non-HTTPS protocols, and foreign hosts return 'unclassifiable' (fail closed).
 */
export function classifyHackerRankUrl(rawUrl: string): ContextClassification {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return 'unclassifiable';
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return 'unclassifiable';
  }

  if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.hackerrank.com') {
    return 'unclassifiable';
  }

  const pathname = parsed.pathname;

  if (COMPANY_PATH_REGEX.test(pathname)) {
    return 'company_assessment';
  }

  const contestMatch = pathname.match(CONTEST_PATH_REGEX);
  if (contestMatch && contestMatch[1]) {
    if (contestMatch[1] === 'master') {
      return 'practice';
    }
    return 'contest';
  }

  if (PRACTICE_CHALLENGE_REGEX.test(pathname)) {
    return 'practice';
  }

  return 'unclassifiable';
}

function classifyModelFields(fields: {
  contestSlug: string;
  company: unknown;
  companyId?: unknown;
  custom: boolean | undefined;
  isCustom: boolean | undefined;
  contextLabel: string;
}): GuardDecision {
  if (fields.company !== null && fields.company !== undefined) {
    return {
      allowed: false,
      code: ErrorCode.SKIPPED_ASSESSMENT,
      classification: 'company_assessment',
      reason: `${fields.contextLabel} specifies non-null company field`,
    };
  }

  if (fields.companyId !== null && fields.companyId !== undefined) {
    return {
      allowed: false,
      code: ErrorCode.SKIPPED_ASSESSMENT,
      classification: 'company_assessment',
      reason: `${fields.contextLabel} specifies non-null company_id field`,
    };
  }

  if (fields.custom === true || fields.isCustom === true) {
    return {
      allowed: false,
      code: ErrorCode.SKIPPED_ASSESSMENT,
      classification: 'company_assessment',
      reason: `${fields.contextLabel} is marked custom/is_custom`,
    };
  }

  // Fail closed when company/custom flags are absent (unclassifiable / shape uncertain)
  if (
    fields.company === undefined ||
    fields.custom === undefined ||
    fields.isCustom === undefined
  ) {
    return {
      allowed: false,
      code: ErrorCode.SKIPPED_ASSESSMENT,
      classification: 'unclassifiable',
      reason: `${fields.contextLabel} lacks explicit practice markers (company/custom/is_custom)`,
    };
  }

  if (fields.contestSlug !== 'master') {
    if (!fields.contestSlug || fields.contestSlug.trim().length === 0) {
      return {
        allowed: false,
        code: ErrorCode.SKIPPED_ASSESSMENT,
        classification: 'unclassifiable',
        reason: `${fields.contextLabel} has empty contest_slug`,
      };
    }
    return {
      allowed: false,
      code: ErrorCode.SKIPPED_ASSESSMENT,
      classification: 'contest',
      reason: `${fields.contextLabel} belongs to non-master contest`,
    };
  }

  return {
    allowed: true,
    classification: 'practice',
  };
}

/**
 * Classifies whether a submission (+ optional linked challenge + optional source URL)
 * represents a verified practice problem (practice) vs assessment/contest/unclassifiable.
 */
export function classifySubmissionContext(input: {
  submission: HackerRankSubmissionModel;
  challenge?: ChallengeDetail | undefined;
  sourceUrl?: string | undefined;
}): GuardDecision {
  if (input.sourceUrl !== undefined) {
    const urlClass = classifyHackerRankUrl(input.sourceUrl);
    if (urlClass !== 'practice') {
      return {
        allowed: false,
        code: ErrorCode.SKIPPED_ASSESSMENT,
        classification: urlClass,
        reason: `Source URL classified as ${urlClass}`,
      };
    }
  }

  const subCheck = classifyModelFields({
    contestSlug: input.submission.contest_slug,
    company: input.submission.company,
    custom: input.submission.custom,
    isCustom: input.submission.is_custom,
    contextLabel: 'submission',
  });
  if (!subCheck.allowed) {
    return subCheck;
  }

  if (input.challenge) {
    const chalCheck = classifyChallenge(input.challenge);
    if (!chalCheck.allowed) {
      return chalCheck;
    }
  }

  return {
    allowed: true,
    classification: 'practice',
  };
}

/**
 * Evaluates a submissions-list / bulk-import item strictly.
 * List endpoints omit custom/company unless injected; note that bulk import must still run
 * full classifySubmissionContext after fetching individual submission details.
 */
export function classifyListItemContext(
  item: SubmissionListItem,
  sourceUrl?: string | undefined
): GuardDecision {
  if (sourceUrl !== undefined) {
    const urlClass = classifyHackerRankUrl(sourceUrl);
    if (urlClass !== 'practice') {
      return {
        allowed: false,
        code: ErrorCode.SKIPPED_ASSESSMENT,
        classification: urlClass,
        reason: `List source URL classified as ${urlClass}`,
      };
    }
  }

  if (item.contest_id !== 1) {
    return {
      allowed: false,
      code: ErrorCode.SKIPPED_ASSESSMENT,
      classification: 'contest',
      reason: 'Submission list item contest_id is not practice master contest (1)',
    };
  }

  if (item.contest_slug !== undefined && item.contest_slug !== 'master') {
    return {
      allowed: false,
      code: ErrorCode.SKIPPED_ASSESSMENT,
      classification: 'contest',
      reason: 'Submission list item contest_slug is not master',
    };
  }

  if (item.company !== null && item.company !== undefined) {
    return {
      allowed: false,
      code: ErrorCode.SKIPPED_ASSESSMENT,
      classification: 'company_assessment',
      reason: 'Submission list item contains non-null company field',
    };
  }

  if (item.custom === true || item.is_custom === true) {
    return {
      allowed: false,
      code: ErrorCode.SKIPPED_ASSESSMENT,
      classification: 'company_assessment',
      reason: 'Submission list item is marked custom',
    };
  }

  return {
    allowed: true,
    classification: 'practice',
  };
}

/**
 * Evaluates the Assessment Guard taking the user's explicit assessmentGuardEnabled setting into account.
 */
export function evaluateAssessmentGuard(input: {
  submission: HackerRankSubmissionModel;
  challenge?: ChallengeDetail | undefined;
  sourceUrl?: string | undefined;
  assessmentGuardEnabled: boolean;
}): Result<'practice' | 'override', AssessmentGuardError> {
  const decision = classifySubmissionContext(input);
  if (decision.allowed) {
    return ok('practice');
  }

  if (!input.assessmentGuardEnabled) {
    return ok('override');
  }

  return err({
    code: decision.code,
    classification: decision.classification,
    reason: decision.reason,
  });
}

export function classifyChallenge(challenge: ChallengeDetail): GuardDecision {
  return classifyModelFields({
    contestSlug: challenge.contest_slug,
    company: challenge.company,
    companyId: challenge.company_id ?? null,
    custom: challenge.custom,
    isCustom: challenge.is_custom,
    contextLabel: 'challenge',
  });
}
