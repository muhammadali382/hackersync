import { describe, it, expect } from 'vitest';
import {
  JobState,
  JobStateSchema,
  JobSchema,
  SyncRecordSchema,
  isValidNameDir,
  NameDirSchema,
  SettingsSchema,
  defaultSettings,
  parseSettings,
} from '../../src/shared/domain.ts';

describe('Domain Schemas and Validation', () => {
  describe('JobState Machine (PLAN §4.2)', () => {
    it('contains all required states', () => {
      const expectedStates = [
        'DETECTED',
        'ENQUEUED',
        'FETCHING_SUBMISSION',
        'FETCHING_STATEMENT',
        'RENDERING',
        'COMMITTING',
        'COMPLETED',
        'FAILED',
        'RETRYING',
      ];
      for (const state of expectedStates) {
        expect(JobState[state as keyof typeof JobState]).toBe(state);
        expect(JobStateSchema.safeParse(state).success).toBe(true);
      }
    });

    it('rejects invalid job states', () => {
      expect(JobStateSchema.safeParse('UNKNOWN_STATE').success).toBe(false);
      expect(JobStateSchema.safeParse('').success).toBe(false);
      expect(JobStateSchema.safeParse(123).success).toBe(false);
    });
  });

  describe('Job Schema', () => {
    it('validates a correct job object', () => {
      const validJob = {
        id: 'job-123',
        submissionId: 'sub-456',
        slug: 'solve-me',
        contestSlug: 'master',
        state: JobState.ENQUEUED,
        createdAt: 1000,
        updatedAt: 1000,
        attempts: 0,
      };

      const result = JobSchema.safeParse(validJob);
      expect(result.success).toBe(true);
    });

    it('rejects unknown properties due to strict schema', () => {
      const invalidJob = {
        id: 'job-123',
        submissionId: 'sub-456',
        slug: 'solve-me',
        state: JobState.ENQUEUED,
        createdAt: 1000,
        updatedAt: 1000,
        attempts: 0,
        extraProperty: 'not-allowed',
      };

      const result = JobSchema.safeParse(invalidJob);
      expect(result.success).toBe(false);
    });
  });

  describe('SyncRecord Schema (PLAN §5)', () => {
    it('validates correct sync and dedupe records', () => {
      const record = {
        solves: {
          'two-sum::python3': {
            hash: 'hash-abc',
            commitSha: 'sha-123',
            commitUrl: 'https://github.com/user/repo/commit/123',
            path: 'two-sum/Solution.py',
            at: 1000,
          },
        },
        slugFolders: {
          'two-sum': 'two-sum',
        },
      };

      expect(SyncRecordSchema.safeParse(record).success).toBe(true);
    });

    it('rejects invalid commit URLs', () => {
      const record = {
        solves: {
          'two-sum::python3': {
            hash: 'hash-abc',
            commitSha: 'sha-123',
            commitUrl: 'not-a-url',
            path: 'two-sum/Solution.py',
            at: 1000,
          },
        },
        slugFolders: {},
      };

      expect(SyncRecordSchema.safeParse(record).success).toBe(false);
    });
  });

  describe('nameDir Validation (Decision D15)', () => {
    it('accepts valid nameDir paths', () => {
      const validCases = [
        '',
        'a',
        'a-',
        'algorithms',
        'hackerrank-solutions',
        'algorithms/easy',
        'practice/python-track',
        'track-1/sub-track-2',
        'a'.repeat(64), // 64 chars in 1 segment
        `${'a'.repeat(64)}/${'b'.repeat(64)}`, // 64 + 1 + 64 = 129 chars in 2 segments
      ];

      for (const val of validCases) {
        expect(isValidNameDir(val), `expected '${val}' to be valid`).toBe(true);
        expect(NameDirSchema.safeParse(val).success).toBe(true);
      }
    });

    it('rejects invalid nameDir paths', () => {
      const invalidCases = [
        'a/b/c', // 3 segments
        '/a', // empty first segment
        'a/', // empty second segment
        'a//b', // empty middle segment
        '.a', // starts with dot
        'a.b', // contains dot
        'A', // uppercase
        'Algorithms', // uppercase
        '-a', // starts with hyphen
        'a_b', // contains underscore
        'a b', // contains space
        'a/b/c/d', // 4 segments
        'a'.repeat(65), // segment too long (>64 chars)
        `${'a'.repeat(65)}/b`, // first segment too long
        `a/${'b'.repeat(65)}`, // second segment too long
        `${'a'.repeat(64)}/${'b'.repeat(65)}`, // total 130 chars (>129)
      ];

      for (const val of invalidCases) {
        expect(isValidNameDir(val), `expected '${val}' to be invalid`).toBe(false);
        expect(NameDirSchema.safeParse(val).success).toBe(false);
      }
    });
  });

  describe('Settings and parseSettings', () => {
    it('provides correct default settings', () => {
      const defaults = defaultSettings();
      expect(defaults.nameDir).toBe('');
      expect(defaults.includeReadme).toBe(true);
      expect(defaults.includeStatement).toBe('auto');
      expect(defaults.assessmentGuard).toBe(true);
      expect(defaults.paused).toBe(false);
      expect(defaults.commitTemplate).toBe('{action}: {title} [{language}]');
      expect(defaults.theme).toBe('lilac');
      expect(defaults.skipLanguages).toEqual([]);
      expect(defaults.repo).toBeUndefined();

      expect(SettingsSchema.safeParse(defaults).success).toBe(true);
    });

    it('updates the legacy default and preserves an intentionally fixed Add template', () => {
      const legacy = parseSettings({ commitTemplate: 'Add: {title} [{language}]' });
      expect(legacy).toMatchObject({
        ok: true,
        value: { commitTemplate: '{action}: {title} [{language}]', theme: 'lilac' },
      });
      const custom = parseSettings({ theme: 'mint', commitTemplate: 'Add: {title} [{language}]' });
      expect(custom).toMatchObject({
        ok: true,
        value: { commitTemplate: 'Add: {title} [{language}]', theme: 'mint' },
      });
    });

    it('parses valid settings with parseSettings', () => {
      const custom = {
        nameDir: 'practice/easy',
        commitTemplate: 'Solve: {title}',
        includeReadme: false,
        includeStatement: 'never',
        assessmentGuard: false,
        paused: true,
        skipLanguages: ['cpp'],
        repo: {
          owner: 'test-user',
          name: 'test-repo',
          branch: 'main',
          private: true,
        },
      };

      const result = parseSettings(custom);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.nameDir).toBe('practice/easy');
        expect(result.value.paused).toBe(true);
        expect(result.value.repo?.name).toBe('test-repo');
      }
    });

    it('returns an Error result when settings are invalid without throwing', () => {
      const invalid = {
        nameDir: 'invalid/three/segments',
      };

      const result = parseSettings(invalid);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toContain('nameDir');
      }
    });
  });
});
