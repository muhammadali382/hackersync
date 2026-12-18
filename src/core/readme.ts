import { OWNERSHIP_MARKER } from './pathing.js';

export type StatementPolicy = 'auto' | 'always' | 'never';

export interface ReadmeSolutionEntry {
  readonly fileName: string;
  readonly languageLabel: string;
}

export interface RenderReadmeInput {
  readonly title: string;
  readonly difficulty?: string | null | undefined;
  readonly domain?: string | null | undefined;
  readonly url: string;
  readonly lastSolvedDate: string;
  readonly solutions: readonly ReadmeSolutionEntry[];
  readonly statementHtml?: string | null | undefined;
  readonly includeStatement: StatementPolicy;
  readonly isPrivateRepo: boolean;
}

export interface CommitMessageInput {
  readonly isUpdate: boolean;
  readonly title: string;
  readonly languageLabel: string;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '...',
  le: '<=',
  ge: '>=',
  ne: '!=',
  times: '*',
};

const DANGEROUS_BLOCK_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'noscript',
  'template',
] as const;

/**
 * Determine whether the problem statement should be included in the generated README.
 */
export function shouldIncludeStatement(policy: StatementPolicy, isPrivateRepo: boolean): boolean {
  if (policy === 'never') return false;
  if (policy === 'always') return true;
  return isPrivateRepo;
}

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    const lower = entity.toLowerCase();
    return NAMED_ENTITIES[lower] ?? full;
  });
}

function sanitizeSafeUrl(rawUrl: string, problemUrl?: string): string | null {
  const decoded = decodeHtmlEntities(rawUrl).trim();
  if (decoded.length === 0) return null;

  // Strip control characters and whitespace before scheme inspection
  let compact = '';
  for (let i = 0; i < decoded.length; i += 1) {
    const code = decoded.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return null;
    if (code > 0x20) {
      compact += decoded[i] ?? '';
    }
  }
  compact = compact.toLowerCase();
  if (problemUrl && !/^(javascript|vbscript|data):/.test(compact)) {
    try {
      const url = new URL(decoded, problemUrl);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
      return url.href.replace(/[()<>]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
    } catch {
      return null;
    }
  }

  if (
    compact.startsWith('javascript:') ||
    compact.startsWith('vbscript:') ||
    compact.startsWith('data:')
  ) {
    return null;
  }

  if (
    compact.startsWith('https://') ||
    compact.startsWith('http://') ||
    compact.startsWith('/') ||
    compact.startsWith('#')
  ) {
    return decoded.replace(/\s+/g, '%20');
  }
  return null;
}

function extractAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const match = re.exec(attrs);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? null;
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function convertTables(html: string): string {
  return html.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_whole, tableInner: string) => {
    const rows: string[][] = [];
    const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch: RegExpExecArray | null;
    while ((rowMatch = rowRe.exec(tableInner)) !== null) {
      const cells: string[] = [];
      const cellRe = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRe.exec(rowMatch[1] ?? '')) !== null) {
        const text = stripTags(cellMatch[2] ?? '').replace(/\|/g, '\\|');
        cells.push(text);
      }
      if (cells.length > 0) {
        rows.push(cells);
      }
    }
    if (rows.length === 0) return '\n';
    const colCount = Math.max(...rows.map((r) => r.length));
    const normalizeRow = (r: string[]) => {
      const padded = [...r];
      while (padded.length < colCount) padded.push('');
      return `| ${padded.join(' | ')} |`;
    };
    const header = normalizeRow(rows[0] ?? []);
    const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
    const body = rows.slice(1).map(normalizeRow);
    return `\n\n${[header, separator, ...body].join('\n')}\n\n`;
  });
}

