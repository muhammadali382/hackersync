/**
 * src/adapters/github/reconcile.ts
 *
 * Dedupe index persistence + remote folder/blob-SHA reconciliation.
 * - Reads/writes validated SyncRecord (`synced`) in StoragePort.
 * - Discovers existing Solution.<ext> files and blob SHAs in a remote problem folder so
 *   multi-language READMEs stay complete and re-syncs can reconcile against remote state.
 */

import '../../shared/zod-config.ts';
import { assertAllowedPath, OWNERSHIP_MARKER } from '../../core/pathing.js';
import { readProblemLink, type ReadmeSolutionEntry } from '../../core/readme.js';
import { SyncRecordSchema, type SolveRecord, type SyncRecord } from '../../shared/domain.js';
import { ErrorCode } from '../../shared/errors.js';
import type { StoragePort } from '../../shared/ports.js';
import { err, ok, type Result } from '../../shared/result.js';
import type { GitHubClient } from './api.js';
import {
  CompleteTreeSchema,
  ContentResponseSchema,
  FolderContentResponseSchema,
} from './schemas.js';

export const SYNCED_STORAGE_KEY = 'synced';

const EXT_TO_LABEL: Readonly<Record<string, string>> = {
  py: 'Python',
  cpp: 'C++',
  c: 'C',
  java: 'Java',
  js: 'JavaScript',
  ts: 'TypeScript',
  cs: 'C#',
  go: 'Go',
  rs: 'Rust',
  kt: 'Kotlin',
  swift: 'Swift',
  rb: 'Ruby',
  php: 'PHP',
  scala: 'Scala',
  sql: 'SQL',
  sh: 'Bash',
  hs: 'Haskell',
  pl: 'Perl',
  r: 'R',
  lua: 'Lua',
  dart: 'Dart',
  txt: 'Text',
};

export interface RemoteFolderInspection {
  readonly exists: boolean;
  readonly owned: boolean;
  readonly existingSolutions: readonly ReadmeSolutionEntry[];
  readonly remoteBlobs: Readonly<Record<string, string>>;
}

function encodePathSegments(path: string): string {
  return path
    .split('/')
    .filter((segment) => segment.length > 0)
    .map(encodeURIComponent)
    .join('/');
}

function decodeBase64(base64: string): string {
  const clean = base64.replace(/\s+/g, '');
  if (typeof globalThis.Buffer !== 'undefined') {
    return globalThis.Buffer.from(clean, 'base64').toString('utf8');
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Canonical solve key inside SyncRecord.solves.
 */
export function buildSolveKey(folder: string, languageId: string): string {
  return `${folder}::${languageId}`;
}

// Slug mappings survive import prefix changes. Only a recorded solution in the
// exact destination directory can establish ownership without a remote marker.
export function ownedFoldersInDirectory(record: SyncRecord, nameDir: string): Set<string> {
  const mapped = new Set(Object.values(record.slugFolders));
  const owned = new Set<string>();
  for (const [key, solve] of Object.entries(record.solves)) {
    const parts = solve.path.split('/');
    const folder = parts.at(-2);
    if (
      folder &&
      mapped.has(folder) &&
      key.startsWith(`${folder}::`) &&
      parts.at(-1)?.startsWith('Solution.') &&
      assertAllowedPath(solve.path, nameDir).ok
    ) {
      owned.add(folder);
    }
  }
  return owned;
}

/**
 * Read and validate SyncRecord from storage (returns empty index if absent or invalid).
 */
export async function readSyncRecord(storage: StoragePort): Promise<SyncRecord> {
  const raw = await storage.get([SYNCED_STORAGE_KEY]);
  const parsed = SyncRecordSchema.safeParse(raw[SYNCED_STORAGE_KEY]);
  if (parsed.success) {
    return parsed.data;
  }
  return { solves: {}, slugFolders: {} };
}

/**
 * Persist SyncRecord to storage.
 */
export async function writeSyncRecord(storage: StoragePort, record: SyncRecord): Promise<void> {
  await storage.set({ [SYNCED_STORAGE_KEY]: record });
}

/**
 * Return true if the local dedupe index already records the exact same solution hash.
 */
export function hasMatchingLocalSolve(
  record: SyncRecord,
  solveKey: string,
  solutionHash: string
): boolean {
  const existing = record.solves[solveKey];
  return existing !== undefined && existing.hash === solutionHash;
}

/**
 * Upsert a solve + slug-folder mapping into SyncRecord immutably.
 */
export function recordSyncedSolve(
  record: SyncRecord,
  input: {
    readonly rawSlug: string;
    readonly folder: string;
    readonly languageId: string;
    readonly solve: SolveRecord;
  }
): SyncRecord {
  const solveKey = buildSolveKey(input.folder, input.languageId);
  return {
    solves: {
      ...record.solves,
      [solveKey]: {
        ...input.solve,
        imported:
          record.solves[solveKey]?.imported ??
          (record.solves[solveKey] ? false : input.solve.imported),
        difficulty: input.solve.difficulty ?? record.solves[solveKey]?.difficulty,
      },
    },
    slugFolders: {
      ...record.slugFolders,
      [input.rawSlug]: input.folder,
    },
  };
}

/**
 * Pure SHA-1 hex digest used for Git blob SHA verification (`blob <bytes>\0<utf8>`).
 */
export function computeGitBlobShaHex(content: string): string {
  const utf8 = new TextEncoder().encode(content);
  const header = new TextEncoder().encode(`blob ${utf8.length}\0`);
  const data = new Uint8Array(header.length + utf8.length);
  data.set(header, 0);
  data.set(utf8, header.length);

  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data, 0);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);
  const rotl = (n: number, s: number): number => ((n << s) | (n >>> (32 - s))) >>> 0;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i += 1) {
      w[i] = rotl((w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!) >>> 0, 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i += 1) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = (rotl(a, 5) + (f >>> 0) + e + k + (w[i] ?? 0)) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  return [h0, h1, h2, h3, h4].map((v) => v.toString(16).padStart(8, '0')).join('');
}

