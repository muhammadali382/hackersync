import { describe, it, expect } from 'vitest';
import * as crypto from 'node:crypto';
import { computeSolutionHash, normalizeCode, sha256Hex } from '../../src/core/hash.ts';

describe('src/core/hash.ts (P4-T1)', () => {
  it('computes standard NIST SHA-256 digests matching Node crypto', () => {
    for (const sample of ['', 'abc', 'hello world\n', 'def solve():\n    return 42']) {
      const expected = crypto.createHash('sha256').update(sample, 'utf8').digest('hex');
      expect(sha256Hex(sample)).toBe(expected);
    }
  });

  it('normalizes BOM, CRLF/CR/LF, and trailing whitespace while preserving indentation', () => {
    const lf = 'def solve():\n    print("hi")\n';
    const crlfBom = '\uFEFFdef solve():   \r\n    print("hi")\t \r\n\r\n';
    const crOnly = 'def solve():\r    print("hi")  \r';

    expect(normalizeCode(crlfBom)).toBe(normalizeCode(lf));
    expect(normalizeCode(crOnly)).toBe(normalizeCode(lf));
    expect(normalizeCode(lf)).toBe('def solve():\n    print("hi")');
  });

  it('produces identical hashes across CRLF/LF, trailing whitespace, and BOM', () => {
    const base = {
      code: 'def solve():\n    return 1\n',
      language: 'pypy3',
      slug: 'py-hello-world',
      templateVersion: 1,
    };

    const variant = {
      code: '\uFEFFdef solve():  \t\r\n    return 1   \r\n\n',
      language: 'pypy3',
      slug: 'py-hello-world',
      templateVersion: 1,
    };

    const h1 = computeSolutionHash(base);
    const h2 = computeSolutionHash(variant);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
    expect(h1).toBe(h2);
  });

  it('changes hash when code, language, slug, or templateVersion changes', () => {
    const base = {
      code: 'print(1)',
      language: 'pypy3',
      slug: 'py-hello-world',
      templateVersion: 1,
    };

    const hBase = computeSolutionHash(base);
    expect(computeSolutionHash({ ...base, code: 'print(2)' })).not.toBe(hBase);
    expect(computeSolutionHash({ ...base, language: 'python3' })).not.toBe(hBase);
    expect(computeSolutionHash({ ...base, slug: 'py-if-else' })).not.toBe(hBase);
    expect(computeSolutionHash({ ...base, templateVersion: 2 })).not.toBe(hBase);
  });
});