function convertLists(html: string): string {
  let out = html;
  out = out.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_whole, inner: string) => {
    let idx = 1;
    const items = inner.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, itemBody: string) => {
      const clean = stripTags(itemBody);
      const line = `${idx}. ${clean}\n`;
      idx += 1;
      return line;
    });
    return `\n\n${items.trim()}\n\n`;
  });
  out = out.replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_whole, inner: string) => {
    const items = inner.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, itemBody: string) => {
      const clean = stripTags(itemBody);
      return `- ${clean}\n`;
    });
    return `\n\n${items.trim()}\n\n`;
  });
  return out;
}

/**
 * Pure-TS HTML allowlist sanitizer + HTML-to-Markdown converter.
 * Strips dangerous tags/attributes/URLs without DOM globals or external packages.
 */
export function sanitizeHtmlToMarkdown(html: string, problemUrl?: string): string {
  if (html.trim().length === 0) return '';

  let s = html.replace(/\r\n?/g, '\n').replaceAll('\u0000', '');

  // Remove HTML comments
  s = s.replace(/<!--[\s\S]*?-->/g, '');

  // Strip dangerous tags and all inner contents
  for (const tag of DANGEROUS_BLOCK_TAGS) {
    const paired = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    const selfClosing = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    s = s.replace(paired, '').replace(selfClosing, '');
  }

  // Extract <pre><code>...</code></pre> or <pre>...</pre> into placeholders so inner code isn't mangled
  const preBlocks: string[] = [];
  s = s.replace(
    /<pre\b[^>]*>(?:[\t ]*<code\b[^>]*>)?([\s\S]*?)(?:<\/code>[\t ]*)?<\/pre>/gi,
    (_whole, inner: string) => {
      const plain = decodeHtmlEntities(inner.replace(/<[^>]*>/g, '')).replace(/^\n+|\n+$/g, '');
      const token = `\u0000PRE_${preBlocks.length}\u0000`;
      const runs = plain.match(/`+/g) ?? [];
      const fence = '`'.repeat(runs.reduce((length, run) => Math.max(length, run.length + 1), 3));
      preBlocks.push(`${fence}\n${plain}\n${fence}`);
      return `\n\n${token}\n\n`;
    }
  );

  // Convert inline code
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_whole, inner: string) => {
    const plain = decodeHtmlEntities(inner.replace(/<[^>]*>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    return plain.length > 0 ? `\`${plain.replace(/`/g, "'")}\`` : '';
  });

  // Replace images before rendering containers such as linked figures, tables and lists.
  const images: string[] = [];
  s = s.replace(/<img\b([^>]*)\/?>/gi, (_whole, attrs: string) => {
    const src = extractAttr(attrs, 'src') || extractAttr(attrs, 'data-src');
    const safeSrc = src === null ? null : sanitizeSafeUrl(src, problemUrl);
    if (safeSrc === null) return '';
    const alt = decodeHtmlEntities(extractAttr(attrs, 'alt') ?? '')
      .trim()
      .replace(/[[\]\\]/g, '\\$&');
    const token = `\u0000IMG_${images.length}\u0000`;
    images.push(`![${alt}](${safeSrc})`);
    return token;
  });

  // Convert tables and lists before stripping generic tags
  s = convertTables(s);
  s = convertLists(s);

  // Convert links with the same URL restrictions as images.
  s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_whole, attrs: string, inner: string) => {
    const text = stripTags(inner);
    const hrefRaw = extractAttr(attrs, 'href');
    const safeHref = hrefRaw !== null ? sanitizeSafeUrl(hrefRaw, problemUrl) : null;
    if (safeHref !== null && text.length > 0) {
      return `[${text}](${safeHref})`;
    }
    return text;
  });

  // Headings h1..h6
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_whole, level: string, inner: string) => {
    const hashes = '#'.repeat(Number(level));
    const text = stripTags(inner);
    return text.length > 0 ? `\n\n${hashes} ${text}\n\n` : '\n\n';
  });

  // Blockquotes
  s = s.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_whole, inner: string) => {
    const text = stripTags(inner);
    if (text.length === 0) return '\n\n';
    const quoted = text
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    return `\n\n${quoted}\n\n`;
  });

  // Inline formatting
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_whole, _tag: string, inner: string) => {
    const text = inner.trim();
    return text.length > 0 ? `**${text}**` : '';
  });
  s = s.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_whole, _tag: string, inner: string) => {
    const text = inner.trim();
    return text.length > 0 ? `*${text}*` : '';
  });
  s = s.replace(/<(del|s)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_whole, _tag: string, inner: string) => {
    const text = inner.trim();
    return text.length > 0 ? `~~${text}~~` : '';
  });

  // Line breaks & horizontal rules
  s = s.replace(/<br\b[^>]*\/?>/gi, '\n');
  s = s.replace(/<hr\b[^>]*\/?>/gi, '\n\n---\n\n');

  // Block containers -> paragraph breaks
  s = s.replace(/<\/?(?:p|div|section|article|header|footer)\b[^>]*>/gi, '\n\n');

  // Strip any remaining unknown/inline HTML tags
  s = s.replace(/<[^>]*>/g, '');

  // Decode entities outside <pre>
  s = decodeHtmlEntities(s);

  // Normalize whitespace & blank lines
  s = s
    .split('\n')
    .map((line) =>
      line.replace(/[ \t]+$/g, '').replace(/^[ \t]+/g, (m) => (line.startsWith('>') ? m : ''))
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  for (const [index, block] of preBlocks.entries()) {
    s = s.replace(`\u0000PRE_${index}\u0000`, () => block);
  }
  for (const [index, image] of images.entries()) {
    s = s.replace(`\u0000IMG_${index}\u0000`, () => image);
  }
  return s;
}

