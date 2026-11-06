/// <reference path="./types.d.ts" />
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * CI-safe security audit: verifies all committed fixtures and documentation
 * conform to strict privacy and secret-prevention patterns without requiring
 * raw private HAR files.
 */

// Allow designated extension IDs and local loopback address
const ALLOWED_PATTERNS = [
  'hackersync@muhammadali.dev',
  'hs-spike-s1@muhammadali.dev',
  'hs-spike-s2@muhammadali.dev',
  'hs-spike-s3@muhammadali.dev',
  'hs-spike-s4@muhammadali.dev',
  '127.0.0.1',
  '0.0.0.0',
];

export const CI_FORBIDDEN_RULES: Array<{
  name: string;
  test: (content: string) => boolean;
}> = [
  {
    name: 'Bearer Token',
    test: (c) => /Bearer\s+[A-Za-z0-9._~+/-]{16,}=*/i.test(c),
  },
  {
    name: 'GitHub Token',
    test: (c) => /(?:gh[pous]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{22,})/.test(c),
  },
  {
    name: 'HackerRank Session Cookie',
    test: (c) => /_hrank_session=[a-zA-Z0-9%_-]{8,}/i.test(c),
  },
  {
    name: 'Raw Email Address',
    test: (c) => {
      const matches = c.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
      return matches.some((m) => !ALLOWED_PATTERNS.includes(m.toLowerCase()));
    },
  },
  {
    name: 'Non-Loopback IPv4 Address',
    test: (c) => {
      const matches = c.match(/\b(?:1\d{2}|2[0-4]\d|25[0-5])\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || [];
      return matches.some((m) => !ALLOWED_PATTERNS.includes(m));
    },
  },
  {
    name: 'Unmasked CSRF Token Header',
    test: (c) => /"name":\s*"x-csrf-token",\s*"value":\s*"(?!REDACTED_CSRF_TOKEN)[^"]+"/i.test(c),
  },
  {
    name: 'Unmasked Cookie Header',
    test: (c) => /"name":\s*"(?:cookie|set-cookie)",\s*"value":\s*"(?!REDACTED_COOKIE)[^"]+"/i.test(c),
  },
];

export function runCiSecurityAudit(targetDirs: string[]): {
  success: boolean;
  violations: Array<{ file: string; rule: string }>;
  scannedFiles: number;
} {
  const violations: Array<{ file: string; rule: string }> = [];
  let scannedFiles = 0;

  const walk = (targetPath: string) => {
    if (!fs.existsSync(targetPath)) return;
    const stat = fs.statSync(targetPath);
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(targetPath)) {
        walk(path.join(targetPath, child));
      }
    } else if (stat.isFile()) {
      scannedFiles++;
      const content = fs.readFileSync(targetPath, 'utf-8');
      for (const rule of CI_FORBIDDEN_RULES) {
        if (rule.test(content)) {
          violations.push({ file: targetPath, rule: rule.name });
        }
      }
    }
  };

  for (const dir of targetDirs) {
    walk(dir);
  }

  return {
    success: violations.length === 0,
    violations,
    scannedFiles,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log('Running CI-safe Security and Secret Pattern Audit...\n');

  const targetDirs = [
    path.join(process.cwd(), 'tests', 'fixtures'),
    path.join(process.cwd(), 'docs'),
    path.join(process.cwd(), 'spikes'),
  ];

  const result = runCiSecurityAudit(targetDirs);
  console.log(`Scanned ${result.scannedFiles} file(s) across tests/fixtures/, docs/, and spikes/.`);

  if (!result.success) {
    console.error(`FAILED: Detected ${result.violations.length} secret/privacy violation(s):`);
    for (const v of result.violations) {
      console.error(`  - Rule '${v.rule}' matched in: ${v.file}`);
    }
    process.exit(1);
  } else {
    console.log('PASSED: All committed fixtures and documentation are 100% clean of secret patterns.');
    process.exit(0);
  }
}
