import { describe, expect, it } from 'vitest';
import {
  ALLOWS_EVAL_REPLACEMENT,
  ALLOWS_EVAL_TARGET,
  DOC_COMPILE_REPLACEMENT,
  DOC_COMPILE_TARGET,
  EXPECTED_ZOD_VERSION,
  zodEvalPatchPlugin,
} from '../../build/plugins/zod-eval-patch.ts';

describe('build/plugins/zod-eval-patch.ts', () => {
  it('pins expected zod version to 4.6.7', () => {
    expect(EXPECTED_ZOD_VERSION).toBe('4.6.7');
  });

  it('transforms allowsEval in node_modules/zod/v4/core/util.js', () => {
    const plugin = zodEvalPatchPlugin();
    const mockCode = `header\n${ALLOWS_EVAL_TARGET}\nfooter`;
    const transform = plugin.transform as (
      code: string,
      id: string
    ) => { code: string; map: null } | null;

    const result = transform(mockCode, '/path/to/node_modules/zod/v4/core/util.js');
    expect(result).not.toBeNull();
    expect(result!.code).toContain(ALLOWS_EVAL_REPLACEMENT);
    expect(result!.code).not.toContain(ALLOWS_EVAL_TARGET);
    expect(result!.code).not.toContain('const F = Function');
    expect(result!.code).not.toContain('new F(');
  });

  it('transforms Doc.compile in node_modules/zod/v4/core/doc.js', () => {
    const plugin = zodEvalPatchPlugin();
    const mockCode = `header\n${DOC_COMPILE_TARGET}\nfooter`;
    const transform = plugin.transform as (
      code: string,
      id: string
    ) => { code: string; map: null } | null;

    const result = transform(mockCode, '/path/to/node_modules/zod/v4/core/doc.js');
    expect(result).not.toBeNull();
    expect(result!.code).toContain(DOC_COMPILE_REPLACEMENT);
    expect(result!.code).not.toContain(DOC_COMPILE_TARGET);
    expect(result!.code).not.toContain('const F = Function');
    expect(result!.code).not.toContain('new F(');
  });

  it('returns null for non-zod files', () => {
    const plugin = zodEvalPatchPlugin();
    const transform = plugin.transform as (code: string, id: string) => unknown;
    const result = transform('const a = 1;', '/path/to/src/index.ts');
    expect(result).toBeNull();
  });

  it('fails if allowsEval target is missing or modified in util.js', () => {
    const plugin = zodEvalPatchPlugin();
    const transform = plugin.transform as (code: string, id: string) => unknown;
    expect(() => {
      transform('// missing target', '/path/to/node_modules/zod/v4/core/util.js');
    }).toThrow(`zod@${EXPECTED_ZOD_VERSION}`);
  });

  it('fails if Doc.compile target is missing or modified in doc.js', () => {
    const plugin = zodEvalPatchPlugin();
    const transform = plugin.transform as (code: string, id: string) => unknown;
    expect(() => {
      transform('// missing target', '/path/to/node_modules/zod/v4/core/doc.js');
    }).toThrow(`zod@${EXPECTED_ZOD_VERSION}`);
  });

  it('enforce mode throws in buildEnd if expected patches did not occur', () => {
    const plugin = zodEvalPatchPlugin({ enforce: true });
    const buildEnd = plugin.buildEnd as () => void;
    expect(() => {
      buildEnd();
    }).toThrow(`zod@${EXPECTED_ZOD_VERSION}`);
  });
});
