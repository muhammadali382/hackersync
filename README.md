# ![HackerSync](docs/hackersync.svg)

**Save accepted HackerRank practice solutions to GitHub automatically.** HackerSync is a Firefox extension that keeps your solutions organized by problem and lets you import past work.

[Quick start](#quick-start) · [Example](#what-gets-saved) · [Import history](#import-earlier-solutions) · [Privacy](#privacy-and-permissions) · [FAQ](#faq)

**Development preview** — There’s no published Firefox add-on yet. You can try HackerSync locally with a private test repository.

## Features

- Sync accepted solutions and skip identical submissions.
- Generate a README for each problem with a link to the challenge.
- Preview earlier solutions before importing them.
- Pause automatic sync, filter languages and customize commit messages in Settings.

## Quick start

### Install the preview

You’ll need desktop Firefox 140 or later, Git, Node.js 22 and npm. Run these commands in a terminal.

```sh
git clone https://github.com/muhammadali382/hackersync.git
cd hackersync
npm ci --ignore-scripts
npm run build
npm run ext:run
```

Keep the terminal open. A new Firefox window will open with HackerSync temporarily installed. **Sign in to HackerRank in that window.** The temporary installation ends when Firefox restarts. You can also [use an existing Firefox profile](BUILD.md#load-the-build-in-an-existing-firefox-profile).

### Connect GitHub and sync your first solution

1. Open HackerSync from the Firefox extensions menu and select **Authenticate with GitHub**.
2. Select **Copy code**, then **Continue on GitHub**. Enter the code on GitHub and review the request. **GitHub’s `repo` permission grants broader access than the repository you choose.**
3. After approval, return to HackerSync if setup hasn’t reopened. Create a private repository or choose one you can write to. Confirm the repository name, visibility and auto-sync status.
4. Select **Open HackerRank** and submit a practice solution. Once it’s **Accepted**, check the HackerSync popup for sync status and open your repository to see the files.

## What gets saved

With README generation enabled, a Python solution for **Simple Array Sum** creates one folder.

```text
simple-array-sum/
├── README.md
└── Solution.py
```

A new Python solution updates `Solution.py`. You can still find previous versions in Git history. Solving the same problem in C++ adds `Solution.cpp` to the same folder. Both solutions share one README.

## Import earlier solutions

Select **Import previous solutions** after setup, or open **Settings → Import history**. Choose **Scan history** to find accepted practice solutions. Check individual problems or select a page, then choose **Select all matching problems** to include every page.

A scan checks previously synced paths against the linked GitHub branch. Synced solutions have no checkbox. If you removed a solution file, choose **Scan again** to make it selectable. Use **Filters** to narrow the list or click a column heading to sort.

**Single** and **Sequential** create one commit per problem. **Bulk** automatically splits the entire selection into commits of up to 10 problems. Review the destination and confirm **Start import**. You can pause and resume, or check **Recent imports** for results and GitHub links. Cancelling leaves existing commits in place. Imported problems don’t increase your dashboard totals.

## Privacy and permissions

HackerSync runs in Firefox without a HackerSync server or analytics. It uses your signed-in HackerRank session to read submissions and sends your solutions and generated documentation to GitHub.

- **Keep the assessment guard enabled.** By default, HackerSync skips submissions it can’t verify as practice.
- **Start with a private repository.** Anyone can read a public repository’s files and commit history. Only share code and problem statements you have permission to publish.

See the [privacy notice](PRIVACY.md) for Firefox permissions, local storage and account controls.

## FAQ

**Can I change what goes into the README?**

Yes. Open **Settings → Output & templates** to control README generation and whether problem statements are included.

**Will unlinking a repository delete my solutions?**

No. Files and commits already on GitHub stay there.

### Troubleshooting

**Why didn’t my solution sync?**

Check that you’re signed in to HackerRank in the same Firefox profile, auto-sync is on and the language isn’t excluded. HackerSync skips identical code. For other issues, see the [support guide](SUPPORT.md).

## Project links

[Contribute](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Report a security issue](SECURITY.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

HackerSync is an independent project, unaffiliated with HackerRank or GitHub. Changes to HackerRank’s website can affect syncing.
