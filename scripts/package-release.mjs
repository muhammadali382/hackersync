// Build from committed inputs only. The source ZIP doubles as the isolated build tree.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { assertProdDist } from './assert-prod-dist.mjs';

const inputs = [
  'BUILD.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'onboarding.html',
  'options.html',
  'popup.html',
  'build',
  'public',
  'src',
  'scripts/assert-prod-dist.mjs',
];
const out = resolve(process.argv[2] || 'web-ext-artifacts');
const work = mkdtempSync(join(tmpdir(), 'hackersync-package-'));
const env = { ...process.env, HACKERSYNC_DEV: '0' };
const run = (cmd, args) => execFileSync(cmd, args, { cwd: work, env, stdio: 'inherit' });

try {
  const source = join(work, 'source.zip');
  execFileSync('git', ['archive', '--format=zip', '--output', source, 'HEAD', '--', ...inputs]);
  run('unzip', ['-q', source]);
  run('npm', ['ci', '--ignore-scripts', '--no-audit']);
  run('npm', ['run', 'ext:build']);
  run('npm', ['run', 'ext:lint']);
  const dist = join(work, 'dist');
  if (!assertProdDist(dist).valid) throw new Error('Development build rejected');
  const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error('Expected a three-part version');
  const name = 'hackersync-' + manifest.version;
  const archive = join(work, 'web-ext-artifacts', name + '.zip');
  run('unzip', ['-q', archive, '-d', 'unpacked']);
  run('diff', ['-qr', 'dist', 'unpacked']);
  run('diff', ['-qr', resolve('dist'), dist]);
  const files = new Map([
    [name + '.zip', archive],
    [name + '-source.zip', source],
  ]);
  mkdirSync(out, { recursive: true });
  const sums = [];
  for (const [filename, path] of files) {
    const bytes = readFileSync(path);
    writeFileSync(join(out, filename), bytes);
    sums.push(createHash('sha256').update(bytes).digest('hex') + '  ' + filename);
  }
  writeFileSync(join(out, 'SHA256SUMS'), sums.join('\n') + '\n');
  process.stdout.write(sums.join('\n') + '\n');
} finally {
  rmSync(work, { recursive: true, force: true });
}
