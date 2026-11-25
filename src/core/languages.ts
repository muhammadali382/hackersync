/**
 * src/core/languages.ts
 *
 * Maps HackerRank language IDs to file extensions and human-readable labels.
 * Pure TypeScript, zero external dependencies.
 * Observed IDs from recordings: pypy3 -> py, cpp/cpp14/cpp20 -> cpp.
 * Unknown IDs fall back to .txt with known: false.
 */

export interface LanguageInfo {
  ext: string;
  label: string;
  known: boolean;
}

export const OBSERVED_LANGUAGES: Record<string, { ext: string; label: string }> = {
  pypy: { ext: 'py', label: 'PyPy' },
  pypy3: { ext: 'py', label: 'PyPy 3' },
  cpp: { ext: 'cpp', label: 'C++' },
  cpp14: { ext: 'cpp', label: 'C++14' },
  cpp20: { ext: 'cpp', label: 'C++20' },
  python: { ext: 'py', label: 'Python' },
  python3: { ext: 'py', label: 'Python 3' },
  java: { ext: 'java', label: 'Java' },
  java8: { ext: 'java', label: 'Java 8' },
  java15: { ext: 'java', label: 'Java 15' },
  c: { ext: 'c', label: 'C' },
  csharp: { ext: 'cs', label: 'C#' },
  javascript: { ext: 'js', label: 'JavaScript' },
  typescript: { ext: 'ts', label: 'TypeScript' },
  ruby: { ext: 'rb', label: 'Ruby' },
  go: { ext: 'go', label: 'Go' },
  kotlin: { ext: 'kt', label: 'Kotlin' },
  php: { ext: 'php', label: 'PHP' },
  perl: { ext: 'pl', label: 'Perl' },
  haskell: { ext: 'hs', label: 'Haskell' },
  clojure: { ext: 'clj', label: 'Clojure' },
  scala: { ext: 'scala', label: 'Scala' },
  lua: { ext: 'lua', label: 'Lua' },
  erlang: { ext: 'erl', label: 'Erlang' },
  objectivec: { ext: 'm', label: 'Objective-C' },
  cobol: { ext: 'cbl', label: 'COBOL' },
};

export const ALLOWED_EXTENSIONS = new Set<string>([
  'py',
  'cpp',
  'java',
  'c',
  'cs',
  'js',
  'ts',
  'rb',
  'go',
  'kt',
  'php',
  'pl',
  'hs',
  'clj',
  'scala',
  'lua',
  'erl',
  'm',
  'cbl',
  'txt',
]);

/**
 * Resolves a HackerRank language ID to its file extension and label.
 * Unknown IDs fall back to .txt with known: false.
 */
export function resolveLanguage(langId: string | undefined | null): LanguageInfo {
  if (!langId || typeof langId !== 'string') {
    return { ext: 'txt', label: 'Unknown', known: false };
  }

  const normalized = langId.trim().toLowerCase();
  const entry = OBSERVED_LANGUAGES[normalized];
  if (entry) {
    return {
      ext: entry.ext,
      label: entry.label,
      known: true,
    };
  }

  return {
    ext: 'txt',
    label: langId,
    known: false,
  };
}

export function isKnownLanguage(langId: string | undefined | null): boolean {
  return resolveLanguage(langId).known;
}