export function readProblemLink(readme: string): string | undefined {
  const prefix = '- **Problem:** ';
  return readme
    .split(/\r?\n/)
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length)
    .trim();
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Render a deterministic problem README.md starting with OWNERSHIP_MARKER.
 */
export function renderReadme(input: RenderReadmeInput): string {
  const byFile = new Map<string, ReadmeSolutionEntry>();
  for (const entry of input.solutions) {
    byFile.set(entry.fileName, entry);
  }
  const sortedSolutions = [...byFile.values()].sort((a, b) => compareAscii(a.fileName, b.fileName));

  const uniqueLanguages: string[] = [];
  for (const sol of sortedSolutions) {
    if (!uniqueLanguages.includes(sol.languageLabel)) {
      uniqueLanguages.push(sol.languageLabel);
    }
  }

  const difficulty = input.difficulty?.trim() || 'Unknown';
  const domain = input.domain?.trim() || 'Unknown';
  const languagesText = uniqueLanguages.length > 0 ? uniqueLanguages.join(', ') : 'Unknown';

  const lines: string[] = [
    OWNERSHIP_MARKER,
    `# ${input.title}`,
    '',
    `- **Platform:** HackerRank · **Difficulty:** ${difficulty} · **Domain:** ${domain}`,
    `- **Problem:** ${input.url}`,
    `- **Languages:** ${languagesText}`,
    `- **Last solved:** ${input.lastSolvedDate}`,
  ];

  const allowStatement = shouldIncludeStatement(input.includeStatement, input.isPrivateRepo);
  if (allowStatement && input.statementHtml) {
    const markdownBody = sanitizeHtmlToMarkdown(input.statementHtml, input.url);
    if (markdownBody.length > 0) {
      lines.push('', '## Problem', markdownBody);
    }
  }

  lines.push('', '## Solutions');
  for (const sol of sortedSolutions) {
    lines.push(`- [\`${sol.fileName}\`](./${sol.fileName}) — ${sol.languageLabel}`);
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Format deterministic commit message per PLAN §8.
 */
export function formatCommitMessage(input: CommitMessageInput): string {
  const prefix = input.isUpdate ? 'Update' : 'Add';
  return `${prefix}: ${input.title} [${input.languageLabel}]`;
}
