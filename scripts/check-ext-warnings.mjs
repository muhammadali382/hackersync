#!/usr/bin/env node
/**
 * scripts/check-ext-warnings.mjs
 *
 * Validates web-ext lint output against an allowlist of known warning codes.
 * Ensures zero errors and fails if any unexpected warning code is emitted.
 */

import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';

export const ALLOWED_WARNING_CODES = new Set();

export function verifyExtWarnings(distDir = resolve(process.cwd(), 'dist')) {
  const webExtBin = resolve(process.cwd(), 'node_modules', '.bin', 'web-ext');
  const directory = mkdtempSync(join(tmpdir(), 'hackersync-lint-report-'));
  const reportPath = join(directory, 'lint.json');
  const report = openSync(reportPath, 'w');
  let lint;
  let result;
  try {
    // Capture the complete JSON even when the CLI exits without draining a stdout pipe.
    lint = spawnSync(webExtBin, ['lint', '--source-dir', distDir, '--output', 'json'], {
      stdio: ['ignore', report, 'inherit'],
    });
    if (lint.error) throw lint.error;
    const output = readFileSync(reportPath, 'utf8');
    if (!output.trim()) throw new Error('web-ext lint did not produce a JSON report.');
    result = JSON.parse(output);
  } finally {
    closeSync(report);
    rmSync(directory, { recursive: true, force: true });
  }

  if (lint.status !== 0) throw new Error('web-ext lint did not exit successfully.');
  return validateLintReport(result);
}

export function validateLintReport(result) {
  if (
    !Array.isArray(result?.errors) ||
    !Array.isArray(result?.warnings) ||
    result.summary?.warnings !== result.warnings.length ||
    result.summary?.errors !== result.errors.length
  ) {
    throw new Error('Incomplete or inconsistent web-ext lint report.');
  }
  const errorCount = result.errors.length;
  if (errorCount > 0) {
    throw new Error(`web-ext lint reported ${errorCount} error(s).`);
  }

  const warnings = result.warnings;
  const actualCodes = warnings.map((w) => w.code);
  const unexpected = actualCodes.filter((c) => !ALLOWED_WARNING_CODES.has(c));

  if (unexpected.length > 0) {
    throw new Error(
      `Unexpected web-ext lint warning codes detected: ${unexpected.join(', ')}. Expected only: ${[...ALLOWED_WARNING_CODES].join(', ')}`
    );
  }

  return {
    valid: true,
    warningCodes: actualCodes,
    warningsCount: warnings.length,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const res = verifyExtWarnings();
    console.log(
      `PASS: web-ext lint has 0 errors and ${res.warningsCount} expected warning(s): ${res.warningCodes.join(', ')}`
    );
    process.exit(0);
  } catch (err) {
    console.error(`FAIL: ${err.message}`);
    process.exit(1);
  }
}
