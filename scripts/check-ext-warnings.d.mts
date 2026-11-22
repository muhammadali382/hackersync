export declare const ALLOWED_WARNING_CODES: Set<string>;

export interface VerifyExtWarningsResult {
  valid: boolean;
  warningCodes: string[];
  warningsCount: number;
}

export declare function verifyExtWarnings(distDir?: string): VerifyExtWarningsResult;
