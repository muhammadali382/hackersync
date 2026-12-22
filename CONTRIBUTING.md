# Contributing to HackerSync

Start with the [setup guide](README.md#quick-start), [architecture](docs/architecture.md) and [open issues](https://github.com/muhammadali382/hackersync/issues). Discuss changes to permissions, dependencies, storage, public messages or repository writes before implementing them. Follow the [code of conduct](CODE_OF_CONDUCT.md). Report security issues [privately](SECURITY.md).

## Develop on a branch

Use Node 22, npm and desktop Firefox 140 or later. Fork the repository, create a focused branch from main, and run `npm ci --ignore-scripts`. Run `npm run build` followed by `npm run ext:run` to load a temporary profile.

Write a failing test for each regression. Use strict TypeScript, named exports and typed errors. Keep the core deterministic, network calls in adapters and Firefox APIs in platform wrappers. Use the existing DOM components and CSS for UI work. Preserve keyboard navigation and visible focus. Validate external data at the boundary.

## Before opening a pull request

```sh
npm run typecheck
npm run lint
npm run format
npm test
npm run build
npm run ext:lint
node scripts/check-ext-warnings.mjs
node scripts/assert-prod-dist.mjs
node --experimental-strip-types scripts/test-fixture-security.ts
node --experimental-strip-types tests/e2e/firefox.mjs
```

Use synthetic fixtures and mocks. Never use a real account in automation. Do not commit HAR files, credentials, personal data, private solutions, build products or logs. For UI changes include sanitized screenshots and keyboard test results. Report checks that failed or could not run. After committing, `npm run verify` tests an isolated archive of HEAD.

The [Firefox scenario](tests/e2e/firefox.mjs) uses a disposable profile and local mock services to test sign-in, setup, imports, duplicate prevention and scheduled work. It seeds jobs after detection, so live submission capture still needs separate verification. The [Firefox workflow](.github/workflows/firefox.yml) runs this scenario in CI.

Stage explicit paths, review the staged diff, use Conventional Commits and link a related issue when available. Update relevant docs and evidence in the same change. Keep unrelated edits separate.

## Dependencies

Dependency changes require owner approval, exact versions, the npm registry, disabled lifecycle scripts and a minimum publication age of 14 days for the entire resolved tree. Commit both package files together. Verify the install with `npm ci --ignore-scripts` and `npm ls` in an isolated checkout without legacy peer flags.

```sh
node scripts/check-lockfile-age.mjs --before="$(node -p 'new Date(Date.now() - 14 * 86400000).toISOString()')"
npm audit --omit=dev
npm audit
```

Review development advisories separately and update [third-party notices](THIRD_PARTY_NOTICES.md) when needed. Dependabot proposes updates. Its cooldown applies to version updates. Security PRs and transitive packages must still clear the lockfile check. Never merge a failing dependency change automatically.

## Update the extension artwork

Edit `public/brand/hackersync-icon.svg` to change the shared icon shape. The white tile keeps the Firefox toolbar icon visible on dark browser themes. The in-app mark uses the same shape with a transparent background. With ImageMagick installed, run from the repository root:

```sh
for size in 16 32 48 96; do
  magick -background none public/brand/hackersync-icon.svg \
    -resize "${size}x${size}" -strip "public/brand/hackersync-$size.png"
done

sed '/  <rect /d' public/brand/hackersync-icon.svg |
  magick -background none svg:- -resize 128x128 -strip public/brand/hackersync-mark.png

npm run build
npm run ext:lint
```

Keep the background tile as a single `<rect>` line so the transparent export can remove it. Update the artwork in `docs/hackersync.svg` if the README should match. The in-app lettering lives in `src/ui/components/identity.ts` and its colors live in `src/ui/styles/brand.css`.

In Firefox, open `about:debugging#/runtime/this-firefox` and click **Reload** beside HackerSync. If it is absent, click **Load Temporary Add-on** and select `dist/manifest.json`. Check the toolbar and reopen the popup and dashboard to see the updated artwork.
