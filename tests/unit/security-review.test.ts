import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { sanitizeHtmlToMarkdown } from '../../src/core/readme.js';
import { generateManifest } from '../../src/manifest.js';
import { parseRequest } from '../../src/shared/messages.js';

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('P7-T1 security review against QUALITY §4.1', () => {
  it('src/ contains zero eval, new Function, innerHTML, outerHTML, document.write, or storage.sync', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = collectSourceFiles(srcDir);
    expect(files.length).toBeGreaterThan(20);

    const forbidden = [
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/,
      /\.innerHTML\b/,
      /\.outerHTML\b/,
      /\bdocument\.write\s*\(/,
      /\bstorage\.sync\b/,
    ];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      for (const pattern of forbidden) {
        expect(pattern.test(content), `${file} matched forbidden pattern ${pattern}`).toBe(false);
      }
    }
  });

  it('manifest permissions stay minimal and exclude broad <all_urls> or remote scripts', () => {
    const manifest = generateManifest({ isDev: false });
    expect(manifest.permissions).not.toContain('<all_urls>');
    expect(manifest.permissions).not.toContain('tabs');
    expect(manifest.permissions).not.toContain('cookies');
    expect(manifest.content_scripts?.[0]?.matches).toEqual(['https://www.hackerrank.com/*']);
  });

  it('IPC parseRequest rejects malformed, unversioned, and unknown-field envelopes', () => {
    expect(parseRequest(null).ok).toBe(false);
    expect(parseRequest({ v: 2, id: '1', type: 'PING', payload: {} }).ok).toBe(false);
    expect(parseRequest({ v: 1, id: '1', type: 'PING', payload: { extra: 1 } }).ok).toBe(false);
    expect(parseRequest({ v: 1, id: '1', type: 'UNKNOWN_OP', payload: {} }).ok).toBe(false);
    expect(parseRequest({ v: 1, id: '1', type: 'PING', payload: {} }).ok).toBe(true);
  });

  it('HTML sanitizer strips XSS vectors before Markdown rendering', () => {
    const dirty =
      '<img src=x onerror=alert(1)><script>fetch("https://evil.test")</script><a href="javascript:alert(2)">link</a>';
    const md = sanitizeHtmlToMarkdown(dirty);
    expect(md).not.toContain('onerror');
    expect(md).not.toContain('alert');
    expect(md).not.toContain('javascript:');
    expect(md).toBe('link');
  });
});
