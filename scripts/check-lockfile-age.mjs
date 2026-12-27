#!/usr/bin/env node

/**
 * scripts/check-lockfile-age.mjs
 *
 * Verifies that all dependencies in package-lock.json:
 * 1. Resolve strictly to registry.npmjs.org with integrity checksums.
 * 2. If --before=<ISO date> is supplied, were published at or before the cutoff date.
 * 3. Always outputs the 5 newest packages and their publish dates.
 *
 * Built with Node.js standard libraries only (no external dependencies).
 */

import console from 'node:console';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const REGISTRY_ORIGIN = 'https://registry.npmjs.org';

// ============================================================================
// Lockfile Extraction & Static Validation
// ============================================================================

export function extractPackagesFromLockfile(lockfile) {
  const packages = [];
  const entries = lockfile.packages || {};

  for (const [key, entry] of Object.entries(entries)) {
    if (!key || key === '' || entry.link) {
      continue;
    }

    let name = entry.name;
    if (!name) {
      const lastIndex = key.lastIndexOf('node_modules/');
      if (lastIndex !== -1) {
        name = key.slice(lastIndex + 'node_modules/'.length);
      }
    }

    if (!name || !entry.version) {
      continue;
    }

    packages.push({
      path: key,
      name,
      version: entry.version,
      resolved: entry.resolved,
      integrity: entry.integrity,
    });
  }

  return packages;
}

export function validatePackageOrigin(pkg) {
  const errors = [];
  if (!pkg.resolved) {
    errors.push(`Package ${pkg.name}@${pkg.version} at ${pkg.path} is missing 'resolved' URL.`);
  } else {
    try {
      const parsedUrl = new URL(pkg.resolved);
      if (parsedUrl.origin !== REGISTRY_ORIGIN || parsedUrl.username || parsedUrl.password) {
        errors.push(
          `Package ${pkg.name}@${pkg.version} resolved from forbidden host: ${parsedUrl.hostname} (must be registry.npmjs.org)`
        );
      }
    } catch {
      errors.push(`Package ${pkg.name}@${pkg.version} has invalid resolved URL: ${pkg.resolved}`);
    }
  }

  if (!pkg.integrity) {
    errors.push(`Package ${pkg.name}@${pkg.version} at ${pkg.path} is missing 'integrity'.`);
  }

  return errors;
}

// ============================================================================
// Built-in HTTPS Fetch Implementation (Zero Dependencies)
// ============================================================================

export function defaultFetch(url, { timeoutMs = 12_000, signal } = {}) {
  const deadline = globalThis.AbortSignal.timeout(timeoutMs);
  return globalThis.fetch(url, {
    redirect: 'error',
    headers: { accept: 'application/json' },
    signal: signal ? globalThis.AbortSignal.any([signal, deadline]) : deadline,
  });
}

export async function fetchPackageTimeMap(
  packageName,
  fetchFn = defaultFetch,
  maxRetries = 1,
  timeoutMs = 12_000,
  signal
) {
  const encodedName = encodeURIComponent(packageName).replace(/^%40/, '@');
  const url = REGISTRY_ORIGIN + '/' + encodedName;
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    signal?.throwIfAborted();
    try {
      const response = await fetchFn(url, { timeoutMs, signal });
      if (!response.ok) {
        await response.body?.cancel();
        const error = new Error('HTTP ' + response.status + ' ' + (response.statusText ?? ''));
        if (response.status < 500 && response.status !== 429) {
          throw Object.assign(error, { permanent: true });
        }
        throw error;
      }
      const metadata = await response.json();
      return metadata?.time ?? {};
    } catch (error) {
      lastError = error;
      if (error?.permanent || signal?.aborted) break;
    }
  }

  const cause = lastError?.cause;
  const reason = cause?.code ? cause.code + ': ' + cause.message : lastError?.message;
  throw new Error('Could not read npm registry metadata for ' + packageName + ': ' + reason);
}

export async function runWithConcurrency(items, concurrency, fn, signal) {
  const results = new Array(items.length);
  let currentIndex = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!signal?.aborted && currentIndex < items.length) {
      const index = currentIndex++;
      try {
        results[index] = await fn(items[index]);
      } catch (err) {
        results[index] = { error: err };
      }
    }
  });

  await Promise.all(workers);
  return results;
}

// ============================================================================
// Main Pure Verification Logic
// ============================================================================

