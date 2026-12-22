<p align="center">
  <img src="public/brand/hackersync-96.png" width="80" height="80" alt="">
</p>

# HackerSync

Save accepted HackerRank practice solutions to GitHub from Firefox. HackerSync organizes code by problem, generates a README for each problem, and lets you import earlier submissions. It runs in your browser without a HackerSync server.

**Development preview.** You can build and load the extension locally. Live account testing, signed-build checks, and release review are still pending. Start with a private test repository.

HackerSync is an independent, unofficial project. It is not affiliated with or endorsed by HackerRank or GitHub. It uses non-public HackerRank endpoints that may change without notice.

[Quick start](#quick-start) · [History import](#import-earlier-solutions) · [Privacy](#privacy-and-permissions) · [Troubleshooting](#troubleshooting) · [Contributing](#contributing)

[Privacy](PRIVACY.md) · [Security](SECURITY.md) · [Support](SUPPORT.md) · [Contributing guide](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changelog](CHANGELOG.md)

## What lands in your repository

Suppose you solve **Simple Array Sum** in Python, then solve it again in C++. With README generation enabled, the problem folder can look like this.

```text
simple-array-sum/
├── README.md
├── Solution.cpp
└── Solution.py
```

The README links to the problem and lists the solutions. A new accepted solution using the same file extension updates that file. Git history keeps the previous version. For example, Python and PyPy both use `Solution.py`. See the [language mapping](src/core/languages.ts) for other extensions.

New automatic syncs use the problem title to create a folder at the repository root. HackerSync remembers the folder for later submissions, even if the problem title changes. It skips identical content and checks for folder conflicts before writing.

## Quick start

### 1. Build and load the extension

Use Git, Node.js 22 with npm, and desktop Firefox 140 or later. Run these commands in a terminal.

```sh
git clone https://github.com/muhammadali382/hackersync.git
cd hackersync
npm ci --ignore-scripts
npm run build
npm run ext:run
```

The last command opens Firefox with the extension temporarily installed. Keep the terminal running. Sign in to HackerRank **in that Firefox profile** so the extension can read your practice submissions.

To use an existing Firefox profile instead, stop after the build. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `dist/manifest.json`. Temporary installations last until Firefox restarts.

### 2. Choose a destination

1. Open HackerSync from the Firefox extensions menu and select **Authenticate with GitHub**.
2. Select **Copy code**, then **Continue on GitHub**. Enter the code and review the access request. Setup continues when HackerSync verifies your account.
3. Create a private repository or choose an existing repository you can push to. Check the owner, name, and visibility before confirming. A public repository exposes your solutions to anyone.

The GitHub device flow requests the `repo` OAuth scope. **That permission is broader than the repository you select in HackerSync.** Review the grant before authorizing it. The selected repository is the extension's sync destination.

### 3. Verify your first sync

Submit your own solution to a practice problem and wait for an **Accepted** verdict. Check the popup for sync status, then open the destination branch on GitHub and inspect the problem folder. A wrong answer should produce no commit. Submitting identical accepted code again should produce no duplicate commit.

## Import earlier solutions

Open the dashboard by clicking the HackerSync name or logo in the popup. Go to **Import history** and choose **Scan history**. Review the destination, eligible solutions, and skipped items before choosing **Start import**.

- Imports group up to 25 planned solutions per commit. You can pause, resume, or retry individual failures.
- To group imported problems under a directory such as `practice/arrays`, set **Import folder prefix** under **Output & templates** before scanning.
- Changing the prefix preserves sync history. It does not move existing GitHub files or change the root location for new automatic syncs.
- Cancelling stops further work. Commits already pushed remain in the repository.

## Customize sync

Open the gear in the popup to access Settings.

| Setting              | What you can change                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| Account & repository | Switch the destination or unlink the repository locally.                                           |
| Output & templates   | Preview commit messages, configure the import prefix, and control README and statement generation. |
| Sync behavior        | Pause automatic sync and filter languages. Keep the assessment guard enabled.                      |
| Theme                | Choose one of four light palettes.                                                                 |

The default commit template is `{action}: {title} [{language}]`. For example, a new Python 3 solution can produce `Add: Simple Array Sum [Python 3]`. Use `{slug}` to include the HackerRank problem identifier.

## Privacy and permissions

Firefox asks for consent to transmit authentication information and website content during installation. HackerSync uses GitHub device authorization and your existing HackerRank session. It sends credentials only to the service they belong to.

HackerSync reads submission details, source code, and problem information using your signed-in HackerRank session. It sends solution files, generated documentation, and commit metadata to GitHub. There is no analytics or telemetry service.

| Firefox access                                      | Purpose                                                                                |
| --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| HackerRank host, `webRequest`, `webRequestBlocking` | Observe submission responses and pass the response through to the page.                |
| GitHub and GitHub API hosts                         | Authorize your account, check repository access, and create commits.                   |
| `storage`                                           | Keep the GitHub token, settings, queue, and sync records in the local Firefox profile. |
| `alarms`, `notifications`                           | Schedule background work and report sync outcomes.                                     |

The assessment guard is enabled by default and skips submissions it cannot verify as practice. Keep it enabled. Only publish code and problem material you have permission to share.

By default, generated READMEs include problem statements only for destinations recorded as private. Before making a repository public, review its files **and commit history**. Changing the statement setting does not remove material already committed. If you change visibility on GitHub, reselect the repository to refresh its saved visibility.

Unlinking a repository leaves its files on GitHub. To withdraw the OAuth grant, revoke HackerSync under **GitHub Settings → Applications → Authorized OAuth Apps**.

## Troubleshooting

| Symptom                                | What to check                                                                                                                                                                     |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No commit after an accepted submission | Check the Firefox profile, HackerRank sign-in, selected repository, auto-sync switch, and language filters. Identical code and excluded submissions are skipped.                  |
| GitHub asks you to reconnect           | Authenticate again and verify that the account has push access to the destination.                                                                                                |
| A folder conflict blocks sync          | Inspect the folder and its README. HackerSync checks recorded solution paths and generated README markers. Choose a separate repository if the folder belongs to another project. |
| A job is waiting to retry              | Restore connectivity or wait for the service rate limit to reset. Check the dashboard before resubmitting.                                                                        |
| HackerRank data cannot be read         | Sign in again. If the issue persists, report the error code and Firefox version. Never attach raw traffic recordings, tokens, cookies, or private solution code.                  |

## Contributing

HackerSync is a Firefox Manifest V2 extension built with TypeScript, Vite, and Zod. The UI uses DOM APIs and CSS. The background page coordinates the work and can resume it from local storage.

| Code                                                          | Responsibility                                                                   |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Background](src/background/)                                 | Submission jobs, authorization, scheduling, import progress, and message routing |
| [Adapters](src/adapters/)                                     | HackerRank response validation and GitHub repository operations                  |
| [Core](src/core/)                                             | Path safety, language mapping, README generation, deduplication, and retry rules |
| [Platform](src/platform/) and [shared contracts](src/shared/) | Firefox API wrappers, validated messages, domain types, and errors               |
| [UI](src/ui/) and [content](src/content/)                     | Setup, popup, settings, import views, and in-page notifications                  |

