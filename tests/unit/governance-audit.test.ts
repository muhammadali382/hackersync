import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { runCiSecurityAudit } from '../../scripts/test-fixture-security.ts';

it('rejects workstation paths and embedded signing keys without printing their values', () => {
  const root = mkdtempSync(join(tmpdir(), 'hs-guidance-'));
  try {
    mkdirSync(join(root, '.github'));
    const guide = join(root, 'CONTRIBUTING.md');
    const workflow = join(root, '.github', 'release.yml');
    writeFileSync(guide, '[source](file:' + '///home/example/checkout)');
    writeFileSync(workflow, 'WEB_EXT_API_SECRET: ' + 'synthetic'.repeat(4));
    const report = runCiSecurityAudit([root]);
    expect(report.success).toBe(false);
    expect(report.violations.map(({ file }) => file).sort()).toEqual([workflow, guide]);
    expect(JSON.stringify(report)).not.toContain('synthetic');
    writeFileSync(guide, '[source](src/)');
    writeFileSync(workflow, 'WEB_EXT_API_SECRET: ${{ secrets.WEB_EXT_API_SECRET }}');
    expect(runCiSecurityAudit([root]).success).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
