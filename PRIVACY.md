# HackerSync privacy notice

HackerSync runs inside Firefox. It has no application server, advertising, analytics or automatic crash reporting. It communicates with HackerRank and GitHub to perform the operations below. The project maintainer does not receive a copy of your sync data through a separate service.

## How data moves

| Operation                    | Data and destination                                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Detect and check submissions | Firefox observes matching HackerRank submission responses. The extension uses your signed-in session on `www.hackerrank.com` to read verdicts, challenge identifiers, language, submitted source and problem details. Scanning history requests earlier submissions and checks the linked GitHub branch’s file listing for previously synced paths. |
| Connect GitHub               | The GitHub device flow exchanges authorization codes with `github.com`. HackerSync uses the resulting token with `api.github.com` to verify identity, list or create repositories and check permissions. The OAuth `repo` scope gives broader access than the destination you select.                                                               |
| Save a solution              | GitHub receives source code, file paths, commit messages and, when enabled, a generated README containing problem metadata, links and possibly the problem statement. HackerRank session credentials are not part of the commit.                                                                                                                    |

Firefox's installation disclosure covers authentication information and website content. The extension does not ask for your GitHub or HackerRank password. [HackerRank](https://www.hackerrank.com/privacy) and [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) operate their own services. Opening external links or viewing linked images can contact their respective hosts.

## Firefox permissions

- HackerRank access, `webRequest` and `webRequestBlocking` let HackerSync observe submission responses and pass them through unchanged.
- GitHub website and API access let you authorize HackerSync, choose a repository and save solutions.
- `storage` keeps your settings, GitHub token and pending work in Firefox.
- `alarms` and `notifications` let HackerSync retry pending work and report sync results.

## What stays in the Firefox profile

Extension local storage holds GitHub authorization and account details, settings, repository selection, pending jobs, scan results, selected submission IDs, import progress, up to 200 recent import records (problem titles, languages, timestamps, repository and commit details), hashes and folder mappings, recent history (up to 200 events) and redacted diagnostics. The queue tracks submission identifiers. HackerSync fetches code for processing and does not maintain a local archive of solutions. Firefox profile users with sufficient access may be able to inspect local storage. The extension does not use Firefox Sync for these records.

Badges, notifications and page feedback can reveal activity on a shared screen. Diagnostics can contain operational details. Review anything you copy before sharing it with support.

## Your controls

- Keep the assessment guard enabled. Its default behavior skips submissions it cannot verify as practice. Check that you have permission to share both code and statements.
- New repositories default to private. A public destination exposes commits to anyone. The automatic statement setting uses the saved repository visibility. Reselect the destination after changing visibility on GitHub. Select **Never** to exclude statements from future generated READMEs.
- Clear recent imports independently of duplicate protection. Pause automatic sync or cancel an import to stop future work. A batch already in progress can finish. Unlinking a repository leaves the GitHub account connected. Signing out removes local authorization but can leave preferences and history.
- Use **Settings → Diagnostics & data → Reset local data** to clear extension storage. Revoke the OAuth grant separately on GitHub. Local resets, uninstalling and changes to settings do not delete GitHub commits or HackerRank submissions.

Use [private reporting](SECURITY.md) for a suspected disclosure or **Settings → About → Project & contact → Email** for privacy questions. Please omit personal data and credentials.
