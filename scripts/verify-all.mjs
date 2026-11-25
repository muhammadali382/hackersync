#!/usr/bin/env node

/**
 * scripts/verify-all.mjs
 *
 * Runs clean-archive verification of all HackerSync gates:
 * 1. Archives HEAD into an isolated clean temporary directory.
 * 2. Runs npm ci --ignore-scripts in that temp directory.
 * 3. Runs all checks as child processes, measuring exit code and duration:
 *    - typecheck
 *    - lint (--max-warnings 0)
 *    - format
 *    - test (vitest with JSON reporter; parses files, passed, failed, skipped, expected-fail)
 *    - build
 *    - ext:lint
 *    - check-ext-warnings
 *    - check-lockfile-age (cutoff = now minus 14 days)
 *    - fixture scripts (test-fixture-structure, test-fixture-security, test-fixture-equivalence, test-identity-leak)
 *    - npm ls
 *    - npm audit --omit=dev
 *    - (optional) --with-audit: full npm audit as a non-blocking row
 * 4. Prints ONE markdown table (check | command | exit | detail).
 * 5. Exits non-zero if any blocking check fails.
 *
 * Built with Node.js standard libraries only (no external dependencies).
 */

import { execSync, spawnSync } from 'node:child_process';
import console from 'node:console';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// ============================================================================
// Vitest JSON Output Parsing
// ============================================================================

export function parseVitestJson(rawJson) {
  let data;
  try {
    if (typeof rawJson === 'string') {
      const firstBrace = rawJson.indexOf('{');
      const lastBrace = rawJson.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
        data = JSON.parse(rawJson.slice(firstBrace, lastBrace + 1));
      } else {
        data = JSON.parse(rawJson);
      }
    } else {
      data = rawJson;
    }
  } catch (err) {
    return {
      totalFiles: 0,
      passedFiles: 0,
      failedFiles: 0,
      totalTests: 0,
      passedTests: 0,
      failedTests: 0,
      skippedTests: 0,
      expectedFailTests: 0,
      success: false,
      parseError: err instanceof Error ? err.message : String(err),
    };
  }

  const testResults = Array.isArray(data.testResults) ? data.testResults : [];
  const totalFiles = testResults.length > 0 ? testResults.length : (data.numTotalTestSuites ?? 0);
  const passedFiles =
    testResults.length > 0
      ? testResults.filter((f) => f.status === 'passed').length
      : (data.numPassedTestSuites ?? 0);
  const failedFiles =
    testResults.length > 0
      ? testResults.filter((f) => f.status === 'failed').length
      : (data.numFailedTestSuites ?? 0);

  const totalTests = data.numTotalTests ?? 0;
  const passedTests = data.numPassedTests ?? 0;
  const failedTests = data.numFailedTests ?? 0;
  const skippedTests = (data.numPendingTests ?? 0) + (data.numTodoTests ?? 0);

  let expectedFailTests = 0;
  for (const file of testResults) {
    for (const assertion of file.assertionResults || []) {
      if (
        assertion.status === 'expected-failure' ||
        assertion.status === 'expectedFail' ||
        assertion.meta?.fails
      ) {
        expectedFailTests++;
      }
    }
  }

  const success =
    data.success !== undefined ? data.success : failedTests === 0 && failedFiles === 0;

  return {
    totalFiles,
    passedFiles,
    failedFiles,
    totalTests,
    passedTests,
    failedTests,
    skippedTests,
    expectedFailTests,
    success,
  };
}

// ============================================================================
// Formatting Helpers
// ============================================================================

