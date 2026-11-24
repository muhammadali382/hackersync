import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import '../../src/shared/zod-config.ts';
import { z } from 'zod';

describe('Zod Configuration (jitless mode)', () => {
  it('enforces jitless: true in global Zod config when zod-config is loaded', () => {
    expect(z.config().jitless).toBe(true);
  });

  it('guarantees that every source file importing zod imports zod-config.ts first', () => {
    const srcDir = path.resolve(process.cwd(), 'src');

    function scanFiles(dir: string): string[] {
      const results: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results.push(...scanFiles(fullPath));
        } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.js'))) {
          results.push(fullPath);
        }
      }
      return results;
    }

    const files = scanFiles(srcDir);
    const schemaFiles = files.filter((f) => {
      if (path.basename(f) === 'zod-config.ts') return false;
      const content = fs.readFileSync(f, 'utf-8');
      return content.includes("from 'zod'") || content.includes('from "zod"');
    });

    expect(schemaFiles.length).toBeGreaterThan(0);

    for (const file of schemaFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      const lines = content
        .split('\n')
        .map((l) => l.trim())
        .filter(
          (l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('/*') && !l.startsWith('*')
        );

      const firstCodeLine = lines.find((l) => l.startsWith('import '));
      expect(
        firstCodeLine,
        `Expected ${file} to have import statement for zod-config.ts`
      ).toBeDefined();

      const relPath = path
        .relative(path.dirname(file), path.join(srcDir, 'shared', 'zod-config.ts'))
        .replace(/\\/g, '/');
      const zodConfigImport = `import '${relPath.startsWith('.') ? relPath : './' + relPath}';`;
      expect(
        firstCodeLine,
        `File ${path.relative(process.cwd(), file)} must import '${relPath}' as its first import statement before importing zod`
      ).toBe(zodConfigImport);
    }
  });

  it('verifies in an isolated Node process that importing domain.ts loads jitless mode automatically', () => {
    const output = execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '-e',
        'import("./src/shared/domain.ts").then(() => { const { z } = require("zod"); console.log(JSON.stringify(z.config())); });',
      ],
      { encoding: 'utf-8' }
    );

    const config = JSON.parse(output.trim());
    expect(config.jitless).toBe(true);
  });
});
