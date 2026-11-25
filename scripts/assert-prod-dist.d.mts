/**
 * Type declarations for scripts/assert-prod-dist.mjs
 */

export interface AssertProdDistResult {
  valid: boolean;
  errors: string[];
}

export function assertProdDist(distDir?: string): AssertProdDistResult;
