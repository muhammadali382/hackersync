import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * CI-safe security and secret audit: verifies that committed code, tests, scripts,
 * fixtures, documentation, and spikes conform to strict privacy and secret-prevention
 * patterns without requiring raw private HAR files.
 */

const GLOBAL_ALLOWED_EMAILS = new Set([
  'hackersync@muhammadali.dev',
  'hs-spike-s1@muhammadali.dev',
  'hs-spike-s2@muhammadali.dev',
  'hs-spike-s3@muhammadali.dev',
  'hs-spike-s4@muhammadali.dev',
  '204184612+muhammadali382@users.noreply.github.com',
]);

const TEST_ALLOWED_EMAILS = new Set([
  'secret@user.com',
  'user@example.com',
  'test@example.com',
  'developer@example.com',
]);

const ALLOWED_IPS = new Set(['127.0.0.1', '0.0.0.0']);

export const CI_FORBIDDEN_RULES: Array<{
  name: string;
  test: (content: string, filePath: string) => boolean;
}> = [
  {
    name: 'Workstation path in repository guidance',
    test: (c, file) =>
      /(?:^|[\\/])(?:\.agents|\.github|AGENTS\.md)(?:[\\/]|$)/.test(file) &&
      /file:\/\/\/|\/(?:home|Users)\/[^/\s]+\/|[A-Z]:\\Users\\/i.test(c),
  },
  {
    name: 'Literal signing credential',
    test: (c) =>
      /^\s*(?:WEB_EXT_API_(?:KEY|SECRET)|AMO_JWT_(?:ISSUER|SECRET))\s*[:=]\s*['"]?[a-z0-9._-]{10,}/im.test(
        c
      ),
  },
  {
    name: 'Bearer Token',
    test: (c) => {
      const matches = c.match(/Bearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi) || [];
      return matches.some((m) => {
        const token = m.replace(/^Bearer\s+/i, '');
        if (
          token.startsWith('test_') ||
          token.startsWith('fake_') ||
          token.startsWith('mock_') ||
          token.includes('REDACTED')
        ) {
          return false;
        }
        return true;
      });
    },
  },
  {
    name: 'GitHub Token',
    test: (c) => {
      const matches = c.match(/(?:gh[pous]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{22,})/g) || [];
      return matches.some((m) => {
        if (
          m.startsWith('ghp_REDACTED_') ||
          m.startsWith('ghp_test') ||
          m.startsWith('ghp_abcdef')
        ) {
          return false;
        }
        return true;
      });
    },
  },
  {
    name: 'HackerRank Session Cookie',
    test: (c) => {
      const matches = c.match(/_hrank_session=[a-zA-Z0-9%_-]{8,}/gi) || [];
      return matches.some((m) => {
        const val = m.split('=')[1] ?? '';
        if (
          val.includes('REDACTED') ||
          val.startsWith('0123456789abcdef') ||
          val.startsWith('[REDACTED]')
        ) {
          return false;
        }
        return true;
      });
    },
  },
  {
    name: 'Raw Email Address',
    test: (c, filePath) => {
      const isTestOrScript = filePath.includes('tests/') || filePath.includes('scripts/');
      // This exact public maintainer contact is intentional in the extension UI.
      const isProjectContact =
        path.resolve(filePath) === path.resolve('src/ui/components/identity.ts');
      const source = isProjectContact
        ? c.replace(/\bhref: 'mailto:muhammadali\.aiml92@gmail\.com',/g, '')
        : c;
      const matches = source.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
      return matches.some((m) => {
        const lower = m.toLowerCase();
        if (GLOBAL_ALLOWED_EMAILS.has(lower)) {
          return false;
        }
        if (isTestOrScript && TEST_ALLOWED_EMAILS.has(lower)) {
          return false;
        }
        if (lower.endsWith('@example.com')) {
          return false;
        }
        return true;
      });
    },
  },
  {
    name: 'Non-Loopback IPv4 Address',
    test: (c) => {
      const matches = c.match(/\b(?:1\d{2}|2[0-4]\d|25[0-5])\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || [];
      return matches.some((m) => !ALLOWED_IPS.has(m));
    },
  },
  {
    name: 'Unmasked CSRF Token Header',
    test: (c) => /"name":\s*"x-csrf-token",\s*"value":\s*"(?!REDACTED_CSRF_TOKEN)[^"]+"/i.test(c),
  },
  {
    name: 'Unmasked Cookie Header',
    test: (c) =>
      /"name":\s*"(?:cookie|set-cookie)",\s*"value":\s*"(?!REDACTED_COOKIE)[^"]+"/i.test(c),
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
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) {
      violations.push({ file: targetPath, rule: 'Unexpected symlink in audit scope' });
      return;
    }
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(targetPath)) {
        walk(path.join(targetPath, child));
      }
    } else if (stat.isFile()) {
      scannedFiles++;
      const content = fs.readFileSync(targetPath, 'utf-8');
      for (const rule of CI_FORBIDDEN_RULES) {
        if (rule.test(content, targetPath)) {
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
  console.log('Running CI-safe Security and Secret Pattern Audit across repository...\n');

  const targetDirs = [
    ...fs.readdirSync(process.cwd()).filter((name) => name.endsWith('.md')),
    '.github',
    '.agents',
    'build',
    path.join(process.cwd(), 'src'),
    path.join(process.cwd(), 'tests'),
    path.join(process.cwd(), 'scripts'),
    path.join(process.cwd(), 'docs'),
    path.join(process.cwd(), 'spikes'),
  ];

  const result = runCiSecurityAudit(targetDirs);
  console.log(
    `Scanned ${result.scannedFiles} file(s) across project code, tests, docs, workflows and skills.`
  );

  if (!result.success) {
    console.error(`FAILED: Detected ${result.violations.length} secret/privacy violation(s):`);
    for (const v of result.violations) {
      console.error(`  - Rule '${v.rule}' matched in: ${v.file}`);
    }
    process.exit(1);
  } else {
    console.log('PASSED: All scanned directories are 100% clean of secret patterns.');
    process.exit(0);
  }
}
