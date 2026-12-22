# HackerSync architecture

HackerSync runs entirely in Firefox. The extension talks directly to HackerRank and GitHub. There is no application server.

## From submission to commit

1. The [HackerRank adapter](../src/adapters/hackerrank/) observes practice submissions, passes response bytes through unchanged and validates the response. The default assessment guard rejects ambiguous contexts. Only accepted submissions qualify for sync.
2. The [background page](../src/background/) coordinates sign-in, persisted jobs and alarm-driven retries. It can unload between steps. Imports use the same repository safeguards as automatic sync.
3. [Core logic](../src/core/) normalizes file paths, plans imports and computes content hashes for deduplication. New automatic syncs use a title-derived folder at the repository root with a verified slug as fallback. Existing mappings are preserved. Imports follow the same folder rules. Firefox alarms resume pending imports from a saved cursor between commits.
4. The [GitHub adapter](../src/adapters/github/) verifies ownership and writes the solution and generated README in one commit. Empty repositories can receive an initial root README. Branch updates never force a push. A competing write requires fresh ownership checks.

## Boundaries

Use [shared contracts](../src/shared/) for messages and ports. Keep Firefox API calls in [platform wrappers](../src/platform/), network validation in adapters and business rules in core. The [UI](../src/ui/) sends typed requests. The [content script](../src/content/) displays passive notifications. Keep credentials out of views, logs and fixtures.

See the [architecture decisions](adr/), [privacy policy](../PRIVACY.md) and [contributor checks](../CONTRIBUTING.md).
