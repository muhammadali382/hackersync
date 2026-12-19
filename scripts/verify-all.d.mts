/**
 * Type declarations for scripts/verify-all.mjs
 */

export interface ParsedVitestResult {
  totalFiles: number;
  passedFiles: number;
  failedFiles: number;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  expectedFailTests: number;
  success: boolean;
  parseError?: string;
}

export interface VerifyRow {
  name: string;
  command: string;
  exitCode: number;
  detail: string;
  blocking: boolean;
}

export interface VerifyAllResult {
  table: string;
  rows: VerifyRow[];
  allPassed: boolean;
  tempDir: string;
}

export interface VerifyOptions {
  repoDir?: string;
  withAudit?: boolean;
  keepTemp?: boolean;
  targetTempDir?: string | null;
  logFn?: (msg: string) => void;
}

export function parseVitestJson(rawJson: string | unknown): ParsedVitestResult;
export function formatDuration(ms: number): string;
export function formatDetail(
  checkName: string,
  result: {
    exitCode: number;
    stdout?: string;
    stderr?: string;
    durationMs?: number;
    parsedTest?: ParsedVitestResult;
    nonBlocking?: boolean;
    timedOut?: boolean;
  }
): string;
export function renderTable(rows: VerifyRow[]): string;
export function executeCommand(
  command: string,
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeout?: number;
  }
): {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
};
export function runVerifyAll(options?: VerifyOptions): Promise<VerifyAllResult>;
export function main(): Promise<void>;
