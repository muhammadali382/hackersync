import { describe, expect, it } from 'vitest';
import { isKnownLanguage, resolveLanguage } from '../../src/core/languages.ts';

describe('src/core/languages.ts', () => {
  it('resolves empirically observed HackerRank language IDs', () => {
    const pypy = resolveLanguage('pypy3');
    expect(pypy).toEqual({ ext: 'py', label: 'PyPy 3', known: true });

    const cpp = resolveLanguage('cpp');
    expect(cpp).toEqual({ ext: 'cpp', label: 'C++', known: true });

    const cpp14 = resolveLanguage('cpp14');
    expect(cpp14).toEqual({ ext: 'cpp', label: 'C++14', known: true });

    const cpp20 = resolveLanguage('cpp20');
    expect(cpp20).toEqual({ ext: 'cpp', label: 'C++20', known: true });
  });

  it('resolves other standard programming languages including IDs observed in challenge templates (P3-T6)', () => {
    expect(resolveLanguage('python')).toEqual({ ext: 'py', label: 'Python', known: true });
    expect(resolveLanguage('python3')).toEqual({ ext: 'py', label: 'Python 3', known: true });
    expect(resolveLanguage('pypy')).toEqual({ ext: 'py', label: 'PyPy', known: true });
    expect(resolveLanguage('java')).toEqual({ ext: 'java', label: 'Java', known: true });
    expect(resolveLanguage('c')).toEqual({ ext: 'c', label: 'C', known: true });
    expect(resolveLanguage('javascript')).toEqual({ ext: 'js', label: 'JavaScript', known: true });
    expect(resolveLanguage('typescript')).toEqual({ ext: 'ts', label: 'TypeScript', known: true });
    expect(resolveLanguage('go')).toEqual({ ext: 'go', label: 'Go', known: true });
    expect(resolveLanguage('kotlin')).toEqual({ ext: 'kt', label: 'Kotlin', known: true });
    expect(resolveLanguage('haskell')).toEqual({ ext: 'hs', label: 'Haskell', known: true });
    expect(resolveLanguage('scala')).toEqual({ ext: 'scala', label: 'Scala', known: true });
    expect(resolveLanguage('objectivec')).toEqual({
      ext: 'm',
      label: 'Objective-C',
      known: true,
    });
  });

  it('falls back to .txt with known: false for unknown or unobserved languages', () => {
    const unknown = resolveLanguage('brainfuck');
    expect(unknown).toEqual({ ext: 'txt', label: 'brainfuck', known: false });

    const weird = resolveLanguage('custom_lang_v99');
    expect(weird).toEqual({ ext: 'txt', label: 'custom_lang_v99', known: false });
  });

  it('handles null, undefined, and empty inputs gracefully', () => {
    expect(resolveLanguage(null)).toEqual({ ext: 'txt', label: 'Unknown', known: false });
    expect(resolveLanguage(undefined)).toEqual({ ext: 'txt', label: 'Unknown', known: false });
    expect(resolveLanguage('')).toEqual({ ext: 'txt', label: 'Unknown', known: false });
  });

  it('isKnownLanguage accurately reports support status', () => {
    expect(isKnownLanguage('pypy3')).toBe(true);
    expect(isKnownLanguage('cpp20')).toBe(true);
    expect(isKnownLanguage('unknown_xyz')).toBe(false);
    expect(isKnownLanguage('')).toBe(false);
  });
});
