import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { createGitHubClient } from '../../src/adapters/github/api.js';
import {
  buildSolveKey,
  computeGitBlobShaHex,
  hasMatchingLocalSolve,
  inspectRemoteProblemFolder,
  ownedFoldersInDirectory,
  readSyncRecord,
  recordSyncedSolve,
  writeSyncRecord,
} from '../../src/adapters/github/reconcile.js';
import { OWNERSHIP_MARKER } from '../../src/core/pathing.js';
import { ErrorCode } from '../../src/shared/errors.js';
import { FakeClock, FakeStorage } from '../fakes/index.js';

describe('dedupe index and remote blob-SHA reconciliation', () => {
  it('reads, updates, and matches local SyncRecord entries', async () => {
    const storage = new FakeStorage();
    const initial = await readSyncRecord(storage);
    expect(initial).toEqual({ solves: {}, slugFolders: {} });

    const key = buildSolveKey('two-sum', 'python3');
    expect(hasMatchingLocalSolve(initial, key, 'hash-1')).toBe(false);

    const updated = recordSyncedSolve(initial, {
      rawSlug: 'two-sum',
      folder: 'two-sum',
      languageId: 'python3',
      solve: {
        hash: 'hash-1',
        commitSha: 'c1',
        commitUrl: 'https://github.com/o/r/commit/c1',
        path: 'two-sum/Solution.py',
        at: 1000,
      },
    });
    await writeSyncRecord(storage, updated);

    const reloaded = await readSyncRecord(storage);
    expect(hasMatchingLocalSolve(reloaded, key, 'hash-1')).toBe(true);
    expect(hasMatchingLocalSolve(reloaded, key, 'hash-2')).toBe(false);
    expect(ownedFoldersInDirectory(reloaded, '')).toEqual(new Set(['two-sum']));
    expect(ownedFoldersInDirectory(reloaded, 'practice')).toEqual(new Set());
    const nested = {
      ...reloaded,
      solves: { [key]: { ...reloaded.solves[key]!, path: 'practice/easy/two-sum/Solution.py' } },
    };
    expect(ownedFoldersInDirectory(nested, 'practice/easy')).toEqual(new Set(['two-sum']));
    expect(ownedFoldersInDirectory(nested, 'practice')).toEqual(new Set());
    expect(ownedFoldersInDirectory(nested, '')).toEqual(new Set());
    const invalid = {
      ...reloaded,
      solves: { [key]: { ...reloaded.solves[key]!, path: 'two-sum/README.md' } },
    };
    expect(ownedFoldersInDirectory(invalid, '')).toEqual(new Set());
    expect(reloaded.slugFolders['two-sum']).toBe('two-sum');
  });

  it('computes exact Git blob SHA-1 matching git hash-object', () => {
    const content = 'print(1 + 2)\n';
    const expected = crypto
      .createHash('sha1')
      .update(`blob ${Buffer.byteLength(content, 'utf8')}\0${content}`, 'utf8')
      .digest('hex');

    expect(computeGitBlobShaHex(content)).toBe(expected);
  });

  it('inspects existing owned remote folder and discovers existing languages + blob SHAs', async () => {
    const clock = new FakeClock(1000);
    const readmeBody = `${OWNERSHIP_MARKER}\n# Two Sum\n`;
    const client = createGitHubClient({
      clock,
      tokenProvider: () => 'gho_test',
      fetch: async (input) => {
        const url = String(input);
        if (url.includes('/contents/two-sum?')) {
          return new Response(
            JSON.stringify([
              { name: 'README.md', path: 'two-sum/README.md', sha: 'sha-readme', type: 'file' },
              { name: 'Solution.py', path: 'two-sum/Solution.py', sha: 'sha-py', type: 'file' },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url.includes('/contents/two-sum/README.md?')) {
          return new Response(
            JSON.stringify({
              name: 'README.md',
              path: 'two-sum/README.md',
              sha: 'sha-readme',
              encoding: 'base64',
              content: Buffer.from(readmeBody, 'utf8').toString('base64'),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      },
    });

    const res = await inspectRemoteProblemFolder(client, {
      owner: 'alice',
      repo: 'solutions',
      branch: 'main',
      folderRelPath: 'two-sum',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('expected ok');
    expect(res.value.exists).toBe(true);
    expect(res.value.owned).toBe(true);
    expect(res.value.existingSolutions).toEqual([
      { fileName: 'Solution.py', languageLabel: 'Python' },
    ]);
    expect(res.value.remoteBlobs['Solution.py']).toBe('sha-py');
  });

  it('rejects unowned remote folder without OWNERSHIP_MARKER', async () => {
    const clock = new FakeClock(1000);
    const client = createGitHubClient({
      clock,
      tokenProvider: () => 'gho_test',
      fetch: async (input) => {
        const url = String(input);
        if (url.includes('/contents/two-sum')) {
          return new Response(
            JSON.stringify([
              { name: 'Solution.py', path: 'two-sum/Solution.py', sha: 'sha-py', type: 'file' },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      },
    });

    const res = await inspectRemoteProblemFolder(client, {
      owner: 'alice',
      repo: 'solutions',
      folderRelPath: 'two-sum',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(ErrorCode.COLLISION_UNOWNED_PATH);
    }
  });
});
