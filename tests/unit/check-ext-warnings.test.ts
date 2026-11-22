import { describe, expect, it } from 'vitest';
import { ALLOWED_WARNING_CODES, verifyExtWarnings } from '../../scripts/check-ext-warnings.mjs';

describe('scripts/check-ext-warnings.mjs', () => {
  it('defines the allowed web-ext warning codes', () => {
    expect(ALLOWED_WARNING_CODES).toEqual(
      new Set(['MISSING_DATA_COLLECTION_PERMISSIONS', 'DANGEROUS_EVAL'])
    );
  });

  it('verifies that current dist/ contains only allowed warning codes and 0 errors', () => {
    const result = verifyExtWarnings();
    expect(result.valid).toBe(true);
    for (const code of result.warningCodes) {
      expect(ALLOWED_WARNING_CODES.has(code)).toBe(true);
    }
  });
});
