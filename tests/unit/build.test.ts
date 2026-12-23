import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { build } from 'vite';
import { hasTopLevelModuleSyntax } from '../helpers/module-syntax.ts';
import { assertProdDist } from '../../scripts/assert-prod-dist.mjs';

describe('Vite Multi-Entry Build Output Invariants', () => {
  const distDir = path.resolve(process.cwd(), 'dist');

  beforeAll(async () => {
    // Ensure clean build output exists
    await build({
      configFile: path.resolve(process.cwd(), 'vite.config.ts'),
    });
  }, 30000);

  it('generates all required extension files in dist/', () => {
    const requiredFiles = [
      'manifest.json',
      'background.js',
      'content.js',
      'popup.html',
      'options.html',
      'onboarding.html',
    ];

    for (const file of requiredFiles) {
      const fullPath = path.join(distDir, file);
      expect(fs.existsSync(fullPath), `Missing ${file} in dist/`).toBe(true);
      const stat = fs.statSync(fullPath);
      expect(stat.size, file).toBeGreaterThan(0);
    }
  });

  it('ships the project and Zod licenses with the extension', () => {
    const notices = fs.readFileSync(path.join(distDir, 'LICENSES.txt'), 'utf8');
    for (const file of ['LICENSE', 'node_modules/zod/LICENSE']) {
      expect(notices).toContain(fs.readFileSync(file, 'utf8').trim());
    }
  });

  it('ensures background.js and content.js contain no top-level import or export statements', () => {
    const scripts = ['background.js', 'content.js'];

    for (const script of scripts) {
      const content = fs.readFileSync(path.join(distDir, script), 'utf-8');
      expect(hasTopLevelModuleSyntax(content)).toBe(false);
    }
  });

  it('proves that hasTopLevelModuleSyntax detects module syntax and allows classic scripts', () => {
    const invalidScriptWithExport = 'export const test = 1;\nconsole.log(test);';
    const invalidScriptWithImport = 'import { test } from "./module.js";\nconsole.log(test);';
    const validClassicIife = '(function() {\n  const x = 1;\n  console.log(x);\n})();';

    expect(hasTopLevelModuleSyntax(invalidScriptWithExport)).toBe(true);
    expect(hasTopLevelModuleSyntax(invalidScriptWithImport)).toBe(true);
    expect(hasTopLevelModuleSyntax(validClassicIife)).toBe(false);
  });

  it('ensures no output file in dist/ contains eval or Function constructor', () => {
    function scanDirectory(dir: string): void {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDirectory(fullPath);
        } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.html'))) {
          const content = fs.readFileSync(fullPath, 'utf-8');
          expect(content).not.toContain('eval(');
          expect(content).not.toContain('new Function');

          // Detect Function constructor identifier usage (e.g. `=Function`, `Function("")`),
          // including regressions in the Zod build patch (Risk R8).
          const hasFunctionConstructor = /(?:=|\bnew\s+)\s*Function\b|\bFunction\s*\(/.test(
            content
          );
          expect(
            hasFunctionConstructor,
            `Found Function constructor identifier in ${entry.name} (Risk R8)`
          ).toBe(false);
        }
      }
    }

    scanDirectory(distDir);
  });

  it('ensures HTML pages reference existing dist assets and contain no inline scripts or remote URLs', () => {
    const htmlFiles = ['popup.html', 'options.html', 'onboarding.html'];

    for (const htmlFile of htmlFiles) {
      const content = fs.readFileSync(path.join(distDir, htmlFile), 'utf-8');
      // No inline script contents: <script> should only have src attribute, not inline code
      const inlineScriptMatches = content.match(
        /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi
      );
      expect(inlineScriptMatches).toBeNull();

      // No remote URLs
      expect(content).not.toMatch(/https?:\/\//i);

      // Verify that all script src attributes point to existing files in dist/
      const srcMatches = Array.from(content.matchAll(/src=["'](\/assets\/[^"']+)["']/g));
      expect(srcMatches.length).toBeGreaterThan(0);
      for (const match of srcMatches) {
        const assetUrl = match[1];
        expect(assetUrl).toBeDefined();
        if (!assetUrl) {
          continue;
        }
        const relativeAssetPath = assetUrl.replace(/^\//, '');
        const assetFullPath = path.join(distDir, relativeAssetPath);
        expect(
          fs.existsSync(assetFullPath),
          `${htmlFile} references ${assetUrl} which does not exist in dist/`
        ).toBe(true);
      }
    }
  });

  it('ensures zero dev harness strings or dev messages exist in production dist/', () => {
    const forbiddenDevStrings = [
      'DEV_PUSH_SMOKE',
      'HackerSync GitHub Smoke Harness',
      'Push Smoke Files (Sandbox)',
      'p2-smoke/Solution.py',
    ];

    function scanDirForDevStrings(dir: string): void {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDirForDevStrings(fullPath);
        } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.html'))) {
          const content = fs.readFileSync(fullPath, 'utf-8');
          for (const str of forbiddenDevStrings) {
            expect(
              content.includes(str),
              `Found dev harness string '${str}' in production bundle ${entry.name}`
            ).toBe(false);
          }
        }
      }
    }

    scanDirForDevStrings(distDir);
  });

  it('asserts that production dist contains no DEV_BUILD marker and passes assertProdDist (0.6)', () => {
    // 1. Marker must not exist in clean production build
    const devBuildMarker = path.join(distDir, 'DEV_BUILD');
    expect(fs.existsSync(devBuildMarker)).toBe(false);

    // 2. Manifest name must not contain (DEV)
    const manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf-8'));
    expect(manifest.name).toBe('HackerSync');

    // 3. assertProdDist passes
    const prodCheck = assertProdDist(distDir);
    expect(prodCheck.valid).toBe(true);
    expect(prodCheck.errors).toHaveLength(0);

    // 4. Test failure cases in a synthetic dir
    const tmpDir = path.resolve(distDir, '../node_modules/.tmp-assert-test');
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      fs.writeFileSync(path.join(tmpDir, 'DEV_BUILD'), 'DEV\n', 'utf-8');
      fs.writeFileSync(
        path.join(tmpDir, 'manifest.json'),
        JSON.stringify({ name: 'HackerSync (DEV)' }),
        'utf-8'
      );
      const devCheck = assertProdDist(tmpDir);
      expect(devCheck.valid).toBe(false);
      expect(devCheck.errors.length).toBeGreaterThanOrEqual(2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
