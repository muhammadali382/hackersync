/**
 * src/ui/options/index.ts
 *
 * Extension Options page (P5-T5):
 * Account, Repository, Output templates with live preview, Behavior, Diagnostics, Reset Data Dialog, About.
 * Preserves __HACKERSYNC_DEV__ smoke harness.
 */

import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import { defaultSettings, isValidNameDir, type Settings } from '../../shared/domain.ts';
import type {
  AuthStatusResponseData,
  DiagnosticsResponseData,
  SettingsResponseData,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { createBanner, createButton, createCard, createDialog } from '../components/primitives.ts';
import { copyToClipboard, sendBgRequest } from '../hooks/client.ts';
import { mountBulkImportPanel } from '../import/index.ts';
import { mountDevHarness } from './dev-harness.ts';

export async function initOptions(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort
): Promise<void> {
  let settings: Settings = defaultSettings();
  let authStatus: AuthStatusResponseData = { authenticated: false, verified: false };
  let notice: { tone: 'success' | 'error' | 'info'; text: string } | null = null;
  let showResetDialog = false;

  async function loadAll(): Promise<void> {
    const [sRes, aRes] = await Promise.all([
      sendBgRequest<SettingsResponseData>('GET_SETTINGS', {}, messaging),
      sendBgRequest<AuthStatusResponseData>('GET_AUTH_STATUS', {}, messaging),
    ]);
    if (sRes.ok) settings = sRes.data;
    if (aRes.ok) authStatus = aRes.data;
  }

  function formatTemplatePreview(template: string): string {
    return template.replace('{title}', 'Two Sum').replace('{language}', 'Python 3');
  }

  function render(): void {
    clearChildren(root);

    const nameDirInput = el('input', {
      id: 'options-namedir',
      className: 'hs-input',
      type: 'text',
      value: settings.nameDir,
      placeholder: 'Optional subfolder (empty for root)',
    });

    const templateInput = el('input', {
      id: 'options-commit-template',
      className: 'hs-input',
      type: 'text',
      value: settings.commitTemplate,
      onInput: (ev) => {
        const preview = document.getElementById('options-template-preview');
        if (preview) {
          preview.textContent = `Preview: ${formatTemplatePreview((ev.target as HTMLInputElement).value)}`;
        }
      },
    });

    const includeReadmeCheck = el('input', {
      id: 'options-include-readme',
      type: 'checkbox',
      checked: settings.includeReadme,
    });

    const statementSelect = el('select', {
      id: 'options-include-statement',
      className: 'hs-select',
    });
    for (const optVal of ['auto', 'always', 'never'] as const) {
      const opt = el('option', {
        value: optVal,
        text:
          optVal === 'auto'
            ? 'Auto (private repos only)'
            : optVal === 'always'
              ? 'Always include statement'
              : 'Never include statement',
      });
      if (settings.includeStatement === optVal) {
        opt.setAttribute('selected', 'selected');
      }
      statementSelect.appendChild(opt);
    }

    const guardCheck = el('input', {
      id: 'options-assessment-guard',
      type: 'checkbox',
      checked: settings.assessmentGuard,
    });

    const pausedCheck = el('input', {
      id: 'options-paused',
      type: 'checkbox',
      checked: settings.paused,
    });

    const skipLangsInput = el('input', {
      id: 'options-skip-languages',
      className: 'hs-input',
      type: 'text',
      value: settings.skipLanguages.join(', '),
      placeholder: 'e.g. bash, sql',
    });

    const page = el(
      'main',
      { id: 'options-container', className: 'hs-page-container hs-stack' },
      el('h1', { text: 'HackerSync Options' }),
      notice
        ? createBanner({
            id: 'options-notice',
            tone: notice.tone,
            title: notice.tone === 'error' ? 'Error' : 'Notice',
            message: notice.text,
          })
        : null,
      createCard(
        'Account & Repository',
        el('p', {
          id: 'options-account-summary',
          text: authStatus.authenticated
            ? `GitHub: @${authStatus.username ?? 'connected'} (${authStatus.verified ? 'verified' : 'unverified'})`
            : 'GitHub: Not connected',
        }),
        el('p', {
          id: 'options-repo-summary',
          text: settings.repo
            ? `Target repository: ${settings.repo.owner}/${settings.repo.name} (${settings.repo.branch}, ${settings.repo.private ? 'private' : 'public'})`
            : 'Target repository: None selected',
        }),
        el(
          'div',
          { className: 'hs-row' },
          createButton({
            id: 'options-verify-auth',
            label: 'Verify Identity',
            disabled: !authStatus.authenticated,
            onClick: async () => {
              const res = await sendBgRequest('GITHUB_VERIFY', {}, messaging);
              notice = res.ok
                ? { tone: 'success', text: 'GitHub identity verified.' }
                : { tone: 'error', text: res.message };
              await loadAll();
              render();
            },
          }),
          createButton({
            id: 'options-logout',
            label: 'Disconnect GitHub',
            disabled: !authStatus.authenticated,
            onClick: async () => {
              await sendBgRequest('GITHUB_LOGOUT', {}, messaging);
              notice = {
                tone: 'info',
                text: 'Disconnected locally. To revoke OAuth access, visit github.com/settings/applications.',
              };
              await loadAll();
              render();
            },
          })
        )
      ),
      createCard(
        'Output & Templates',
        el('label', {
          className: 'hs-label',
          htmlFor: 'options-namedir',
          text: 'Folder prefix (nameDir)',
        }),
        nameDirInput,
        el('label', {
          className: 'hs-label',
          htmlFor: 'options-commit-template',
          text: 'Commit message template',
        }),
        templateInput,
        el('p', {
          id: 'options-template-preview',
          className: 'hs-mono hs-muted',
          text: `Preview: ${formatTemplatePreview(settings.commitTemplate)}`,
        }),
        el(
          'label',
          { className: 'hs-row', htmlFor: 'options-include-readme' },
          includeReadmeCheck,
          el('span', { text: 'Generate README.md alongside Solution.<ext>' })
        ),
        el('label', {
          className: 'hs-label',
          htmlFor: 'options-include-statement',
          text: 'Problem statement policy',
        }),
        statementSelect
      ),
      createCard(
        'Behavior & Guardrails',
        el(
          'label',
          { className: 'hs-row', htmlFor: 'options-assessment-guard' },
          guardCheck,
          el('span', {
            text: 'Assessment guard (skip company tests, interviews, and private contests — recommended)',
          })
        ),
        el(
          'label',
          { className: 'hs-row', htmlFor: 'options-paused' },
          pausedCheck,
          el('span', { text: 'Pause automatic syncing' })
        ),
        el('label', {
          className: 'hs-label',
          htmlFor: 'options-skip-languages',
          text: 'Skip languages (comma-separated IDs)',
        }),
        skipLangsInput,
        createButton({
          id: 'options-save',
          label: 'Save Settings',
          variant: 'primary',
          onClick: async () => {
            const nextNameDir = (nameDirInput as HTMLInputElement).value.trim();
            if (!isValidNameDir(nextNameDir)) {
              notice = {
                tone: 'error',
                text: 'Invalid nameDir: use lowercase alphanumeric segments separated by / (max depth 2).',
              };
              render();
              return;
            }
            const nextTemplate =
              (templateInput as HTMLInputElement).value.trim() || 'Add: {title} [{language}]';
            const nextSkip = (skipLangsInput as HTMLInputElement).value
              .split(',')
              .map((s) => s.trim())
              .filter((s) => s.length > 0);
            const res = await sendBgRequest<SettingsResponseData>(
              'UPDATE_SETTINGS',
              {
                nameDir: nextNameDir,
                commitTemplate: nextTemplate,
                includeReadme: (includeReadmeCheck as HTMLInputElement).checked,
                includeStatement: (statementSelect as HTMLSelectElement).value,
                assessmentGuard: (guardCheck as HTMLInputElement).checked,
                paused: (pausedCheck as HTMLInputElement).checked,
                skipLanguages: nextSkip,
              },
              messaging
            );
            if (!res.ok) {
              notice = { tone: 'error', text: res.message };
            } else {
              settings = res.data;
              notice = { tone: 'success', text: 'Settings saved.' };
            }
            render();
          },
        })
      ),
      createCard(
        'Diagnostics & Data',
        el(
          'div',
          { className: 'hs-row' },
          createButton({
            id: 'options-copy-diagnostics',
            label: 'Copy Diagnostics',
            onClick: async () => {
              const diag = await sendBgRequest<DiagnosticsResponseData>(
                'GET_DIAGNOSTICS',
                {},
                messaging
              );
              if (!diag.ok) {
                notice = { tone: 'error', text: diag.message };
              } else {
                const copied = await copyToClipboard(JSON.stringify(diag.data.entries, null, 2));
                notice = {
                  tone: 'info',
                  text: copied
                    ? `Copied ${diag.data.entries.length} redacted diagnostic entries.`
                    : `Fetched ${diag.data.entries.length} diagnostic entries.`,
                };
              }
              render();
            },
          }),
          createButton({
            id: 'options-reset-data',
            label: 'Reset Local Data',
            variant: 'danger',
            onClick: () => {
              showResetDialog = true;
              render();
            },
          })
        )
      ),
      createCard(
        'About HackerSync',
        el('p', {
          className: 'hs-muted',
          text: 'HackerSync is unofficial and not affiliated with HackerRank or GitHub. It uses non-public HackerRank endpoints strictly with your active browser session.',
        })
      ),
      showResetDialog
        ? createDialog({
            id: 'options-reset-dialog',
            title: 'Reset all local data?',
            message:
              'This clears your GitHub token, settings, sync queue, and history from browser storage. Your GitHub repository commits remain untouched.',
            confirmLabel: 'Reset Data',
            destructive: true,
            onConfirm: () => {
              void (async () => {
                await sendBgRequest('GITHUB_LOGOUT', {}, messaging);
                await storage.clear();
                showResetDialog = false;
                settings = defaultSettings();
                authStatus = { authenticated: false, verified: false };
                notice = { tone: 'info', text: 'All local HackerSync data cleared.' };
                render();
              })();
            },
            onCancel: () => {
              showResetDialog = false;
              render();
            },
          })
        : null
    );

    const bulkImportHost = el('div', { id: 'options-bulk-import' });
    page.appendChild(bulkImportHost);
    root.appendChild(page);
    void mountBulkImportPanel(bulkImportHost, messaging);

    if (typeof __HACKERSYNC_DEV__ !== 'undefined' && __HACKERSYNC_DEV__) {
      mountDevHarness(root);
    }
  }

  await loadAll();
  render();
}

if (typeof document !== 'undefined') {
  const start = (): void => {
    const app = document.getElementById('app') ?? document.body;
    void initOptions(app);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
}
