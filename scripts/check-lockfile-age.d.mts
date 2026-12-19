export interface LockfilePackage {
  path: string;
  name: string;
  version: string;
  resolved?: string;
  integrity?: string;
}

export interface DatedPackage {
  name: string;
  version: string;
  time: string;
  timeMs?: number;
}

export interface VerificationResult {
  ok: boolean;
  errors: string[];
  newest: Array<{ name: string; version: string; time: string }>;
  totalPackages: number;
  uniquePackages: number;
}

export type FetchLike = (
  url: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
) => Promise<{
  ok: boolean;
  status: number;
  statusText?: string;
  json: () => Promise<unknown>;
}>;

export interface VerifyOptions {
  before?: string | null;
  fetchFn?: FetchLike;
  concurrency?: number;
  maxRetries?: number;
  timeoutMs?: number;
  deadlineMs?: number;
  onProgress?: (completed: number, total: number) => void;
}

export function extractPackagesFromLockfile(lockfile: {
  packages?: Record<
    string,
    { name?: string; version?: string; link?: boolean; resolved?: string; integrity?: string }
  >;
}): LockfilePackage[];

export function validatePackageOrigin(pkg: LockfilePackage): string[];

export function defaultFetch(
  url: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<{
  ok: boolean;
  status: number;
  statusText?: string;
  json: () => Promise<unknown>;
}>;

export function fetchPackageTimeMap(
  packageName: string,
  fetchFn?: FetchLike,
  maxRetries?: number,
  timeoutMs?: number,
  signal?: AbortSignal
): Promise<Record<string, string>>;

export function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
  signal?: AbortSignal
): Promise<Array<R | { error: unknown }>>;

export function verifyLockfile(
  lockfile: {
    packages?: Record<
      string,
      { name?: string; version?: string; link?: boolean; resolved?: string; integrity?: string }
    >;
  },
  options?: VerifyOptions
): Promise<VerificationResult>;

export function main(): Promise<void>;
