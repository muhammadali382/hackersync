#!/usr/bin/env node

/**
 * scripts/assert-prod-dist.mjs
 *
 * Asserts that the dist/ directory is a strict production build:
 * 1. dist/DEV_BUILD marker file must NOT exist.
 * 2. dist/manifest.json name must NOT contain '(DEV)'.
 *
 * Exits 0 if valid production build, exits 1 otherwise.
 */

import console from 'node:console';
import * as fs from 'node:fs';
import * as path from 'node:path';
import process from 'node:process';

export function assertProdDist(distDir = path.resolve(process.cwd(), 'dist')) {
  const errors = [];

  const devBuildPath = path.join(distDir, 'DEV_BUILD');
  if (fs.existsSync(devBuildPath)) {
    errors.push(`DEV_BUILD marker file found at ${devBuildPath}`);
  }

  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    errors.push(`manifest.json not found in ${distDir}`);
  } else {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      if (typeof manifest.name === 'string' && manifest.name.includes('(DEV)')) {
        errors.push(`manifest.json has dev name: "${manifest.name}"`);
      }
    } catch (err) {
      errors.push(
        `Failed to parse manifest.json: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

const isDirectExecution =
  process.argv[1] &&
  (process.argv[1].endsWith('assert-prod-dist.mjs') ||
    import.meta.url.endsWith(path.basename(process.argv[1])));

if (isDirectExecution) {
  const result = assertProdDist();
  if (!result.valid) {
    console.error('assert-prod-dist failed: dist is not a clean production build:');
    for (const err of result.errors) {
      console.error(` - ${err}`);
    }
    process.exit(1);
  }
  console.log('assert-prod-dist: dist/ verified as production build.');
}