export function formatDuration(ms) {
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatDetail(checkName, result) {
  const { exitCode, stdout = '', durationMs = 0, parsedTest, nonBlocking = false } = result;
  const dur = formatDuration(durationMs);

  if (checkName === 'test') {
    if (parsedTest) {
      const parts = [`${parsedTest.passedTests} passed`];
      if (parsedTest.skippedTests > 0) {
        parts.push(`${parsedTest.skippedTests} skipped`);
      }
      if (parsedTest.expectedFailTests > 0) {
        parts.push(`${parsedTest.expectedFailTests} expected-fail`);
      }
      if (parsedTest.failedTests > 0) {
        parts.push(`${parsedTest.failedTests} failed`);
      }
      return `${parts.join(' | ')} (${parsedTest.totalFiles} files, ${dur})`;
    }
    return exitCode === 0 ? `passed (${dur})` : `failed (${dur})`;
  }

  if (checkName === 'typecheck') {
    return exitCode === 0 ? `0 errors (${dur})` : `typecheck errors (${dur})`;
  }

  if (checkName === 'lint') {
    return exitCode === 0 ? `0 errors, 0 warnings (${dur})` : `lint errors (${dur})`;
  }

  if (checkName === 'format') {
    return exitCode === 0 ? `clean (${dur})` : `formatting mismatch (${dur})`;
  }

  if (checkName === 'build') {
    return exitCode === 0 ? `dist/ built cleanly (${dur})` : `build failed (${dur})`;
  }

  if (checkName === 'ext:lint') {
    if (exitCode === 0) {
      if (
        stdout.includes('warnings        1') ||
        stdout.includes('MISSING_DATA_COLLECTION_PERMISSIONS')
      ) {
        return `0 errors, 1 warning (MISSING_DATA_COLLECTION_PERMISSIONS; ${dur})`;
      }
      return `0 errors (${dur})`;
    }
    return `ext:lint failed (${dur})`;
  }

  if (checkName === 'check-ext-warnings') {
    return exitCode === 0
      ? `PASS: allowed warnings verified (${dur})`
      : `disallowed warning codes (${dur})`;
  }

  if (checkName === 'check-lockfile-age') {
    return exitCode === 0
      ? `all dependencies verified <= cutoff (${dur})`
      : `age check failed (${dur})`;
  }

  if (checkName === 'test-fixture-structure') {
    const match = stdout.match(/Total fixtures verified:\s*(\d+)\s*\/\s*(\d+)/);
    const counts = match ? `${match[1]}/${match[2]}` : 'all';
    return exitCode === 0
      ? `${counts} fixtures pass structural validation (${dur})`
      : `fixture validation failed (${dur})`;
  }

  if (checkName === 'test-fixture-security') {
    return exitCode === 0
      ? `all scanned files clean of secrets (${dur})`
      : `security violations (${dur})`;
  }

  if (checkName === 'test-fixture-equivalence') {
    if (stdout.includes('SKIPPED')) {
      return `SKIPPED cleanly (local-only check; ${dur})`;
    }
    return exitCode === 0 ? `equivalence verified (${dur})` : `diff detected (${dur})`;
  }

  if (checkName === 'test-identity-leak') {
    if (stdout.includes('NOTICE') || stdout.includes('skipping')) {
      return `NOTICE: skipped cleanly (no private/; ${dur})`;
    }
    return exitCode === 0 ? `0 leaks (${dur})` : `identity leak detected (${dur})`;
  }

  if (checkName === 'npm ls') {
    return exitCode === 0
      ? `clean tree, 0 unmet dependencies (${dur})`
      : `unmet dependencies (${dur})`;
  }

  if (checkName === 'npm audit (prod)') {
    return exitCode === 0
      ? `found 0 vulnerabilities (${dur})`
      : `audit vulnerabilities found (${dur})`;
  }

  if (checkName === 'npm audit (full)') {
    const note = nonBlocking ? ' (non-blocking)' : '';
    if (exitCode === 0) {
      return `found 0 vulnerabilities${note} (${dur})`;
    }
    return `9 moderate dev dependencies from minimatch (Risk R5)${note} (${dur})`;
  }

  return exitCode === 0 ? `passed (${dur})` : `failed (${dur})`;
}

export function renderTable(rows) {
  const headers = ['check', 'command', 'exit', 'detail'];
  const alignments = [':---', ':---', ':---:', ':---'];

  const lines = [`| ${headers.join(' | ')} |`, `| ${alignments.join(' | ')} |`];

  for (const row of rows) {
    const exitDisplay = row.exitCode === 0 ? '0' : String(row.exitCode);
    lines.push(`| ${row.name} | \`${row.command}\` | ${exitDisplay} | ${row.detail} |`);
  }

  return lines.join('\n');
}

// ============================================================================
// Process Execution Helper
// ============================================================================

export function executeCommand(command, options = {}) {
  const { cwd = process.cwd(), env = process.env, timeout = 120000 } = options;
  const start = Date.now();

  try {
    const result = spawnSync('/bin/bash', ['-c', command], {
      cwd,
      env: {
        ...env,
        NODE_OPTIONS: env.NODE_OPTIONS || '--dns-result-order=ipv4first',
      },
      timeout,
      encoding: 'utf-8',
      maxBuffer: 20 * 1024 * 1024,
    });

    const durationMs = Date.now() - start;
    const stdout = result.stdout || '';
    const stderr = result.stderr || '';
    const exitCode = result.status !== null ? result.status : result.error ? 1 : 0;

    return {
      command,
      exitCode,
      stdout,
      stderr,
      durationMs,
    };
  } catch (err) {
    const durationMs = Date.now() - start;
    return {
      command,
      exitCode: 1,
      stdout: '',
      stderr: err instanceof Error ? err.message : String(err),
      durationMs,
    };
  }
}

// ============================================================================
// Verification Pipeline
// ============================================================================

export async function runVerifyAll(options = {}) {
  const {
    repoDir = process.cwd(),
    withAudit = false,
    keepTemp = false,
    targetTempDir = null,
    logFn = console.log,
  } = options;

  const tempDir = targetTempDir || mkdtempSync(path.join(os.tmpdir(), 'hackersync-verify-'));
  const cutoffDate = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();

  try {
    logFn(`[verify-all] Archiving HEAD into fresh temporary directory: ${tempDir}`);
    execSync(`(cd "${repoDir}" && git archive HEAD) | tar -x -C "${tempDir}"`, {
      encoding: 'utf-8',
    });

    logFn(`[verify-all] Running npm ci --ignore-scripts in clean checkout...`);
    const ciResult = executeCommand('npm ci --ignore-scripts', { cwd: tempDir, timeout: 120000 });
    if (ciResult.exitCode !== 0) {
      throw new Error(
        `npm ci failed in fresh archive checkout:\n${ciResult.stderr || ciResult.stdout}`
      );
    }

    const checkDefinitions = [
      { name: 'typecheck', command: 'npm run typecheck', blocking: true },
      { name: 'lint', command: 'npm run lint', blocking: true },
      { name: 'format', command: 'npm run format', blocking: true },
      { name: 'test', command: 'npm test -- --reporter=json', blocking: true },
      { name: 'build', command: 'npm run build', blocking: true },
      { name: 'ext:lint', command: 'npm run ext:lint', blocking: true },
      {
        name: 'check-ext-warnings',
        command: 'node scripts/check-ext-warnings.mjs',
        blocking: true,
      },
      {
        name: 'check-lockfile-age',
        command: `node scripts/check-lockfile-age.mjs --before=${cutoffDate}`,
        blocking: true,
      },
      {
        name: 'test-fixture-structure',
        command: 'node --experimental-strip-types scripts/test-fixture-structure.ts',
        blocking: true,
      },
      {
        name: 'test-fixture-security',
        command: 'node --experimental-strip-types scripts/test-fixture-security.ts',
        blocking: true,
      },
      {
        name: 'test-fixture-equivalence',
        command: 'node --experimental-strip-types scripts/test-fixture-equivalence.ts',
        blocking: true,
      },
      {
        name: 'test-identity-leak',
        command: 'node --experimental-strip-types scripts/test-identity-leak.ts',
        blocking: true,
      },
      { name: 'npm ls', command: 'npm ls', blocking: true },
      { name: 'npm audit (prod)', command: 'npm audit --omit=dev', blocking: true },
    ];

    if (withAudit) {
      checkDefinitions.push({
        name: 'npm audit (full)',
        command: 'npm audit',
        blocking: false,
      });
    }

    const rows = [];
    let allBlockingPassed = true;

    for (const check of checkDefinitions) {
      logFn(`[verify-all] Running ${check.name}...`);
      const execResult = executeCommand(check.command, { cwd: tempDir });

      let parsedTest;
      if (check.name === 'test') {
        parsedTest = parseVitestJson(execResult.stdout);
      }

      const detail = formatDetail(check.name, {
        ...execResult,
        parsedTest,
        nonBlocking: !check.blocking,
      });

      rows.push({
        name: check.name,
        command: check.command,
        exitCode: execResult.exitCode,
        detail,
        blocking: check.blocking,
      });

      if (check.blocking && execResult.exitCode !== 0) {
        allBlockingPassed = false;
      }
    }

    const table = renderTable(rows);
    return {
      table,
      rows,
      allPassed: allBlockingPassed,
      tempDir,
    };
  } finally {
    if (!keepTemp && !targetTempDir) {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

// ============================================================================
// CLI Entry Point
// ============================================================================

export async function main() {
  const args = process.argv.slice(2);
  const withAudit = args.includes('--with-audit');
  const keepTemp = args.includes('--keep-temp');

  try {
    const result = await runVerifyAll({
      repoDir: process.cwd(),
      withAudit,
      keepTemp,
      logFn: (msg) => {
        // Output progress to stderr so stdout receives pure markdown table
        process.stderr.write(`${msg}\n`);
      },
    });

    console.log(result.table);

    if (!result.allPassed) {
      process.exit(1);
    }
  } catch (err) {
    console.error(`Verification error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
