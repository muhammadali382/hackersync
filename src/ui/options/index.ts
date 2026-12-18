import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import { effectiveCommitTemplate, formatCommitMessage } from '../../shared/commit-message.ts';
import {
  defaultSettings,
  isValidNameDir,
  parseSettings,
  type Settings,
  type Theme,
} from '../../shared/domain.ts';
import type {
  AuthStatusResponseData,
  DiagnosticsResponseData,
  SettingsResponseData,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { hackerSyncWordmark, repositoryUrl } from '../components/identity.ts';
import { createButton, createDialog } from '../components/primitives.ts';
import { copyToClipboard, sendBgRequest, subscribeStorageKeys } from '../hooks/client.ts';
import { applyTheme, schemes, watchTheme } from '../hooks/theme.ts';
import { mountBulkImportPanel } from '../import/index.ts';
import { mountDevHarness } from './dev-harness.ts';

const sections = [
  { id: 'account', label: 'Account & repository' },
  { id: 'sync', label: 'Sync settings' },
  { id: 'import', label: 'Import' },
  { id: 'theme', label: 'Appearance' },
  { id: 'advanced', label: 'Advanced' },
  { id: 'about', label: 'About' },
] as const;

type Section = (typeof sections)[number]['id'];
type Notice = { error: boolean; text: string };

export async function initOptions(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort
): Promise<void> {
  const hash = typeof window === 'undefined' ? '' : window.location.hash.slice(1);
  let section: Section =
    hash === 'options-bulk-import'
      ? 'import'
      : (sections.find(({ id }) => id === hash)?.id ?? 'account');
  let settings: Settings = defaultSettings();
  let auth: AuthStatusResponseData = { authenticated: false, verified: false };
  let notice: Notice | undefined;
  let busy = false;
  let resetConfirmation = false;
  let disposeImport: (() => void) | undefined;
  let draft: Settings | undefined;

  async function refresh(): Promise<void> {
    const [preferences, identity] = await Promise.all([
      sendBgRequest<SettingsResponseData>('GET_SETTINGS', {}, messaging),
      sendBgRequest<AuthStatusResponseData>('GET_AUTH_STATUS', {}, messaging),
    ]);
    if (preferences.ok) settings = preferences.data;
    if (identity.ok) auth = identity.data;
    if (!preferences.ok) notice = { error: true, text: preferences.message };
    else if (!identity.ok) notice = { error: true, text: identity.message };
  }

  async function accountAction(type: 'GITHUB_VERIFY' | 'GITHUB_LOGOUT'): Promise<void> {
    if (busy) return;
    busy = true;
    render();
    const response = await sendBgRequest(type, {}, messaging);
    busy = false;
    notice = response.ok
      ? {
          error: false,
          text: type === 'GITHUB_VERIFY' ? 'GitHub account verified.' : 'GitHub disconnected.',
        }
      : { error: true, text: response.message };
    await refresh();
    render();
  }

  function accountPanel(): HTMLElement {
    const repo = settings.repo;
    return el(
      'div',
      { className: 'hs-settings-grid' },
      el(
        'div',
        { className: 'hs-settings-block hs-stack' },
        el('h2', { text: 'GitHub account' }),
        el('p', {
          id: 'options-account-summary',
          className: 'hs-setting-value',
          text: auth.authenticated ? `@${auth.username ?? 'connected'}` : 'Not connected',
        }),
        auth.authenticated
          ? el(
              'div',
              { className: 'hs-row' },
              !auth.verified
                ? createButton({
                    id: 'options-verify-auth',
                    label: 'Verify account',
                    disabled: busy,
                    onClick: () => void accountAction('GITHUB_VERIFY'),
                  })
                : el('span', { className: 'hs-state-pill', text: 'Verified' }),
              createButton({
                id: 'options-logout',
                label: 'Disconnect',
                variant: 'ghost',
                disabled: busy,
                onClick: () => void accountAction('GITHUB_LOGOUT'),
              })
            )
          : el('a', {
              className: 'hs-btn hs-btn--primary',
              href: 'onboarding.html?authenticate=1',
              text: 'Connect GitHub',
            })
      ),
      el(
        'div',
        { className: 'hs-settings-block hs-stack' },
        el('h2', { text: 'Sync repository' }),
        repo
          ? el(
              'div',
              { className: 'hs-stack' },
              el('a', {
                id: 'options-repo-summary',
                className: 'hs-destination__name',
                href: repositoryUrl(repo.owner, repo.name),
                target: '_blank',
                rel: 'noopener noreferrer',
                text: `${repo.owner}/${repo.name}`,
              }),
              el('p', {
                className: 'hs-muted',
                text: `${repo.branch} · ${repo.private ? 'Private' : 'Public'}`,
              })
            )
          : el('p', {
              id: 'options-repo-summary',
              className: 'hs-muted',
              text: 'No repository linked',
            }),
        auth.authenticated
          ? el('a', {
              className: 'hs-btn',
              href: 'onboarding.html?repository=1',
              text: repo ? 'Change repository' : 'Choose repository',
            })
          : null
      )
    );
  }

  function syncPanel(): HTMLElement {
    const preferences = draft ?? settings;
    function saveDraft(): void {
      draft = {
        ...preferences,
        nameDir: folder.value,
        commitTemplate: template.value,
        includeReadme: readme.checked,
        includeStatement: statement.value as Settings['includeStatement'],
        assessmentGuard: assessments.checked,
        paused: !automatic.checked,
        skipLanguages: languages.value
          .split(',')
          .map((language) => language.trim().toLowerCase())
          .filter(Boolean),
      };
    }

    const folder = el('input', {
      id: 'options-namedir',
      disabled: busy,
      className: 'hs-input',
      type: 'text',
      value: preferences.nameDir,
      placeholder: 'Repository root',
      onInput: saveDraft,
    });
    const example = (isUpdate: boolean, value = preferences.commitTemplate): string =>
      formatCommitMessage({
        isUpdate,
        title: 'Two Sum',
        languageLabel: 'Python 3',
        slug: 'two-sum',
        template: value,
      });
    const added = el('code', { id: 'options-template-preview', text: example(false) });
    const updated = el('code', { id: 'options-template-update-preview', text: example(true) });
    const template = el('input', {
      id: 'options-commit-template',
      className: 'hs-input',
      type: 'text',
      value: effectiveCommitTemplate(preferences.commitTemplate),
      attrs: { maxlength: '200' },
      onInput: () => {
        saveDraft();
        added.textContent = example(false, template.value);
        updated.textContent = example(true, template.value);
      },
    });
    const readme = el('input', {
      id: 'options-include-readme',
      type: 'checkbox',
      checked: preferences.includeReadme,
      onChange: () => {
        saveDraft();
        statement.disabled = !readme.checked;
      },
    });
    const statement = el(
      'select',
      {
        id: 'options-include-statement',
        className: 'hs-select',
        disabled: !preferences.includeReadme,
        onChange: saveDraft,
      },
      el('option', { value: 'auto', text: 'Private repositories only' }),
      el('option', { value: 'always', text: 'All repositories' }),
      el('option', { value: 'never', text: 'Never' })
    );
    statement.value = preferences.includeStatement;
    const assessments = el('input', {
      id: 'options-assessment-guard',
      type: 'checkbox',
      checked: preferences.assessmentGuard,
      onChange: saveDraft,
    });
    const automatic = el('input', {
      id: 'options-auto-sync',
      type: 'checkbox',
      checked: !preferences.paused,
      onChange: saveDraft,
    });
    const languages = el('input', {
      id: 'options-skip-languages',
      className: 'hs-input',
      type: 'text',
      value: preferences.skipLanguages.join(', '),
      placeholder: 'bash, sql',
      onInput: saveDraft,
    });

    async function save(): Promise<void> {
      if (busy) return;
      saveDraft();
      if (!draft) return;
      const prefix = draft.nameDir.trim();
      if (!isValidNameDir(prefix)) {
        notice = {
          error: true,
          text: 'Use up to two lowercase folder segments, such as practice/arrays.',
        };
        render();
        return;
      }
      const commitTemplate = effectiveCommitTemplate(draft.commitTemplate);
      const skipLanguages = [...new Set(draft.skipLanguages)];
      const { includeReadme, includeStatement, assessmentGuard, paused } = draft;
      busy = true;
      render();
      const result = await sendBgRequest<SettingsResponseData>(
        'UPDATE_SETTINGS',
        {
          nameDir: prefix,
          commitTemplate,
          skipLanguages,
          includeReadme,
          includeStatement,
          assessmentGuard,
          paused,
        },
        messaging
      );
      busy = false;
      if (result.ok) {
        settings = result.data;
        draft = undefined;
      }
      notice = result.ok
        ? { error: false, text: 'Sync settings saved.' }
        : { error: true, text: result.message };
      render();
    }

    return el(
      'fieldset',
      {
        className: 'hs-settings-fields hs-stack',
        disabled: busy,
        attrs: { 'aria-label': 'Sync preferences' },
      },
      el(
        'section',
        { className: 'hs-settings-block hs-stack' },
        el('h2', { text: 'Automatic syncing' }),
        el(
          'label',
          { className: 'hs-setting-toggle' },
          'Sync accepted practice submissions',
          automatic
        ),
        el(
          'label',
          { className: 'hs-setting-toggle' },
          'Skip assessments and private contests',
          assessments
        ),
        el('label', { htmlFor: 'options-skip-languages' }, 'Skip languages'),
        languages
      ),
      el(
        'section',
        { className: 'hs-settings-block hs-stack' },
        el('h2', { text: 'Files and commits' }),
        el('label', { htmlFor: 'options-commit-template' }, 'Commit message'),
        template,
        el(
          'p',
          { className: 'hs-muted' },
          'Available fields: {action}, {title}, {language}, {slug}. Used when a new submission changes files.'
        ),
        el(
          'dl',
          { className: 'hs-commit-preview' },
          el('dt', { text: 'First accepted solution' }),
          el('dd', {}, added),
          el('dt', { text: 'Updated solution' }),
          el('dd', {}, updated)
        ),
        el('label', { className: 'hs-setting-toggle' }, 'Generate a README', readme),
        el('label', { htmlFor: 'options-include-statement' }, 'Include the problem statement'),
        statement,
        el('label', { htmlFor: 'options-namedir' }, 'Import folder prefix'),
        folder,
        el(
          'p',
          { className: 'hs-muted' },
          'Applies to bulk import. New automatic syncs start at the repository root.'
        )
      ),
      createButton({
        id: 'options-save',
        label: 'Save sync settings',
        variant: 'primary',
        loading: busy,
        onClick: () => void save(),
      })
    );
  }

  async function changeTheme(theme: Theme): Promise<void> {
    if (busy || theme === settings.theme) return;
    busy = true;
    applyTheme(theme);
    const result = await sendBgRequest<SettingsResponseData>(
      'UPDATE_SETTINGS',
      { theme },
      messaging
    );
    busy = false;
    if (result.ok) settings = result.data;
    applyTheme(settings.theme);
    notice = result.ok ? undefined : { error: true, text: result.message };
    render();
    document.getElementById(`theme-${settings.theme}`)?.focus?.();
  }

  function themePanel(): HTMLElement {
    return el(
      'div',
      { className: 'hs-theme-grid', role: 'group', attrs: { 'aria-label': 'Light themes' } },
      ...schemes.map(({ key, label, swatches }) =>
        el(
          'button',
          {
            id: `theme-${key}`,
            type: 'button',
            className: 'hs-theme-card',
            disabled: busy,
            attrs: { 'aria-pressed': String(settings.theme === key) },
            onClick: () => void changeTheme(key),
          },
          el(
            'span',
            {
              className: `hs-theme-swatches hs-theme-swatches--${key}`,
              attrs: { 'aria-hidden': 'true' },
            },
            ...swatches.map(() => el('span'))
          ),
          el('span', { className: 'hs-theme-label', text: label }),
          settings.theme === key ? el('span', { className: 'hs-state-pill', text: 'Active' }) : null
        )
      )
    );
  }

  function advancedPanel(): HTMLElement {
    return el(
      'div',
      { className: 'hs-settings-grid' },
      el(
        'div',
        { className: 'hs-settings-block hs-stack' },
        el('h2', { text: 'Diagnostics' }),
        el('p', {
          className: 'hs-muted',
          text: 'Copy a redacted log when reporting a sync issue.',
        }),
        createButton({
          label: 'Copy diagnostics',
          onClick: async () => {
            const result = await sendBgRequest<DiagnosticsResponseData>(
              'GET_DIAGNOSTICS',
              {},
              messaging
            );
            const copied =
              result.ok && (await copyToClipboard(JSON.stringify(result.data.entries, null, 2)));
            notice = copied
              ? { error: false, text: 'Diagnostics copied.' }
              : {
                  error: true,
                  text: result.ok ? 'Could not access the clipboard.' : result.message,
                };
            render();
          },
        })
      ),
      el(
        'div',
        { className: 'hs-settings-block hs-stack' },
        el('h2', { text: 'Local data' }),
        el('p', {
          className: 'hs-muted',
          text: 'Clear your settings, authorization, and sync history on this browser.',
        }),
        createButton({
          id: 'options-reset-data',
          label: 'Reset local data',
          variant: 'danger',
          onClick: () => {
            resetConfirmation = true;
            render();
          },
        })
      )
    );
  }

  async function resetData(): Promise<void> {
    if (busy) return;
    busy = true;
    const cancellation = await sendBgRequest('IMPORT_CANCEL', {}, messaging);
    const disconnect = cancellation.ok
      ? await sendBgRequest('GITHUB_LOGOUT', {}, messaging)
      : cancellation;
    busy = false;
    if (!disconnect.ok) {
      resetConfirmation = false;
      notice = { error: true, text: disconnect.message };
      render();
      return;
    }
    await storage.clear();
    settings = defaultSettings();
    auth = { authenticated: false, verified: false };
    draft = undefined;
    resetConfirmation = false;
    applyTheme(settings.theme);
    notice = { error: false, text: 'Local data cleared.' };
    render();
  }

  const about = () =>
    el(
      'div',
      { className: 'hs-settings-block hs-stack' },
      el('p', { text: 'Created by Muhammad Ali.' }),
      el('p', {
        className: 'hs-muted',
        text: 'HackerSync uses your active browser session to read accepted practice submissions from HackerRank. It is an independent project.',
      }),
      el(
        'div',
        { className: 'hs-row' },
        el('a', {
          className: 'hs-btn',
          href: 'https://github.com/muhammadali382/hackersync',
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'Source repository',
        }),
        el('a', {
          className: 'hs-btn',
          href: 'https://www.linkedin.com/in/muhammadali38/',
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'LinkedIn',
        }),
        el('a', { className: 'hs-btn', href: 'mailto:muhammadali.aiml92@gmail.com', text: 'Email' })
      )
    );

  function render(focus = false): void {
    disposeImport?.();
    disposeImport = undefined;
    clearChildren(root);
    const title = sections.find(({ id }) => id === section)?.label;
    const heading = el('h1', { id: 'settings-heading', tabIndex: -1, text: title });
    const content =
      section === 'account'
        ? accountPanel()
        : section === 'sync'
          ? syncPanel()
          : section === 'theme'
            ? themePanel()
            : section === 'advanced'
              ? advancedPanel()
              : section === 'about'
                ? about()
                : el('div', { id: 'options-bulk-import' });
    root.appendChild(
      el(
        'main',
        { id: 'options-container', className: 'hs-settings-shell' },
        el(
          'aside',
          { className: 'hs-settings-sidebar' },
          hackerSyncWordmark(),
          el(
            'nav',
            { className: 'hs-settings-nav', attrs: { 'aria-label': 'Settings' } },
            ...sections.map(({ id, label }) =>
              el('button', {
                id: `options-nav-${id}`,
                type: 'button',
                className: 'hs-settings-nav-button',
                text: label,
                attrs: { 'aria-current': id === section ? 'page' : 'false' },
                onClick: () => {
                  section = id;
                  notice = undefined;
                  if (typeof window !== 'undefined')
                    window.history.replaceState(null, '', `#${id}`);
                  render(true);
                },
              })
            )
          )
        ),
        el(
          'section',
          {
            className: 'hs-settings-content hs-stack',
            attrs: { 'aria-labelledby': 'settings-heading' },
          },
          heading,
          notice
            ? el('p', {
                id: 'options-notice',
                className: notice.error ? 'hs-flow-error' : 'hs-settings-notice',
                role: notice.error ? 'alert' : 'status',
                text: notice.text,
              })
            : null,
          content
        ),
        resetConfirmation
          ? createDialog({
              id: 'options-reset-dialog',
              title: 'Reset local data?',
              message: 'Your GitHub files and commits will stay in the repository.',
              confirmLabel: 'Reset data',
              destructive: true,
              onConfirm: () => void resetData(),
              onCancel: () => {
                resetConfirmation = false;
                render();
              },
            })
          : null
      )
    );
    if (section === 'import')
      disposeImport = mountBulkImportPanel(content, messaging, storage, settings.repo);
    if (section === 'advanced' && typeof __HACKERSYNC_DEV__ !== 'undefined' && __HACKERSYNC_DEV__)
      mountDevHarness(content);
    if (focus) heading.focus?.();
  }

  await refresh();
  watchTheme(storage, settings.theme);
  if (typeof window !== 'undefined') {
    const unsubscribe = subscribeStorageKeys(
      ['settings'],
      (changes) => {
        const next = parseSettings(changes['settings']?.newValue);
        if (!next.ok) return;
        const previousRepo = settings.repo;
        settings = next.value;
        const repo = settings.repo;
        const changed =
          previousRepo?.owner !== repo?.owner ||
          previousRepo?.name !== repo?.name ||
          previousRepo?.branch !== repo?.branch ||
          previousRepo?.private !== repo?.private;
        if (!busy && (changed || section === 'theme')) render();
      },
      storage
    );
    window.addEventListener(
      'pagehide',
      () => {
        unsubscribe();
        disposeImport?.();
      },
      { once: true }
    );
  }
  render();
}

if (typeof document !== 'undefined') {
  const start = () => void initOptions(document.getElementById('app') ?? document.body);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
