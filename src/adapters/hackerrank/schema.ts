/**
 * src/adapters/hackerrank/schema.ts
 *
 * Strict Zod schemas for HackerRank REST endpoints and embedded HTML initial state (D8, P3-T1).
 * Uses default Zod stripping (no .passthrough(), no any) so unvalidated fields never escape the adapter.
 * Schema drift produces ADAPTER_SCHEMA_MISMATCH with endpoint name and field paths only (zero raw values).
 */

import '../../shared/zod-config.ts';
import { z } from 'zod';
import { ErrorCode } from '../../shared/errors.ts';
import { err, ok, type Result } from '../../shared/result.ts';

// ----------------------------------------------------------------------------
// Track / Domain Metadata
// ----------------------------------------------------------------------------

export const HackerRankTrackSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  slug: z.string(),
  track_id: z.number().int(),
  track_name: z.string(),
  track_slug: z.string(),
  domain_score: z.number().optional(),
});

export type HackerRankTrack = z.infer<typeof HackerRankTrackSchema>;

// ----------------------------------------------------------------------------
// 1. Submission Model (Submit POST & Single Submission GET)
// Observed across 8 submission fixtures (Processing, Accepted, Wrong Answer,
// Compilation error, Terminated due to timeout, Runtime Error, partial score, cpp20)
// ----------------------------------------------------------------------------

export const LiveStatusSchema = z.object({
  live_message: z.string().optional(),
  codechecker_signal: z.array(z.number()).optional(),
  progress: z.number().optional(),
  progress_states: z.number().optional(),
  testcase_status: z.array(z.number()).optional(),
  testcase_message: z.array(z.string()).optional(),
  custom_score: z.union([z.number(), z.string()]).nullable().optional(),
});

export const HackerRankSubmissionModelSchema = z.object({
  id: z.number().int(),
  contest_id: z.number().int(),
  challenge_id: z.number().int(),
  language: z.string().min(1),
  kind: z.string().optional(),
  status: z.string().min(1),
  status_code: z.number().int(),
  solved: z.number().int(),
  score: z.union([z.string(), z.number()]),
  display_score: z.union([z.string(), z.number()]).optional(),
  code: z.string(),
  compile_status: z.number().nullable().optional(),
  compile_message: z.string().nullable().optional(),
  testcase_status: z.array(z.number()).optional(),
  testcase_message: z.array(z.string()).optional(),
  name: z.string().min(1),
  slug: z.string().min(1),
  challenge_slug: z.string().min(1).optional(),
  contest_slug: z.string(),
  // Per hackerrank-api-notes.md §8.1: company shape in assessments is UNKNOWN;
  // allow unknown non-null values so assessment guard can fail closed with SKIPPED_ASSESSMENT.
  company: z.unknown().nullable().optional(),
  custom: z.boolean().optional(),
  is_custom: z.boolean().optional(),
  track: HackerRankTrackSchema.nullable().optional(),
  progress: z.number().optional(),
  progress_states: z.number().optional(),
  live_status: LiveStatusSchema.optional(),
  created_at: z.union([z.string(), z.number()]),
  updated_at: z.string().optional(),
  created_at_epoch: z.union([z.string(), z.number()]).optional(),
});

export type HackerRankSubmissionModel = z.infer<typeof HackerRankSubmissionModelSchema>;

// POST /rest/contests/{contest}/challenges/{slug}/submissions
export const SubmitResponseSchema = z.object({
  model: HackerRankSubmissionModelSchema,
  status: z.boolean(),
});

export type SubmitResponse = z.infer<typeof SubmitResponseSchema>;

// GET /rest/contests/{contest}/challenges/{slug}/submissions/{id}
export const SubmissionResponseSchema = z.object({
  model: HackerRankSubmissionModelSchema,
});

export type SubmissionResponse = z.infer<typeof SubmissionResponseSchema>;

// ----------------------------------------------------------------------------
// 2. Submissions History List (Challenge List & Global History List)
// GET /rest/contests/{contest}/challenges/{slug}/submissions/
// GET /rest/contests/master/submissions
// ----------------------------------------------------------------------------