### Check a working copy

```sh
npm run typecheck
npm run lint
npm run format
npm test
npm run build
npm run ext:lint
```

Tests use fixtures and mocks. The private-recording test skips when local recordings are absent. Never commit raw HAR files or real credentials.

### Run the Firefox scenario

With Firefox installed, build the extension and run the scenario from the repository root.

```sh
npm run build
node --experimental-strip-types tests/e2e/firefox.mjs
```

The [Firefox workflow](.github/workflows/firefox.yml) runs this scenario nightly and when the scenario or workflow changes on main. It opens a disposable headless profile and uses local mock services. No account or OAuth secrets are needed. It checks the signed-out popup, device login, private repository setup, import, duplicate prevention, and alarm-driven processing of saved jobs. It starts those jobs after detection, so the live submission listener still needs a separate check.

### Package and verify

Use `npm run build:dev` for the development harness and `npm run ext:build` for a production ZIP in `web-ext-artifacts/`. The ZIP is unsigned. Run `npm run verify` to check a clean archive of **committed HEAD**. It needs registry access and excludes uncommitted edits. Dependency changes must satisfy the project's 14-day publication cutoff.

Read the [architecture plan](docs/PLAN.md), [quality and manual test checklist](docs/QUALITY.md), [HackerRank API notes](docs/hackerrank-api-notes.md), and [implementation tracker](docs/TRACKER.md) before changing behavior. The [Phase 7 checklist](docs/P7-GATE-CHECKLIST.md) records the completed automated checks and the two Firefox checks carried into release preparation.

## License

HackerSync is available under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependency licenses.
