/**
 * src/shared/domain.ts
 *
 * Core domain schemas, validators, and types per PLAN §4.2, §5 and Decision D15.
 * Strictly typed with Zod; zero dependency on browser/platform APIs.
 */

import { z } from 'zod';
import { ErrorCode } from './errors.ts';
import { err, ok, type Result } from './result.ts';

// Enforce jitless mode so Zod never attempts `new Function` under strict WebExtension CSP
z.config({ jitless: true });

// ============================================================================
// Job State Machine (PLAN §4.2)
// ============================================================================

export const JobState = {
  DETECTED: 'DETECTED',
  ENQUEUED: 'ENQUEUED',
  FETCHING_SUBMISSION: 'FETCHING_SUBMISSION',
  FETCHING_STATEMENT: 'FETCHING_STATEMENT',
  RENDERING: 'RENDERING',
  COMMITTING: 'COMMITTING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  RETRYING: 'RETRYING',
} as const;

export type JobState = (typeof JobState)[keyof typeof JobState];

export const JobStateSchema = z.enum([
  JobState.DETECTED,
  JobState.ENQUEUED,
  JobState.FETCHING_SUBMISSION,
  JobState.FETCHING_STATEMENT,
  JobState.RENDERING,
  JobState.COMMITTING,
  JobState.COMPLETED,
  JobState.FAILED,
  JobState.RETRYING,
]);

// ============================================================================
// Job Schema (PLAN §4.2)
// ============================================================================

export const JobErrorSchema = z
  .object({
    code: z.nativeEnum(ErrorCode),
    message: z.string().max(1000),
  })
  .strict();

export type JobError = z.infer<typeof JobErrorSchema>;

export const JobSchema = z
  .object({
    id: z.string().min(1).max(128),
    submissionId: z.string().min(1).max(128),
    slug: z.string().min(1).max(128),
    contestSlug: z.string().max(128).optional(),
    state: JobStateSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    attempts: z.number().int().nonnegative(),
    nextRetryAt: z.number().int().nonnegative().optional(),
    error: JobErrorSchema.optional(),
  })
  .strict();

export type Job = z.infer<typeof JobSchema>;

// ============================================================================
// Sync Record & Dedupe Schema (PLAN §5)
// ============================================================================

export const SolveRecordSchema = z
  .object({
    hash: z.string().min(1).max(128),
    commitSha: z.string().min(1).max(128),
    commitUrl: z.string().url().max(500),
    path: z.string().min(1).max(500),
    at: z.number().int().nonnegative(),
  })
  .strict();

export type SolveRecord = z.infer<typeof SolveRecordSchema>;

export const SyncRecordSchema = z
  .object({
    solves: z.record(z.string(), SolveRecordSchema),
    slugFolders: z.record(z.string(), z.string().min(1).max(128)),
  })
  .strict();

export type SyncRecord = z.infer<typeof SyncRecordSchema>;

// ============================================================================
// Settings Schema & NameDir Validation (PLAN §5, D15)
// ============================================================================

const SEGMENT_REGEX = /^[a-z0-9][a-z0-9-]*$/;

export function isValidNameDir(nameDir: string): boolean {
  if (nameDir === '') {
    return true;
  }
  if (nameDir.length > 129) {
    return false;
  }
  const segments = nameDir.split('/');
  if (segments.length < 1 || segments.length > 2) {
    return false;
  }
  for (const segment of segments) {
    if (segment.length < 1 || segment.length > 64) {
      return false;
    }
    if (!SEGMENT_REGEX.test(segment)) {
      return false;
    }
  }
  return true;
}

export const NameDirSchema = z.string().max(129).refine(isValidNameDir, {
  message:
    'nameDir must be empty or 1-2 segments matching ^[a-z0-9][a-z0-9-]*$ (max 64 chars per segment, no dots)',
});

export const RepoSettingsSchema = z
  .object({
    owner: z.string().min(1).max(100),
    name: z.string().min(1).max(100),
    branch: z.string().min(1).max(100),
    private: z.boolean(),
  })
  .strict();

export type RepoSettings = z.infer<typeof RepoSettingsSchema>;

export const SettingsSchema = z
  .object({
    repo: RepoSettingsSchema.optional(),
    nameDir: NameDirSchema.default(''),
    commitTemplate: z.string().min(1).max(200).default('Add: {title} [{language}]'),
    includeReadme: z.boolean().default(true),
    includeStatement: z.enum(['auto', 'always', 'never']).default('auto'),
    assessmentGuard: z.boolean().default(true),
    paused: z.boolean().default(false),
    skipLanguages: z.array(z.string().min(1).max(50)).default([]),
  })
  .strict();

export type Settings = z.infer<typeof SettingsSchema>;

export function defaultSettings(): Settings {
  return {
    nameDir: '',
    commitTemplate: 'Add: {title} [{language}]',
    includeReadme: true,
    includeStatement: 'auto',
    assessmentGuard: true,
    paused: false,
    skipLanguages: [],
  };
}

export function parseSettings(input: unknown): Result<Settings, Error> {
  const result = SettingsSchema.safeParse(input);
  if (result.success) {
    return ok(result.data);
  }
  return err(
    new Error(result.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join('; '))
  );
}