export const SubmissionListItemSchema = z.object({
  id: z.number().int(),
  challenge_id: z.number().int(),
  contest_id: z.number().int(),
  status: z.string().min(1),
  kind: z.string().optional(),
  created_at: z.union([z.number(), z.string()]),
  language: z.string().min(1),
  in_contest_bounds: z.boolean().optional(),
  status_code: z.number().int(),
  score: z.union([z.string(), z.number()]),
  challenge: z.object({
    name: z.string().min(1),
    slug: z.string().min(1),
  }),
  inserttime: z.number().optional(),
  contest_slug: z.string().optional(),
  company: z.unknown().nullable().optional(),
  custom: z.boolean().optional(),
  is_custom: z.boolean().optional(),
});

export type SubmissionListItem = z.infer<typeof SubmissionListItemSchema>;

export const SubmissionsListResponseSchema = z.object({
  models: z.array(SubmissionListItemSchema),
  total: z.number().int().nonnegative(),
});

export type SubmissionsListResponse = z.infer<typeof SubmissionsListResponseSchema>;

// ----------------------------------------------------------------------------
// 3. Challenge Details (REST Primary & Embedded HTML Fallback, Decision D29)
// GET /rest/contests/master/challenges/{slug}/
// HTML initial state: community.challenges.challenge['{contest}/{slug}'].detail
// ----------------------------------------------------------------------------

export const ChallengeDetailSchema = z.object({
  id: z.number().int(),
  slug: z.string().min(1),
  name: z.string().min(1),
  contest_slug: z.string(),
  company: z.unknown().nullable().optional(),
  company_id: z.unknown().nullable().optional(),
  custom: z.boolean().optional(),
  is_custom: z.boolean().optional(),
  difficulty: z.number().nullable().optional(),
  difficulty_name: z.string().nullable().optional(),
  track: HackerRankTrackSchema.nullable().optional(),
  body_html: z.string().nullable(),
  problem_statement: z.string().nullable().optional(),
  input_format: z.string().nullable().optional(),
  output_format: z.string().nullable().optional(),
  constraints: z.string().nullable().optional(),
  languages: z.array(z.string()).optional(),
  preview: z.string().nullable().optional(),
  kind: z.string().optional(),
});

export type ChallengeDetail = z.infer<typeof ChallengeDetailSchema>;

export const ChallengeRestResponseSchema = z.object({
  status: z.boolean(),
  model: ChallengeDetailSchema,
});

export type ChallengeRestResponse = z.infer<typeof ChallengeRestResponseSchema>;

export const EmbeddedInitialStateSchema = z.object({
  community: z.object({
    challenges: z.object({
      challenge: z.record(
        z.string(),
        z.object({
          detail: ChallengeDetailSchema,
        })
      ),
    }),
  }),
});

export type EmbeddedInitialState = z.infer<typeof EmbeddedInitialStateSchema>;

// ----------------------------------------------------------------------------
// Fail-Closed Parser (ADAPTER_SCHEMA_MISMATCH with endpoint + paths only)
// ----------------------------------------------------------------------------

export interface HackerRankSchemaError {
  code: typeof ErrorCode.ADAPTER_SCHEMA_MISMATCH;
  endpoint: string;
  issuePaths: string[];
  message: string;
}

/**
 * Parses an external HackerRank payload through its strict Zod schema.
 * On drift, returns ADAPTER_SCHEMA_MISMATCH naming the endpoint and failing field paths only
 * (zero raw response values or code leaked) and zero partial output.
 */
export function parseHackerRankPayload<T>(
  endpoint: string,
  schema: z.ZodType<T>,
  rawData: unknown
): Result<T, HackerRankSchemaError> {
  const parsed = schema.safeParse(rawData);
  if (parsed.success) {
    return ok(parsed.data);
  }

  const issuePaths = Array.from(
    new Set(
      parsed.error.issues.map((issue) => (issue.path.length > 0 ? issue.path.join('.') : '<root>'))
    )
  );

  return err({
    code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
    endpoint,
    issuePaths,
    message: `HackerRank schema mismatch on ${endpoint}: invalid or missing fields at [${issuePaths.join(', ')}]`,
  });
}
