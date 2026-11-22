#!/usr/bin/env node
/**
 * scripts/check-ext-warnings.mjs
 *
 * Validates web-ext lint output against an allowlist of known warning codes.
 * Ensures zero errors and fails if any unexpected warning code is emitted.
 */

import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { resolve } from 'node:path';
import process from 'node:process';

export const ALLOWED_WARNING_CODES = new Set([
  'MISSING_DATA_COLLECTION_PERMISSIONS',
  'DANGEROUS_EVAL',
]);

export function verifyExtWarnings(distDir = resolve(process.cwd(), 'dist')) {
  const webExtBin = resolve(process.cwd(), 'node_modules', '.bin', 'web-ext');
  let output;
  try {
    output = execFileSync(webExtBin, ['lint', '--source-dir', distDir, '--output', 'json'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    output = err.stdout?.toString() || '';
    if (!output) {
      throw err;
    }
  }

  const result = JSON.parse(output);
  const errorCount = result.summary?.errors ?? result.errors?.length ?? 0;
  if (errorCount > 0) {
    throw new Error(`web-ext lint reported ${errorCount} error(s).`);
  }

  const warnings = result.warnings || [];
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
