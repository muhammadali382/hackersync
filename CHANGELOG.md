# Changelog

## Unreleased

The current development manifest is version 0.1.0. A signed release has not been verified.

### Added

- Firefox submission detection, assessment filtering and automatic GitHub sync for accepted practice solutions.
- Device authorization, private repository setup, per-problem README generation and configurable commit messages.
- A resumable history import, retry queue, diagnostics and local data controls.
- Automated Firefox testing with local mock services, dependency checks and release preparation.

### Fixed

- Public destinations require explicit confirmation. Folder ownership checks use the exact destination directory.
- Previously synced challenges keep their saved paths when titles or import prefixes change.

### Compatibility

Desktop Firefox 140 or later is required for built-in data consent. Live-account and signed-build checks remain open in the [release tracker](docs/TRACKER.md#p8--release).