/**
 * Inspect remote problem folder to verify ownership, discover existing Solution.<ext> entries,
 * and collect remote blob SHAs for reconciliation.
 */
export async function inspectRemoteProblemFolder(
  client: GitHubClient,
  params: {
    readonly owner: string;
    readonly repo: string;
    readonly branch?: string | undefined;
    readonly folderRelPath: string;
    readonly knownOwned?: boolean | undefined;
    readonly problemUrl?: string | undefined;
    readonly requireProblemLink?: boolean | undefined;
    readonly onRateLimit?: ((retryAfterMs: number) => void) | undefined;
  }
): Promise<Result<RemoteFolderInspection, ErrorCode>> {
  const encodedFolder = encodePathSegments(params.folderRelPath);
  const query = params.branch ? `?ref=${encodeURIComponent(params.branch)}` : '';
  const folderPath = `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encodedFolder}${query}`;

  const folderRes = await client.get(
    folderPath,
    { cache: 'no-store' },
    FolderContentResponseSchema
  );

  if (!folderRes.ok) {
    if (folderRes.error.code === ErrorCode.REPO_MISSING || folderRes.error.status === 404) {
      return ok({
        exists: false,
        owned: true,
        existingSolutions: [],
        remoteBlobs: {},
      });
    }
    if (folderRes.error.retryAfterMs !== undefined) {
      params.onRateLimit?.(folderRes.error.retryAfterMs);
    }
    return err(folderRes.error.code);
  }

  if (!Array.isArray(folderRes.value)) return err(ErrorCode.COLLISION_UNOWNED_PATH);
  const items = folderRes.value;
  const remoteBlobs: Record<string, string> = {};
  const existingSolutions: ReadmeSolutionEntry[] = [];
  let hasReadme = false;

  for (const item of items) {
    if (typeof item.name !== 'string' || item.name.length === 0) continue;
    if (typeof item.sha === 'string') {
      remoteBlobs[item.name] = item.sha;
    }
    if (item.name === 'README.md') {
      hasReadme = true;
    } else if (item.name.startsWith('Solution.')) {
      const ext = item.name.slice('Solution.'.length);
      if (ext.length > 0) {
        existingSolutions.push({
          fileName: item.name,
          languageLabel: EXT_TO_LABEL[ext] ?? ext.toUpperCase(),
        });
      }
    }
  }

  let owned = params.knownOwned === true;
  if (!owned || (hasReadme && params.problemUrl)) {
    if (!hasReadme) {
      return err(ErrorCode.COLLISION_UNOWNED_PATH);
    }
    const readmeRel = `${params.folderRelPath}/README.md`;
    const readmeRes = await client.get(
      `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encodePathSegments(readmeRel)}${query}`,
      { cache: 'no-store' },
      ContentResponseSchema
    );
    if (!readmeRes.ok) {
      if (readmeRes.error.code === ErrorCode.REPO_MISSING || readmeRes.error.status === 404) {
        return err(ErrorCode.COLLISION_UNOWNED_PATH);
      }
      return err(readmeRes.error.code);
    }
    const decoded = readmeRes.value.content ? decodeBase64(readmeRes.value.content) : '';
    const lines = decoded.split(/\r?\n/);
    const firstLine = lines[0]?.trim() ?? '';
    if (firstLine !== OWNERSHIP_MARKER) {
      return err(ErrorCode.COLLISION_UNOWNED_PATH);
    }
    const existingLink = readProblemLink(decoded);
    if (
      params.problemUrl &&
      (existingLink || params.requireProblemLink) &&
      existingLink !== params.problemUrl
    ) {
      return err(ErrorCode.COLLISION_UNOWNED_PATH);
    }
    owned = true;
  }

  return ok({
    exists: true,
    owned,
    existingSolutions,
    remoteBlobs,
  });
}

// One branch snapshot per scan. Never infer absence from a partial listing.
export async function readBranchFiles(
  client: GitHubClient,
  repo: { owner: string; name: string; branch: string }
) {
  const path =
    '/repos/' +
    encodeURIComponent(repo.owner) +
    '/' +
    encodeURIComponent(repo.name) +
    '/git/trees/' +
    encodeURIComponent(repo.branch) +
    '?recursive=1';
  const result = await client.get(path, { cache: 'no-store' }, CompleteTreeSchema);
  if (!result.ok) return result;
  return ok(
    new Set(result.value.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path))
  );
}
