/**
 * src/shared/domain.ts
 *
 * Core domain schemas, validators, and types
 * Strictly typed with Zod; zero dependency on browser/platform APIs.
 */

import './zod-config.ts';
import { z } from 'zod';
import { DEFAULT_COMMIT_TEMPLATE, LEGACY_COMMIT_TEMPLATE } from './commit-message.ts';
import { ErrorCode } from './errors.ts';
import { err, ok, type Result } from './result.ts';

// ============================================================================
// Job State Machine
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
// Job Schema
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
    destination: z.string().length(64).optional(),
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
// Sync Record & Dedupe Schema
// ============================================================================

const DifficultySchema = z.enum(['easy', 'medium', 'hard']);
export type Difficulty = z.infer<typeof DifficultySchema>;

export function normalizeDifficulty(value: string | null | undefined): Difficulty | undefined {
  const parsed = DifficultySchema.safeParse(value?.trim().toLowerCase());
  return parsed.success ? parsed.data : undefined;
}

export const SolveRecordSchema = z
  .object({
    imported: z.boolean().optional(),
    submissionId: z.number().int().nonnegative().optional(),
    submittedAtMs: z.number().nonnegative().optional(),
    hash: z.string().min(1).max(128),
    commitSha: z.string().min(1).max(128),
    commitUrl: z.string().url().max(500),
    path: z.string().min(1).max(500),
    difficulty: DifficultySchema.optional(),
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
// Slug Normalization & Safety
// ============================================================================

export const RESERVED_SLUGS = new Set<string>([
  'docs',
  'src',
  'tests',
  'scripts',
  'spikes',
  'build',
  'dist',
  'node_modules',
  '.github',
  '.git',
]);

export const SLUG_STRICT_REGEX = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Normalizes a raw HackerRank problem slug into a safe repository folder name.
 * - If matches ^[a-z0-9][a-z0-9-]*$, returned as-is (up to max 100 chars).
 * - Otherwise: lowercase, '_' and '.' to '-', collapse repeat hyphens, strip edge hyphens.
 * - Enforces max length 100 and final strict regex ^[a-z0-9][a-z0-9-]*$.
 */
export function normalizeSlug(rawSlug: string): Result<string, ErrorCode> {
  if (typeof rawSlug !== 'string' || rawSlug.length === 0 || rawSlug.length > 100) {
    return err(ErrorCode.PATH_REJECTED);
  }

  // Reject NUL bytes, percent escapes, backslashes, non-ASCII upfront
  if (
    rawSlug.includes('\0') ||
    rawSlug.includes('\\') ||
    /%[0-9a-fA-F]{2}/.test(rawSlug) ||
    /[^\x20-\x7E]/.test(rawSlug)
  ) {
    return err(ErrorCode.PATH_REJECTED);
  }

  if (SLUG_STRICT_REGEX.test(rawSlug)) {
    if (RESERVED_SLUGS.has(rawSlug)) {
      return err(ErrorCode.PATH_REJECTED);
    }
    return ok(rawSlug);
  }

  const normalized = rawSlug
    .toLowerCase()
    .replace(/[_.]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (
    normalized.length === 0 ||
    normalized.length > 100 ||
    !SLUG_STRICT_REGEX.test(normalized) ||
    RESERVED_SLUGS.has(normalized)
  ) {
    return err(ErrorCode.PATH_REJECTED);
  }

  return ok(normalized);
}

// ============================================================================
// Settings Schema & NameDir Validation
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

const ThemeSchema = z.enum(['lilac', 'mint', 'apricot', 'cobalt']);
export type Theme = z.infer<typeof ThemeSchema>;

export const SettingsSchema = z
  .object({
    repo: RepoSettingsSchema.optional(),
    theme: ThemeSchema.default('lilac'),
    nameDir: NameDirSchema.default(''),
    commitTemplate: z.string().min(1).max(200).default(DEFAULT_COMMIT_TEMPLATE),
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
    theme: 'lilac',
    commitTemplate: DEFAULT_COMMIT_TEMPLATE,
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
    const settings = result.data;
    if (
      settings.commitTemplate === LEGACY_COMMIT_TEMPLATE &&
      !Object.hasOwn(input as object, 'theme')
    ) {
      return ok({ ...settings, commitTemplate: DEFAULT_COMMIT_TEMPLATE });
    }
    return ok(settings);
  }
  return err(
    new Error(result.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join('; '))
  );
}

// ============================================================================
// Normalized HackerRank Domain Types
// ============================================================================

export interface NormalizedSubmission {
  submissionId: number;
  slug: string;
  contestSlug: string;
  title: string;
  code: string;
  languageId: string;
  languageExt: string;
  languageLabel: string;
  languageKnown: boolean;
  verdictStatus: string;
  solved: boolean;
  score: string;
  domain: string | null;
  subdomain: string | null;
  submittedAtMs: number;
  submittedAtIso: string;
}

export interface NormalizedChallenge {
  challengeId: number;
  slug: string;
  contestSlug: string;
  title: string;
  difficulty: string | null;
  domain: string | null;
  subdomain: string | null;
  url: string;
  statementHtml: string | null;
  statementMarkdown: string | null;
  languages: string[];
}

export interface NormalizedSubmissionSummary {
  submissionId: number;
  challengeId: number;
  contestId: number;
  slug: string;
  title: string;
  contestSlug: string | null;
  verdictStatus: string;
  languageId: string;
  languageExt: string;
  languageLabel: string;
  languageKnown: boolean;
  score: string;
  submittedAtMs: number;
  submittedAtIso: string;
}
