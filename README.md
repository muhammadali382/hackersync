# ![HackerSync](docs/hackersync.svg)

**HackerSync is a Firefox extension that automatically saves accepted HackerRank practice solutions to GitHub.** Each problem gets its own folder. You can also import earlier solutions and choose how to group them into commits.

[Quick start](#quick-start) · [Example](#what-gets-saved) · [Import history](#import-earlier-solutions) · [Privacy](#privacy-and-permissions) · [FAQ](#faq)

**Development preview.** HackerSync is available to try locally. Start with a private test repository while the Firefox listing is in preparation.

![HackerSync shows a successful GitHub commit and the two files saved for Simple Array Sum](docs/images/automatic-sync.png)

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

Keep the terminal open while you use the new Firefox window. **Sign in to HackerRank in that window.** The temporary installation ends when Firefox restarts. You can also [use an existing Firefox profile](BUILD.md#load-the-build-in-an-existing-firefox-profile).

### Connect GitHub and sync your first solution

1. Open HackerSync from the Firefox extensions menu and select **Authenticate with GitHub**.
2. Select **Copy code**, then **Continue on GitHub**. Enter the code on GitHub and review the request. **GitHub’s `repo` permission grants broader access than the repository you choose.**
3. After approval, return to HackerSync if setup hasn’t reopened. Create a private repository or choose one you can write to. Confirm the repository name, visibility and whether automatic sync is enabled.
4. Select **Open HackerRank** and submit a practice solution. Once it’s **Accepted**, check the HackerSync popup for sync status and open your repository to see the files.

<details>
<summary>See the connected repository and automatic sync status</summary>

![Setup complete with a private example repository and automatic sync enabled](docs/images/onboarding.png)

</details>

## What gets saved

With README generation enabled, a Python solution for **Simple Array Sum** creates one folder.

```text
simple-array-sum/
├── README.md
└── Solution.py
```

A new Python solution updates `Solution.py`. You can still find previous versions in Git history. Solving the same problem in C++ adds `Solution.cpp` to the same folder. Both solutions share one README.

## Import earlier solutions

1. Choose **Import previous solutions** after setup or open **Settings → Import history**.
2. Select **Scan history**. Search by title or use **Filters** to narrow the results.
3. Check individual problems or select a page. To include every page, choose **Select all matching problems**.
4. Choose **Single** or **Sequential** for one commit per problem. **Bulk** groups up to 10 problems per commit and continues until it processes your full selection.
5. Select **Import selected**, review the destination and confirm **Start import**.

![HackerSync import screen with two HackerRank problems selected for separate GitHub commits](docs/images/import.png)

You can pause and resume an import. **Recent imports** shows results and links to GitHub. Cancelling leaves completed commits in place.

## Customize HackerSync

Open **Settings → Output & templates** to preview commit messages and choose when to include problem statements. Under **Theme**, choose a popup layout and save it.

<details>
<summary>Preview commit settings and all four themes</summary>

![Commit message previews for first and updated solutions, with problem statements restricted to private repositories](docs/images/output.png)

![Lilac Link, Mint Console, Apricot Timeline and Cobalt Status popup layouts using sample data](docs/images/themes.png)

</details>

## Privacy and permissions

HackerSync runs in Firefox without a HackerSync server or analytics. It uses your current HackerRank session to read submissions and sends your solutions and generated documentation to GitHub.

- **Keep the assessment guard enabled.** By default, HackerSync skips submissions it can’t verify as practice.
- **Start with a private repository.** Anyone can read a public repository’s files and commit history. Only share code and problem statements you have permission to publish.

See the [privacy notice](PRIVACY.md) for Firefox permissions, local storage and account controls.

## FAQ

### Why can’t I select a problem for import?

HackerSync checks previously synced files on the linked GitHub branch. Solutions marked **Synced** have no checkbox. If you deleted a solution file from GitHub, choose **Scan again** to make it selectable.

### Do imported problems count toward my dashboard totals?

New imports are excluded. Older imports may still appear as **Unrated**.

### Will unlinking a repository delete my solutions?

No. Your files and commit history stay on GitHub.

### Why didn’t my solution sync?

Check that HackerRank accepted the solution, you’re signed in to HackerRank in the same Firefox profile, automatic sync is on and the language isn’t excluded. HackerSync skips identical code. For more help, see the [support guide](SUPPORT.md).

## Project links

[Contribute](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Report a security issue](SECURITY.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

HackerSync is an independent project, unaffiliated with HackerRank or GitHub. Changes to HackerRank’s website can affect syncing.
