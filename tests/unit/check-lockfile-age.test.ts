import { describe, expect, it, vi } from 'vitest';
import {
  extractPackagesFromLockfile,
  validatePackageOrigin,
  verifyLockfile,
  type FetchLike,
} from '../../scripts/check-lockfile-age.mjs';

describe('scripts/check-lockfile-age.mjs', () => {
  const sampleLockfile = {
    name: 'test-project',
    lockfileVersion: 3,
    packages: {
      '': {
        name: 'test-project',
      },
      'node_modules/alpha': {
        version: '1.0.0',
        resolved: 'https://registry.npmjs.org/alpha/-/alpha-1.0.0.tgz',
        integrity: 'sha512-alpha-hash',
      },
      'node_modules/beta': {
        version: '2.0.0',
        resolved: 'https://registry.npmjs.org/beta/-/beta-2.0.0.tgz',
        integrity: 'sha512-beta-hash',
      },
      'node_modules/gamma/node_modules/delta': {
        version: '3.0.0',
        resolved: 'https://registry.npmjs.org/delta/-/delta-3.0.0.tgz',
        integrity: 'sha512-delta-hash',
      },
    },
  };

  it('extracts packages from lockfile skipping the root', () => {
    const packages = extractPackagesFromLockfile(sampleLockfile);
    expect(packages.length).toBe(3);

    expect(packages[0]).toEqual({
      path: 'node_modules/alpha',
      name: 'alpha',
      version: '1.0.0',
      resolved: 'https://registry.npmjs.org/alpha/-/alpha-1.0.0.tgz',
      integrity: 'sha512-alpha-hash',
    });

    expect(packages[2]).toEqual({
      path: 'node_modules/gamma/node_modules/delta',
      name: 'delta',
      version: '3.0.0',
      resolved: 'https://registry.npmjs.org/delta/-/delta-3.0.0.tgz',
      integrity: 'sha512-delta-hash',
    });
  });

  it('validates resolved URL origin and integrity checksums', () => {
    const validPkg = {
      path: 'node_modules/alpha',
      name: 'alpha',
      version: '1.0.0',
      resolved: 'https://registry.npmjs.org/alpha/-/alpha-1.0.0.tgz',
      integrity: 'sha512-hash',
    };
    expect(validatePackageOrigin(validPkg)).toEqual([]);

    const badHostPkg = {
      path: 'node_modules/alpha',
      name: 'alpha',
      version: '1.0.0',
      resolved: 'https://evil-registry.com/alpha/-/alpha-1.0.0.tgz',
      integrity: 'sha512-hash',
    };
    const badHostErrors = validatePackageOrigin(badHostPkg);
    expect(badHostErrors.length).toBe(1);
    expect(badHostErrors[0]).toContain('forbidden host: evil-registry.com');

    const missingIntegrityPkg = {
      path: 'node_modules/alpha',
      name: 'alpha',
      version: '1.0.0',
      resolved: 'https://registry.npmjs.org/alpha/-/alpha-1.0.0.tgz',
    };
    const missingIntegrityErrors = validatePackageOrigin(missingIntegrityPkg);
    expect(missingIntegrityErrors.length).toBe(1);
    expect(missingIntegrityErrors[0]).toContain("missing 'integrity'");
  });

  it('verifies lockfile with mock registry fetch and orders newest 5 packages', async () => {
    const mockTimeData: Record<string, Record<string, string>> = {
      alpha: { '1.0.0': '2026-01-15T00:00:00.000Z' },
      beta: { '2.0.0': '2026-06-01T00:00:00.000Z' },
      delta: { '3.0.0': '2026-03-20T00:00:00.000Z' },
    };

    const fakeFetch = vi.fn(async (url: string) => {
      const pkgName = url.replace('https://registry.npmjs.org/', '');
      const time = mockTimeData[pkgName] || {};
      return {
        ok: true,
        status: 200,
        json: async () => ({ time }),
      };
    }) as unknown as FetchLike;

    const result = await verifyLockfile(sampleLockfile, {
      before: '2026-11-01T00:00:00.000Z',
      fetchFn: fakeFetch,
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.totalPackages).toBe(3);
    expect(result.newest.length).toBe(3);

    // Newest first: beta (June), delta (March), alpha (Jan)
    expect(result.newest[0]!.name).toBe('beta');
    expect(result.newest[1]!.name).toBe('delta');
    expect(result.newest[2]!.name).toBe('alpha');
  });

  it('fails verification if any package was published after the cutoff date', async () => {
    const mockTimeData: Record<string, Record<string, string>> = {
      alpha: { '1.0.0': '2026-01-15T00:00:00.000Z' },
      beta: { '2.0.0': '2026-11-15T00:00:00.000Z' }, // Newer than cutoff
      delta: { '3.0.0': '2026-03-20T00:00:00.000Z' },
    };

    const fakeFetch = vi.fn(async (url: string) => {
      const pkgName = url.replace('https://registry.npmjs.org/', '');
      const time = mockTimeData[pkgName] || {};
      return {
        ok: true,
        status: 200,
        json: async () => ({ time }),
      };
    }) as unknown as FetchLike;

    const result = await verifyLockfile(sampleLockfile, {
      before: '2026-11-01T00:00:00.000Z',
      fetchFn: fakeFetch,
    });

    expect(result.ok).toBe(false);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain(
      'Package beta@2.0.0 was published at 2026-11-15T00:00:00.000Z, which is NEWER'
    );
  });

  it('retries transient failures up to maxRetries', async () => {
    let callCount = 0;
    const fakeFetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        throw new Error('Temporary network glitch');
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          time: { '1.0.0': '2026-01-01T00:00:00.000Z' },
        }),
      };
    }) as unknown as FetchLike;

    const singlePkgLockfile = {
      lockfileVersion: 3,
      packages: {
        'node_modules/alpha': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/alpha/-/alpha-1.0.0.tgz',
          integrity: 'sha512-hash',
        },
      },
    };

    const result = await verifyLockfile(singlePkgLockfile, {
      fetchFn: fakeFetch,
      maxRetries: 2,
    });

    expect(result.ok).toBe(true);
    expect(callCount).toBe(2);
  });
  it('tries only the registry probe when every request fails', async () => {
    const fetchFn = vi.fn<FetchLike>().mockRejectedValue(new Error('Registry unavailable'));
    const result = await verifyLockfile(sampleLockfile, { fetchFn, maxRetries: 1 });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      'Could not read npm registry metadata for alpha: Registry unavailable',
    ]);
    expect(result.newest).toEqual([]);
  });

  it('fails closed when the overall registry deadline expires', async () => {
    const fetchFn: FetchLike = async (_url, { signal } = {}) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    const result = await verifyLockfile(sampleLockfile, { fetchFn, deadlineMs: 20 });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      'Registry check reached its 0.02s deadline with 0/3 package metadata responses.',
    ]);
  });

  it('rejects invalid publish timestamps even when npm returns valid JSON', async () => {
    const fetchFn: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ time: { '1.0.0': 'invalid', '2.0.0': 'invalid', '3.0.0': 'invalid' } }),
    });
    const result = await verifyLockfile(sampleLockfile, { fetchFn, before: '2026-12-04' });
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(3);
  });
});

it('rejects local links and unversioned targets', async () => {
  const result = await verifyLockfile({
    packages: {
      '': {},
      local: { name: 'sample' },
      'node_modules/sample': { link: true, resolved: 'local' },
    },
  });
  expect(result.ok).toBe(false);
});
