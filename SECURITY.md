# Security policy

HackerSync is a development preview. Security fixes target the current main branch. No older release line is maintained.

## Report privately

If a bug could expose a token, publish a private solution, bypass the assessment guard or overwrite unrelated files, **do not open a public issue or pull request**.

Use [GitHub private reporting](https://github.com/muhammadali382/hackersync/security/advisories/new) if available. Otherwise, use **Settings → About → Project & contact → Email** or the maintainer's public email link in [the contact component](src/ui/components/identity.ts). Use the subject “HackerSync security report”.

Include the affected version or commit, Firefox version, impact, and minimal steps with synthetic data. Leave out session cookies, device codes, access tokens, HAR files, private repository URLs, personal identifiers, assessment content and solution code. Coordinate disclosure with the maintainer while a fix is evaluated.

## If a credential or solution was exposed

Pause sync. Revoke the HackerSync grant in GitHub's **Settings → Applications → Authorized OAuth Apps**. Review repository visibility, commits and access. Contact the repository owner privately about any exposed content. Clearing extension data leaves remote history intact.

See [privacy and data controls](PRIVACY.md) and [ordinary support](SUPPORT.md).
