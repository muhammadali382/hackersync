declare module 'node:fs' {
  export function readFileSync(path: string, encoding: string): string;
  export function writeFileSync(path: string, data: string, encoding: string): void;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
}

declare module 'node:path' {
  export function join(...paths: string[]): string;
  export function basename(path: string, ext?: string): string;
}

declare const process: {
  argv: string[];
  cwd(): string;
  exit(code?: number): never;
};
