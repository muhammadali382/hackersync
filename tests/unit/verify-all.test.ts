import { describe, expect, it } from 'vitest';
import {
  formatDetail,
  formatDuration,
  parseVitestJson,
  renderTable,
} from '../../scripts/verify-all.mjs';

describe('scripts/verify-all.mjs (parsing and formatting unit tests)', () => {
  describe('parseVitestJson', () => {
    it('parses successful vitest JSON results with skipped and expected failures', () => {
      const mockVitestOutput = JSON.stringify({
        numTotalTestSuites: 16,
        numPassedTestSuites: 16,
        numFailedTestSuites: 0,
        numPendingTestSuites: 0,
        numTotalTests: 191,
        numPassedTests: 189,
        numFailedTests: 0,
        numPendingTests: 1,
        numTodoTests: 0,
        success: true,
        testResults: [
          {
            name: '/repo/tests/unit/sample.test.ts',
            status: 'passed',
            assertionResults: [
              { title: 'passes normally', status: 'passed' },
              { title: 'known failure', status: 'expected-failure' },
              { title: 'skipped test', status: 'pending' },
            ],
          },
          {
            name: '/repo/tests/unit/sample2.test.ts',
            status: 'passed',
            assertionResults: [{ title: 'meta fails', status: 'passed', meta: { fails: true } }],
          },
        ],
      });

      const parsed = parseVitestJson(mockVitestOutput);
      expect(parsed.totalFiles).toBe(2);
      expect(parsed.passedFiles).toBe(2);
      expect(parsed.failedFiles).toBe(0);
      expect(parsed.totalTests).toBe(191);
      expect(parsed.passedTests).toBe(189);
      expect(parsed.failedTests).toBe(0);
      expect(parsed.skippedTests).toBe(1);
      expect(parsed.expectedFailTests).toBe(2);
      expect(parsed.success).toBe(true);
    });

    it('parses vitest JSON results when preceded by stdout/build logs', () => {
      const mockWithLogs =
        'transforming...\n✓ 10 modules transformed.\nrendering chunks...\n' +
        JSON.stringify({
          numTotalTestSuites: 1,
          numPassedTestSuites: 1,
          numFailedTestSuites: 0,
          numTotalTests: 5,
          numPassedTests: 5,
          numFailedTests: 0,
          numPendingTests: 0,
          numTodoTests: 0,
          testResults: [{ name: 'sample.test.ts', status: 'passed' }],
        });

      const parsed = parseVitestJson(mockWithLogs);
      expect(parsed.totalFiles).toBe(1);
      expect(parsed.passedFiles).toBe(1);
      expect(parsed.passedTests).toBe(5);
      expect(parsed.success).toBe(true);
    });

    it('handles test failures in vitest JSON results', () => {
      const mockFailureOutput = JSON.stringify({
        numTotalTestSuites: 2,
        numPassedTestSuites: 1,
        numFailedTestSuites: 1,
        numTotalTests: 10,
        numPassedTests: 8,
        numFailedTests: 2,
        numPendingTests: 0,
        success: false,
        testResults: [
          {
            name: '/repo/tests/unit/failed.test.ts',
            status: 'failed',
            assertionResults: [
              { title: 'broken test', status: 'failed', failureMessages: ['Expected true'] },
            ],
          },
        ],
      });

      const parsed = parseVitestJson(mockFailureOutput);
      expect(parsed.failedFiles).toBe(1);
      expect(parsed.failedTests).toBe(2);
      expect(parsed.success).toBe(false);
    });

    it('gracefully handles malformed or non-JSON output', () => {
      const parsed = parseVitestJson('Fatal error: out of memory');
      expect(parsed.success).toBe(false);
      expect(parsed.totalFiles).toBe(0);
      expect(parsed.parseError).toBeDefined();
    });

    it('handles empty JSON object safely', () => {
      const parsed = parseVitestJson('{}');
      expect(parsed.totalFiles).toBe(0);
      expect(parsed.passedTests).toBe(0);
      expect(parsed.failedTests).toBe(0);
      expect(parsed.success).toBe(true);
    });
  });

  describe('formatDuration', () => {
    it('formats millisecond durations', () => {
      expect(formatDuration(450)).toBe('450ms');
      expect(formatDuration(0)).toBe('0ms');
    });

    it('formats second durations', () => {
      expect(formatDuration(1500)).toBe('1.5s');
      expect(formatDuration(10200)).toBe('10.2s');
    });
  });

  describe('formatDetail', () => {
    it('formats test details with parsed metrics', () => {
      const detail = formatDetail('test', {
        exitCode: 0,
        durationMs: 4500,
        parsedTest: {
          totalFiles: 16,
          passedFiles: 16,
          failedFiles: 0,
          totalTests: 191,
          passedTests: 190,
          failedTests: 0,
          skippedTests: 1,
          expectedFailTests: 0,
          success: true,
        },
      });
      expect(detail).toBe('190 passed | 1 skipped (16 files, 4.5s)');
    });

    it('formats test details when failures and expected failures exist', () => {
      const detail = formatDetail('test', {
        exitCode: 1,
        durationMs: 3200,
        parsedTest: {
          totalFiles: 15,
          passedFiles: 13,
          failedFiles: 2,
          totalTests: 184,
          passedTests: 180,
          failedTests: 2,
          skippedTests: 1,
          expectedFailTests: 1,
          success: false,
        },
      });
      expect(detail).toBe('180 passed | 1 skipped | 1 expected-fail | 2 failed (15 files, 3.2s)');
    });

    it('formats typecheck, lint, and format details', () => {
      expect(formatDetail('typecheck', { exitCode: 0, durationMs: 800 })).toBe('0 errors (800ms)');
      expect(formatDetail('typecheck', { exitCode: 1, durationMs: 1200 })).toBe(
        'typecheck errors (1.2s)'
      );
      expect(formatDetail('lint', { exitCode: 0, durationMs: 1100 })).toBe(
        '0 errors, 0 warnings (1.1s)'
      );
      expect(formatDetail('format', { exitCode: 0, durationMs: 500 })).toBe('clean (500ms)');
    });

    it('formats ext:lint, warnings, lockfile age, and fixture scripts', () => {
      expect(
        formatDetail('ext:lint', {
          exitCode: 0,
          durationMs: 2500,
          stdout: 'warnings 1\nMISSING_DATA_COLLECTION_PERMISSIONS',
        })
      ).toBe('0 errors, 1 warning (MISSING_DATA_COLLECTION_PERMISSIONS; 2.5s)');

      expect(formatDetail('check-ext-warnings', { exitCode: 0, durationMs: 200 })).toBe(
        'PASS: allowed warnings verified (200ms)'
      );

      expect(formatDetail('check-lockfile-age', { exitCode: 0, durationMs: 15000 })).toBe(
        'all dependencies verified <= cutoff (15.0s)'
      );

      expect(
        formatDetail('test-fixture-equivalence', {
          exitCode: 0,
          durationMs: 100,
          stdout: 'SKIPPED: private/ not present',
        })
      ).toBe('SKIPPED cleanly (local-only check; 100ms)');

      expect(
        formatDetail('test-identity-leak', {
          exitCode: 0,
          durationMs: 100,
          stdout:
            'NOTICE: private/ directory is not present; skipping local HAR identity extraction.',
        })
      ).toBe('NOTICE: skipped cleanly (no private/; 100ms)');

      expect(
        formatDetail('test-fixture-structure', {
          exitCode: 0,
          durationMs: 250,
          stdout: 'Total fixtures verified: 12 / 12',
        })
      ).toBe('12/12 fixtures pass structural validation (250ms)');
    });

    it('formats audit results with non-blocking indication', () => {
      const report = (total: number, critical = 0, moderate = 0) =>
        JSON.stringify({ metadata: { vulnerabilities: { total, critical, moderate } } });

      expect(
        formatDetail('npm audit (prod)', { exitCode: 0, durationMs: 900, stdout: report(0) })
      ).toBe('found 0 vulnerabilities (900ms)');
      expect(
        formatDetail('npm audit (full)', {
          exitCode: 1,
          durationMs: 1200,
          nonBlocking: true,
          stdout: report(3, 2, 1),
        })
      ).toBe('found 3 vulnerabilities (2 critical, 1 moderate) (non-blocking) (1.2s)');
      expect(
        formatDetail('npm audit (prod)', {
          exitCode: 1,
          durationMs: 4000,
          stdout: JSON.stringify({ error: { code: 'EAI_AGAIN' } }),
        })
      ).toBe('audit could not complete [EAI_AGAIN] (4.0s)');
    });
  });

  it('reports the registry reason separately from a verification process timeout', () => {
    expect(
      formatDetail('check-lockfile-age', {
        exitCode: 1,
        durationMs: 1800,
        stderr:
          'FAILED with 1 error(s):\n  - Could not read npm registry metadata for alpha: EAI_AGAIN',
      })
    ).toBe('Could not read npm registry metadata for alpha: EAI_AGAIN (1.8s)');
    expect(
      formatDetail('check-lockfile-age', {
        exitCode: 1,
        durationMs: 120000,
        timedOut: true,
      })
    ).toBe('timed out (120.0s)');
  });

  describe('renderTable', () => {
    it('renders a valid markdown table with exact headers', () => {
      const rows = [
        {
          name: 'typecheck',
          command: 'npm run typecheck',
          exitCode: 0,
          detail: '0 errors (1.2s)',
          blocking: true,
        },
        {
          name: 'lint',
          command: 'npm run lint',
          exitCode: 0,
          detail: '0 errors, 0 warnings (1.8s)',
          blocking: true,
        },
        {
          name: 'test',
          command: 'npm test -- --reporter=json',
          exitCode: 0,
          detail: '190 passed | 1 skipped (16 files, 8.5s)',
          blocking: true,
        },
      ];

      const table = renderTable(rows);
      expect(table).toContain('| check | command | exit | detail |');
      expect(table).toContain('| :--- | :--- | :---: | :--- |');
      expect(table).toContain('| typecheck | `npm run typecheck` | 0 | 0 errors (1.2s) |');
      expect(table).toContain(
        '| test | `npm test -- --reporter=json` | 0 | 190 passed \\| 1 skipped (16 files, 8.5s) |'
      );
    });
  });
});
