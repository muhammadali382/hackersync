# Rebuild HackerSync

Use Linux with Node.js 22, npm, and access to the npm registry. The production build needs no account or signing credentials. Start at the root of the extracted source archive.

```sh
unset HACKERSYNC_DEV
npm ci --ignore-scripts --no-audit
npm run build
node scripts/assert-prod-dist.mjs
npm run ext:lint
```

Vite builds the UI, generates the manifest from `src/manifest.ts`, and bundles the background and content scripts. The build plugin in `build/plugins/` removes Zod's dynamic compilation path to comply with extension content security policy.

The contents of `dist/` form the extension. Extract the extension ZIP into a separate empty directory and compare the two trees with `diff -qr`. ZIP timestamps can differ between builds. The source bundle contains production build inputs only. Run the test suite from the complete repository.
