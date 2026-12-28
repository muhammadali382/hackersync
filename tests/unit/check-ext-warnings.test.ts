import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { build } from 'vite';
import { createViteConfig } from '../../vite.config.ts';
import { ALLOWED_WARNING_CODES, verifyExtWarnings } from '../../scripts/check-ext-warnings.mjs';

describe('scripts/check-ext-warnings.mjs', () => {
  let tmpDistDir: string;

  beforeAll(async () => {
    tmpDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hackersync-ext-lint-'));
    await build({ configFile: false, ...createViteConfig({ outDir: tmpDistDir, isDev: false }) });
  }, 30000);

  afterAll(() => {
    if (tmpDistDir) {
      fs.rmSync(tmpDistDir, { recursive: true, force: true });
    }
  });

  it('defines the allowed web-ext warning codes', () => {
    expect(ALLOWED_WARNING_CODES).toEqual(new Set());
  });

  it('verifies that current dist/ contains only allowed warning codes and 0 errors', () => {
    const result = verifyExtWarnings(tmpDistDir);
    expect(result.valid).toBe(true);
    for (const code of result.warningCodes) {
      expect(ALLOWED_WARNING_CODES.has(code)).toBe(true);
    }
  }, 30000);
});

it('rejects a warning count without corresponding details', async () => {
  const { validateLintReport } = await import('../../scripts/check-ext-warnings.mjs');
  expect(validateLintReport).toBeTypeOf('function');
  expect(() =>
    validateLintReport({ summary: { errors: 0, warnings: 1 }, errors: [], warnings: [] })
  ).toThrow();
  expect(() => validateLintReport({})).toThrow();
});
