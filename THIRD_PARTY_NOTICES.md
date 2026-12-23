# Third-Party Notices

HackerSync bundles minimal third-party software. Runtime extension code has **one** production dependency (`zod`), and zero UI framework dependencies.

## Production Dependencies (Bundled in Extension)

The extension package includes the full HackerSync and Zod license texts in `LICENSES.txt`.

- **zod** (`4.6.7`) — MIT License — TypeScript-first schema validation (`https://zod.dev`).

## Development & Build Tooling (Not Bundled)

- **vite** (`8.3.8`) — MIT License — Module bundler
- **typescript** (`6.0.3`) — Apache-2.0 License — Static type checker
- **vitest** (`4.1.12`) — MIT License — Unit and integration test runner
- **eslint** (`10.13.0`), **@eslint/js** (`10.0.1`), **typescript-eslint** (`8.72.0`) — MIT License — Linting and layer boundary enforcement
- **prettier** (`3.9.10`) — MIT License — Code formatting
- **web-ext** (`10.8.0`) — MPL-2.0 License — Firefox extension linting, packaging, and signing
- **@types/firefox-webext-browser** (`143.0.1`), **@types/node** (`22.20.5`) — MIT License — Type definitions

## Supply-Chain & Vulnerability Policy

- All dependencies are pinned to exact versions in `package.json` and `package-lock.json`.
- `npm audit --omit=dev` is a blocking CI gate (0 production vulnerabilities).
- `scripts/check-lockfile-age.mjs` enforces a minimum 14-day package publish age.