export async function verifyLockfile(lockfile, options = {}) {
  const {
    before = null,
    fetchFn = defaultFetch,
    concurrency = 12,
    maxRetries = 1,
    timeoutMs = 12_000,
    deadlineMs = 240_000,
    onProgress,
  } = options;
  const cutoffMs = before ? Date.parse(before) : null;
  if (before && Number.isNaN(cutoffMs)) {
    throw new Error('Invalid --before date format: ' + before);
  }

  const packages = extractPackagesFromLockfile(lockfile);
  const errors = packages.flatMap(validatePackageOrigin);
  for (const [path, entry] of Object.entries(lockfile.packages ?? {})) {
    if (path && (entry.link || !entry.version || (!entry.name && !path.includes('node_modules/'))))
      errors.push('Cannot verify dependency origin and version for ' + path);
  }
  const uniqueNames = [...new Set(packages.map((pkg) => pkg.name))];
  const result = {
    ok: false,
    errors,
    newest: [],
    totalPackages: packages.length,
    uniquePackages: uniqueNames.length,
  };
  if (errors.length) return result;

  const deadline = globalThis.AbortSignal.timeout(deadlineMs);
  const timeCache = new Map();
  let completed = 0;
  async function checkRegistry(name) {
    try {
      const times = await fetchPackageTimeMap(name, fetchFn, maxRetries, timeoutMs, deadline);
      timeCache.set(name, times);
    } catch (error) {
      if (!deadline.aborted) errors.push(error.message);
    } finally {
      completed += 1;
      onProgress?.(completed, uniqueNames.length);
    }
  }

  // Fail quickly when the registry is unavailable rather than retrying the entire tree.
  const [first, ...rest] = uniqueNames;
  if (first) {
    await checkRegistry(first);
    if (timeCache.has(first)) await runWithConcurrency(rest, concurrency, checkRegistry, deadline);
  }
  if (deadline.aborted) {
    errors.push(
      'Registry check reached its ' +
        deadlineMs / 1000 +
        's deadline with ' +
        timeCache.size +
        '/' +
        uniqueNames.length +
        ' package metadata responses.'
    );
  }

  // 4. Correlate package versions with publish dates
  const datedPackages = [];

  for (const pkg of packages) {
    const times = timeCache.get(pkg.name);
    if (!times) continue;
    const publishTimeStr = times[pkg.version];
    const publishMs = typeof publishTimeStr === 'string' ? Date.parse(publishTimeStr) : NaN;

    if (!Number.isFinite(publishMs)) {
      errors.push(
        `Could not resolve publish time for ${pkg.name}@${pkg.version} from registry metadata.`
      );
      continue;
    }

    datedPackages.push({
      name: pkg.name,
      version: pkg.version,
      time: publishTimeStr,
      timeMs: publishMs,
    });

    if (cutoffMs !== null && publishMs > cutoffMs) {
      errors.push(
        `Package ${pkg.name}@${pkg.version} was published at ${publishTimeStr}, which is NEWER than cutoff ${before}`
      );
    }
  }

  // 5. Deduplicate and sort by publish date descending
  const seenKey = new Set();
  const uniqueDated = [];
  for (const item of datedPackages) {
    const key = `${item.name}@${item.version}`;
    if (!seenKey.has(key)) {
      seenKey.add(key);
      uniqueDated.push(item);
    }
  }

  uniqueDated.sort((a, b) => b.timeMs - a.timeMs);
  const newest = uniqueDated.slice(0, 5).map(({ name, version, time }) => ({
    name,
    version,
    time,
  }));

  return {
    ok: errors.length === 0,
    errors,
    newest,
    totalPackages: packages.length,
    uniquePackages: uniqueNames.length,
  };
}

// ============================================================================
// CLI Entry Point
// ============================================================================

export async function main() {
  const args = process.argv.slice(2);
  let before = null;
  let lockfilePath = resolve(process.cwd(), 'package-lock.json');

  for (const arg of args) {
    if (arg.startsWith('--before=')) {
      before = arg.slice('--before='.length);
    } else if (arg.startsWith('--lockfile=')) {
      lockfilePath = resolve(process.cwd(), arg.slice('--lockfile='.length));
    }
  }

  const raw = await readFile(lockfilePath, 'utf8');
  const lockfile = JSON.parse(raw);

  console.log(
    `Auditing ${lockfilePath} (${Object.keys(lockfile.packages || {}).length} entries)...`
  );
  if (before) {
    console.log(`Enforcing publish cutoff: ${before}`);
  }

  let lastLogTime = Date.now();
  const result = await verifyLockfile(lockfile, {
    before,
    onProgress: (done, total) => {
      const now = Date.now();
      if (now - lastLogTime >= 5000 || done === total) {
        console.log('Progress: ' + done + '/' + total + ' packages checked.');
        lastLogTime = now;
      }
    },
  });

  console.log('\nTop 5 newest packages in lockfile:');
  for (const pkg of result.newest) {
    console.log('  - ' + pkg.name + '@' + pkg.version + ' (' + pkg.time + ')');
  }

  if (!result.ok) {
    console.error('\nFAILED with ' + result.errors.length + ' error(s):');
    for (const error of result.errors) console.error('  - ' + error);
    process.exitCode = 1;
    return;
  }

  const cutoffLabel = before ? ' and meet the cutoff' : '';
  console.log(
    '\nPASSED: All ' + result.totalPackages + ' dependency entries are valid' + cutoffLabel + '.'
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
