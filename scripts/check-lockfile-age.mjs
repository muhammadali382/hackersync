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

import { Buffer } from 'node:buffer';
import console from 'node:console';
import { readFile } from 'node:fs/promises';
import https from 'node:https';
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import zlib from 'node:zlib';

// Shared HTTPS Agent with keepAlive for reuse across concurrent connections
export const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 16 });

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
      if (parsedUrl.hostname !== 'registry.npmjs.org') {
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

export function defaultFetch(url, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const timeoutMs = options.timeoutMs || 60000;
    const req = https.get(
      url,
      {
        family: 4, // Force IPv4 to avoid IPv6 unreachable connection timeouts
        agent: httpsAgent,
        headers: {
          'user-agent': 'hackersync-lockfile-age-checker/1.0',
          accept: 'application/json',
          'accept-encoding': 'gzip, deflate',
        },
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          defaultFetch(res.headers.location, options).then(resolvePromise, rejectPromise);
          return;
        }

        let stream = res;
        const encoding = res.headers['content-encoding'];
        if (encoding === 'gzip') {
          stream = res.pipe(zlib.createGunzip());
        } else if (encoding === 'deflate') {
          stream = res.pipe(zlib.createInflate());
        }

        const chunks = [];
        stream.on('data', (chunk) => {
          chunks.push(chunk);
        });
        stream.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          try {
            const data = JSON.parse(body);
            resolvePromise({
              ok: res.statusCode >= 200 && res.statusCode < 300,
              status: res.statusCode,
              statusText: res.statusMessage,
              json: async () => data,
            });
          } catch (parseErr) {
            rejectPromise(
              new Error(`Failed to parse registry JSON for ${url}: ${parseErr.message}`)
            );
          }
        });
        stream.on('error', rejectPromise);
      }
    );

    req.on('error', rejectPromise);
    req.on('timeout', () => {
      req.destroy(new Error(`Connection timed out after ${timeoutMs}ms for ${url}`));
    });
    req.setTimeout(timeoutMs);
  });
}

// ============================================================================
// Concurrent Registry Fetcher with Retries
// ============================================================================

export async function fetchPackageTimeMap(
  packageName,
  fetchFn = defaultFetch,
  maxRetries = 2,
  timeoutMs = 15000
) {
  const encodedName = packageName.startsWith('@')
    ? '@' + encodeURIComponent(packageName.slice(1))
    : encodeURIComponent(packageName);
  const url = `https://registry.npmjs.org/${encodedName}`;

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetchFn(url, { timeoutMs });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
      }
      const data = await res.json();
      return data.time || {};
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Failed to fetch registry data for ${packageName} after ${maxRetries + 1} attempts: ${lastError?.message || lastError}`
  );
}

export async function runWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let currentIndex = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (currentIndex < items.length) {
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
    concurrency = 4,
    maxRetries = 2,
    timeoutMs = 60000,
  } = options;

  const errors = [];
  const packages = extractPackagesFromLockfile(lockfile);

  // 1. Static validation: resolved URL origin and integrity
  for (const pkg of packages) {
    const originErrors = validatePackageOrigin(pkg);
    errors.push(...originErrors);
  }

  // 2. Collect unique package names
  const uniqueNames = Array.from(new Set(packages.map((p) => p.name)));
  const timeCache = new Map();

  // 3. Fetch registry metadata concurrently
  let completedCount = 0;
  const onProgress = options.onProgress;
  await runWithConcurrency(uniqueNames, concurrency, async (name) => {
    try {
      const times = await fetchPackageTimeMap(name, fetchFn, maxRetries, timeoutMs);
      timeCache.set(name, times);
    } catch (err) {
      errors.push(err.message);
    } finally {
      completedCount++;
      if (onProgress) {
        onProgress(completedCount, uniqueNames.length);
      }
    }
  });

  // 4. Correlate package versions with publish dates
  const cutoffMs = before ? new Date(before).getTime() : null;
  if (before && Number.isNaN(cutoffMs)) {
    throw new Error(`Invalid --before date format: ${before}`);
  }

  const datedPackages = [];

  for (const pkg of packages) {
    const times = timeCache.get(pkg.name);
    const publishTimeStr = times ? times[pkg.version] : undefined;

    if (!publishTimeStr) {
      errors.push(
        `Could not resolve publish time for ${pkg.name}@${pkg.version} from registry metadata.`
      );
      continue;
    }

    const publishMs = new Date(publishTimeStr).getTime();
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

  try {
    let lastLogTime = Date.now();
    const result = await verifyLockfile(lockfile, {
      before,
      onProgress: (done, total) => {
        const now = Date.now();
        if (now - lastLogTime >= 5000 || done === total) {
          console.log(`Progress: ${done}/${total} packages audited...`);
          lastLogTime = now;
        }
      },
    });

    console.log('\nTop 5 newest packages in lockfile:');
    for (const p of result.newest) {
      console.log(`  - ${p.name}@${p.version} (${p.time})`);
    }

    if (!result.ok) {
      console.error(`\nFAILED with ${result.errors.length} error(s):`);
      for (const err of result.errors) {
        console.error(`  - ${err}`);
      }
      process.exit(1);
    }

    console.log(
      `\nPASSED: All ${result.totalPackages} package dependencies are valid and older than cutoff.`
    );
  } finally {
    httpsAgent.destroy();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
