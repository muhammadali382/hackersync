# Changelog

## 1.0.1 (unreleased)

- Queued syncs check the original GitHub account, repository, visibility and branch. Recover pending work from earlier versions through **Settings → Import history**.
- Automatic sync and imports check challenge details for assessment indicators. Automatic sync also checks the returned submission identity.
- A delayed retry can no longer replace a newer synced solution. Runtime variants sharing one file use the latest synced submission for duplicate checks.
- Imports honour a saved folder prefix for new problems.

## 1.0.0

HackerSync’s first release lets you save accepted HackerRank practice solutions to a GitHub repository you choose.

### Sync and organize solutions

- Connect GitHub through device authorization. Create a private repository or link an existing one. Public repositories require confirmation.
- Save solutions by problem and language. HackerSync skips identical submissions and preserves existing folder paths.
- Generate a README with a link to the challenge. Customize commit messages and control when problem statements are included.
- Track sync activity in the Firefox popup and open the corresponding GitHub commit.

### Import earlier work

- Scan accepted practice submissions and filter by language, difficulty or sync status.
- Select individual problems or all matching results. Create one commit per problem or group up to 10 problems per commit.
- Pause and resume an import, retry failed items and review recent imports. Scan again to restore eligibility for missing files.

### Privacy and compatibility

- Assessment protection is enabled by default. HackerSync skips submissions it cannot verify as practice while this protection is on.
- Settings, credentials and sync history stay in your Firefox profile. HackerSync uses no analytics service.
- Desktop Firefox 140 or later is required. HackerSync relies on unofficial HackerRank endpoints that can change.
