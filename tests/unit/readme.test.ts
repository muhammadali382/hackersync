import { describe, expect, it } from 'vitest';

import { OWNERSHIP_MARKER } from '../../src/core/pathing.js';
import {
  formatCommitMessage,
  renderReadme,
  sanitizeHtmlToMarkdown,
  shouldIncludeStatement,
} from '../../src/core/readme.js';

describe('shouldIncludeStatement', () => {
  it('respects auto, always, and never across public/private repos', () => {
    expect(shouldIncludeStatement('auto', true)).toBe(true);
    expect(shouldIncludeStatement('auto', false)).toBe(false);
    expect(shouldIncludeStatement('always', true)).toBe(true);
    expect(shouldIncludeStatement('always', false)).toBe(true);
    expect(shouldIncludeStatement('never', true)).toBe(false);
    expect(shouldIncludeStatement('never', false)).toBe(false);
  });
});

describe('sanitizeHtmlToMarkdown', () => {
  it('strips dangerous tags and their contents', () => {
    const dirty = [
      '<p>Solve <strong>this</strong> problem.</p>',
      '<script>alert("xss")</script>',
      '<style>body { display: none; }</style>',
      '<iframe src="https://evil.example">fallback</iframe>',
      '<object data="evil.swf">obj</object>',
      '<svg onload="alert(1)"><circle /></svg>',
    ].join('\n');

    const md = sanitizeHtmlToMarkdown(dirty);
    expect(md).toBe('Solve **this** problem.');
    expect(md).not.toContain('alert');
    expect(md).not.toContain('display: none');
    expect(md).not.toContain('evil.example');
    expect(md).not.toContain('onload');
  });

  it('strips event handlers and javascript:/data: URLs from links and images', () => {
    const dirty = [
      '<p onclick="steal()">Click <a href="javascript:alert(1)">bad</a> and <a href="https://example.com/docs" onmouseover="x()">good</a>.</p>',
      '<img src="data:text/html,<script>alert(1)</script>" alt="badimg" />',
      '<img src="https://cdn.example.com/diagram.png" alt="Diagram" />',
    ].join('\n');

    const md = sanitizeHtmlToMarkdown(dirty);
    expect(md).toContain('Click bad and [good](https://example.com/docs).');
    expect(md).not.toContain('javascript:');
    expect(md).not.toContain('onclick');
    expect(md).not.toContain('onmouseover');
    expect(md).not.toContain('data:text/html');
    expect(md).toContain('![Diagram](https://cdn.example.com/diagram.png)');
  });

  it('converts headings, lists, blockquotes, inline code, and preformatted code blocks', () => {
    const html = [
      '<h2>Input Format</h2>',
      '<p>Read <code>n</code> integers and compute <em>sum</em>.</p>',
      '<ul><li>First item</li><li>Second item</li></ul>',
      '<blockquote>Note: constraints apply.</blockquote>',
      '<pre><code>1 &lt;= n &lt;= 100\nprint(n)</code></pre>',
    ].join('\n');

    const md = sanitizeHtmlToMarkdown(html);
    expect(md).toContain('## Input Format');
    expect(md).toContain('Read `n` integers and compute *sum*.');
    expect(md).toContain('- First item\n- Second item');
    expect(md).toContain('> Note: constraints apply.');
    expect(md).toContain('```\n1 <= n <= 100\nprint(n)\n```');
  });

  it('converts ordered lists and HTML tables', () => {
    const html = [
      '<ol><li>Step A</li><li>Step B</li></ol>',
      '<table><thead><tr><th>Input</th><th>Output</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
    ].join('\n');

    const md = sanitizeHtmlToMarkdown(html);
    expect(md).toContain('1. Step A\n2. Step B');
    expect(md).toContain('| Input | Output |');
    expect(md).toContain('| --- | --- |');
    expect(md).toContain('| 1 | 2 |');
  });

  it('preserves an image in a linked table cell and indentation in an example', () => {
    const markdown = sanitizeHtmlToMarkdown(
      '<table><tr><th>Image</th></tr><tr><td><a href="/asset"><img src="./images/chart(1).png" alt="Graph"></a></td></tr></table>' +
        '<pre><code>if ok:\n    print(ok)\n\n\n    done()</code></pre>',
      'https://www.hackerrank.com/challenges/test/problem'
    );
    expect(markdown).toContain(
      '![Graph](https://www.hackerrank.com/challenges/test/images/chart%281%29.png)'
    );
    expect(markdown).toContain('if ok:\n    print(ok)\n\n\n    done()');
  });
});

describe('renderReadme', () => {
  const baseInput = {
    title: 'Two Sum',
    difficulty: 'Easy',
    domain: 'Algorithms',
    url: 'https://www.hackerrank.com/challenges/two-sum/problem',
    lastSolvedDate: '2026-11-25',
    solutions: [
      { fileName: 'Solution.py', languageLabel: 'Python 3' },
      { fileName: 'Solution.cpp', languageLabel: 'C++' },
    ],
    statementHtml: '<p>Find two numbers that add up to <code>target</code>.</p>',
    includeStatement: 'auto' as const,
    isPrivateRepo: true,
  };

  it('renders byte-identical deterministic markdown starting with OWNERSHIP_MARKER', () => {
    const first = renderReadme(baseInput);
    const second = renderReadme({
      ...baseInput,
      solutions: [...baseInput.solutions].reverse(),
    });

    expect(first).toBe(second);
    expect(first.startsWith(`${OWNERSHIP_MARKER}\n`)).toBe(true);
    expect(first).toContain('# Two Sum');
    expect(first).toContain(
      '- **Platform:** HackerRank · **Difficulty:** Easy · **Domain:** Algorithms'
    );
    expect(first).toContain('- **Problem:** https://www.hackerrank.com/challenges/two-sum/problem');
    expect(first).toContain('- **Languages:** C++, Python 3');
    expect(first).toContain('- **Last solved:** 2026-11-25');
    expect(first).toContain('## Problem\nFind two numbers that add up to `target`.');
    expect(first).toContain(
      '## Solutions\n- [`Solution.cpp`](./Solution.cpp) — C++\n- [`Solution.py`](./Solution.py) — Python 3'
    );
  });

  it('omits Problem section on public repo when includeStatement is auto', () => {
    const md = renderReadme({ ...baseInput, isPrivateRepo: false, includeStatement: 'auto' });
    expect(md).not.toContain('## Problem');
    expect(md).not.toContain('Find two numbers');
  });

  it('includes Problem section on public repo when includeStatement is always', () => {
    const md = renderReadme({ ...baseInput, isPrivateRepo: false, includeStatement: 'always' });
    expect(md).toContain('## Problem\nFind two numbers that add up to `target`.');
  });

  it('uses Unknown fallback when difficulty or domain is missing', () => {
    const md = renderReadme({
      ...baseInput,
      difficulty: null,
      domain: undefined,
      includeStatement: 'never',
    });
    expect(md).toContain(
      '- **Platform:** HackerRank · **Difficulty:** Unknown · **Domain:** Unknown'
    );
    expect(md).not.toContain('## Problem');
  });
});

describe('formatCommitMessage', () => {
  it('formats Add and Update commit messages', () => {
    expect(
      formatCommitMessage({ isUpdate: false, title: 'Solve Me First', languageLabel: 'Python 3' })
    ).toBe('Add: Solve Me First [Python 3]');
    expect(
      formatCommitMessage({ isUpdate: true, title: 'Solve Me First', languageLabel: 'C++' })
    ).toBe('Update: Solve Me First [C++]');
  });
});
