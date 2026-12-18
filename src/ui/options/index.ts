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
  UpdateSettingsPayload,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { hackerSyncWordmark, projectLinks, repositoryUrl } from '../components/identity.ts';
import { createButton, createDialog } from '../components/primitives.ts';
import { copyToClipboard, sendBgRequest, subscribeStorageKeys } from '../hooks/client.ts';
import { applyTheme, schemes, watchTheme } from '../hooks/theme.ts';
import { mountBulkImportPanel } from '../import/index.ts';
import { mountDevHarness } from './dev-harness.ts';

const sections = [
  { id: 'account', label: 'Account & repository' },
  { id: 'output', label: 'Output & templates' },
  { id: 'theme', label: 'Theme' },
  { id: 'behavior', label: 'Sync behavior' },
  { id: 'import', label: 'Import history' },
  { id: 'advanced', label: 'Diagnostics & data' },
  { id: 'about', label: 'About' },
] as const;

type Section = (typeof sections)[number]['id'];
type Notice = { error: boolean; text: string };
type OutputDraft = Pick<
  Settings,
  'nameDir' | 'commitTemplate' | 'includeReadme' | 'includeStatement'
>;
type BehaviorDraft = Pick<Settings, 'assessmentGuard' | 'paused'> & { languages: string };
type PreferenceSection = 'output' | 'behavior' | 'theme';

const savedMessages: Record<PreferenceSection, string> = {
  output: 'Output settings saved.',
  behavior: 'Sync behavior saved.',
  theme: 'Theme saved across HackerSync.',
};

export async function initOptions(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort
): Promise<void> {
  const hash = typeof window === 'undefined' ? '' : window.location.hash.slice(1);
  let section: Section =
    hash === 'options-bulk-import'
      ? 'import'
      : hash === 'sync'
        ? 'output'
        : (sections.find(({ id }) => id === hash)?.id ?? 'account');
  let settings: Settings = defaultSettings();
  let auth: AuthStatusResponseData = { authenticated: false, verified: false };
  let notice: Notice | undefined;
  let busy = false;
  let confirmation: 'reset' | 'unlink' | undefined;
  let disposeImport: (() => void) | undefined;
  let outputDraft: OutputDraft | undefined;
  let behaviorDraft: BehaviorDraft | undefined;
  let themeDraft: Theme | undefined;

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

  async function accountAction(
    type: 'GITHUB_VERIFY' | 'GITHUB_LOGOUT' | 'UNLINK_REPO'
  ): Promise<void> {
    if (busy) return;
    confirmation = undefined;
    busy = true;
    render();
    const response = await sendBgRequest(type, {}, messaging);
    busy = false;
    notice = response.ok
      ? {
          error: false,
          text:
            type === 'GITHUB_VERIFY'
              ? 'GitHub account verified.'
              : type === 'UNLINK_REPO'
                ? 'Repository unlinked.'
                : 'GitHub disconnected.',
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
        auth.verified
          ? el(
              'div',
              { className: 'hs-row' },
              el('a', {
                className: 'hs-btn',
                href: 'onboarding.html?repository=1',
                text: repo ? 'Change repository' : 'Choose repository',
              }),
              repo
                ? createButton({
                    id: 'options-unlink',
                    label: 'Unlink',
                    variant: 'ghost',
                    disabled: busy,
                    onClick: () => {
                      confirmation = 'unlink';
                      render();
                    },
                  })
                : null
            )
          : null
      )
    );
  }

  async function savePreferences(
    panel: PreferenceSection,
    payload: UpdateSettingsPayload
  ): Promise<void> {
    if (busy) return;
    busy = true;
    render();
    const result = await sendBgRequest<SettingsResponseData>('UPDATE_SETTINGS', payload, messaging);
    busy = false;
    if (result.ok) {
      settings = result.data;
      if (panel === 'output') outputDraft = undefined;
      if (panel === 'behavior') behaviorDraft = undefined;
      if (panel === 'theme') themeDraft = undefined;
    }
    notice = result.ok
      ? { error: false, text: savedMessages[panel] }
      : { error: true, text: result.message };
    render(panel === 'theme' ? 'theme-' + (themeDraft ?? settings.theme) : 'options-save-' + panel);
  }

  function outputPanel(): HTMLElement {
    const preferences = outputDraft ?? settings;
    function readFields(): OutputDraft {
      return {
        nameDir: folder.value,
        commitTemplate: template.value,
        includeReadme: readme.checked,
        includeStatement: statement.value as Settings['includeStatement'],
      };
    }

    const remember = () => {
      outputDraft = readFields();
    };
    const folder = el('input', {
      id: 'options-namedir',
      className: 'hs-input',
      type: 'text',
      value: preferences.nameDir,
      placeholder: 'Repository root',
      onInput: remember,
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
        remember();
        added.textContent = example(false, template.value);
        updated.textContent = example(true, template.value);
      },
    });
    const readme = el('input', {
      id: 'options-include-readme',
      type: 'checkbox',
      checked: preferences.includeReadme,
      onChange: () => {
        remember();
        statement.disabled = !readme.checked;
      },
    });
    const statement = el(
      'select',
      {
        id: 'options-include-statement',
        className: 'hs-select',
        disabled: !preferences.includeReadme,
        onChange: remember,
      },
      el('option', { value: 'auto', text: 'Private repositories only' }),
      el('option', { value: 'always', text: 'All repositories' }),
      el('option', { value: 'never', text: 'Never' })
    );
    statement.value = preferences.includeStatement;

    return el(
      'form',
      {
        className: 'hs-stack',
        onSubmit: (event) => {
          event.preventDefault();
          outputDraft = readFields();
          const nameDir = outputDraft.nameDir.trim();
          if (!isValidNameDir(nameDir)) {
            notice = {
              error: true,
              text: 'Use up to two lowercase folder segments, such as practice/arrays.',
            };
            render('options-namedir');
            return;
          }
          void savePreferences('output', {
            ...outputDraft,
            nameDir,
            commitTemplate: effectiveCommitTemplate(outputDraft.commitTemplate),
          });
        },
      },
      el(
        'fieldset',
        { className: 'hs-settings-block hs-stack', disabled: busy },
        el('label', { htmlFor: 'options-commit-template' }, 'Commit message'),
        template,
        el('p', {
          className: 'hs-muted',
          text: 'Available fields: {action}, {title}, {language}, {slug}.',
        }),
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
        el('p', {
          className: 'hs-muted',
          text: 'Applies to bulk import. New automatic syncs start at the repository root.',
        })
      ),
      createButton({
        id: 'options-save-output',
        label: 'Save output settings',
        type: 'submit',
        variant: 'primary',
        loading: busy,
      })
    );
  }

  function behaviorPanel(): HTMLElement {
    const preferences = behaviorDraft ?? {
      ...settings,
      languages: settings.skipLanguages.join(', '),
    };
    function remember(): void {
      behaviorDraft = {
        assessmentGuard: assessments.checked,
        paused: !automatic.checked,
        languages: languages.value,
      };
    }
    const assessments = el('input', {
      id: 'options-assessment-guard',
      type: 'checkbox',
      checked: preferences.assessmentGuard,
      onChange: remember,
    });
    const automatic = el('input', {
      id: 'options-auto-sync',
      type: 'checkbox',
      checked: !preferences.paused,
      onChange: remember,
    });
    const languages = el('input', {
      id: 'options-skip-languages',
      className: 'hs-input',
      type: 'text',
      value: preferences.languages,
      placeholder: 'bash, sql',
      onInput: remember,
    });
    return el(
      'form',
      {
        className: 'hs-stack',
        onSubmit: (event) => {
          event.preventDefault();
          remember();
          const skipLanguages = [
            ...new Set(
              languages.value
                .split(',')
                .map((language) => language.trim().toLowerCase())
                .filter(Boolean)
            ),
          ];
          void savePreferences('behavior', {
            assessmentGuard: assessments.checked,
            paused: !automatic.checked,
            skipLanguages,
          });
        },
      },
      el(
        'fieldset',
        { className: 'hs-settings-block hs-stack', disabled: busy },
        el(
          'label',
          { className: 'hs-setting-toggle' },
          'Auto-sync accepted practice submissions',
          automatic
        ),
        el(
          'label',
          { className: 'hs-setting-toggle' },
          'Skip assessments and private contests',
          assessments
        ),
        el('label', { htmlFor: 'options-skip-languages' }, 'Skip languages'),
        languages,
        el('p', { className: 'hs-muted', text: 'Separate HackerRank language IDs with commas.' })
      ),
      createButton({
        id: 'options-save-behavior',
        label: 'Save sync behavior',
        type: 'submit',
        variant: 'primary',
        loading: busy,
      })
    );
  }

  function themePanel(): HTMLElement {
    const selected = themeDraft ?? settings.theme;
    return el(
      'div',
      { className: 'hs-stack' },
      el('p', {
        className: 'hs-muted',
        text: 'Preview a light theme, then save it for the popup, dashboard, and settings.',
      }),
      el(
        'div',
        { className: 'hs-theme-grid', role: 'group', attrs: { 'aria-label': 'Light themes' } },
        ...schemes.map(({ key, label, swatches }) =>
          el(
            'button',
            {
              id: 'theme-' + key,
              type: 'button',
              className: 'hs-theme-card',
              disabled: busy,
              attrs: { 'aria-pressed': String(selected === key) },
              onClick: () => {
                themeDraft = key;
                notice = undefined;
                render('theme-' + key);
              },
            },
            el(
              'span',
              {
                className: 'hs-theme-swatches hs-theme-swatches--' + key,
                attrs: { 'aria-hidden': 'true' },
              },
              ...swatches.map(() => el('span'))
            ),
            el('span', { className: 'hs-theme-label', text: label }),
            settings.theme === key
              ? el('span', { className: 'hs-state-pill', text: 'Active' })
              : null
          )
        )
      ),
      createButton({
        id: 'options-save-theme',
        label: 'Save theme',
        variant: 'primary',
        loading: busy,
        disabled: selected === settings.theme,
        onClick: () => void savePreferences('theme', { theme: selected }),
      })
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
            confirmation = 'reset';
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
      confirmation = undefined;
      notice = { error: true, text: disconnect.message };
      render();
      return;
    }
    await storage.clear();
    settings = defaultSettings();
    auth = { authenticated: false, verified: false };
    outputDraft = undefined;
    behaviorDraft = undefined;
    themeDraft = undefined;
    confirmation = undefined;
    applyTheme(settings.theme);
    notice = { error: false, text: 'Local data cleared.' };
    render();
  }

  const about = () =>
    el(
      'div',
      { className: 'hs-stack' },
      el(
        'section',
        { className: 'hs-settings-block hs-about-profile hs-stack' },
        hackerSyncWordmark(),
        el('p', { className: 'hs-about-byline', text: 'Created by Muhammad Ali' }),
        el('p', {
          className: 'hs-muted',
          text: 'HackerSync sends your accepted HackerRank practice solutions to the GitHub repository you choose.',
        })
      ),
      el(
        'section',
        { className: 'hs-settings-block hs-stack' },
        el('h2', { text: 'Project & contact' }),
        projectLinks(true)
      ),
      el(
        'section',
        { className: 'hs-settings-block hs-stack' },
        el('h2', { text: 'How your data is used' }),
        el('p', {
          className: 'hs-muted',
          text: 'The extension uses your signed-in HackerRank session and stores its settings in your browser. HackerSync is an independent project.',
        })
      )
    );

  function activate(id: Section): void {
    if (busy || id === section) return;
    section = id;
    notice = undefined;
    if (typeof window !== 'undefined') window.history.replaceState(null, '', '#' + id);
    render('options-nav-' + id);
  }

  function render(focusId?: string): void {
    applyTheme(section === 'theme' ? (themeDraft ?? settings.theme) : settings.theme);
    disposeImport?.();
    disposeImport = undefined;
    clearChildren(root);
    const title = sections.find(({ id }) => id === section)?.label;
    const heading = el('h1', { id: 'settings-heading', text: title });
    const panels = {
      account: accountPanel,
      output: outputPanel,
      theme: themePanel,
      behavior: behaviorPanel,
      import: () => el('div', { id: 'options-bulk-import' }),
      advanced: advancedPanel,
      about,
    };
    const content = panels[section]();
    root.appendChild(
      el(
        'main',
        { id: 'options-container', className: 'hs-settings-shell' },
        el(
          'aside',
          { className: 'hs-settings-sidebar' },
          hackerSyncWordmark(true),
          el(
            'div',
            {
              className: 'hs-settings-nav',
              role: 'tablist',
              attrs: { 'aria-label': 'Settings', 'aria-orientation': 'vertical' },
            },
            ...sections.map(({ id, label }, index) =>
              el('button', {
                id: 'options-nav-' + id,
                type: 'button',
                role: 'tab',
                className: 'hs-settings-nav-button',
                text: label,
                tabIndex: id === section ? 0 : -1,
                attrs: {
                  'aria-selected': String(id === section),
                  'aria-controls': 'settings-panel-' + id,
                },
                onClick: () => activate(id),
                onKeyDown: (event) => {
                  const offsets: Record<string, number> = {
                    ArrowDown: 1,
                    ArrowRight: 1,
                    ArrowUp: -1,
                    ArrowLeft: -1,
                  };
                  const offset = offsets[event.key];
                  const nextIndex =
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? sections.length - 1
                        : offset === undefined
                          ? undefined
                          : (index + offset + sections.length) % sections.length;
                  if (nextIndex === undefined) return;
                  event.preventDefault();
                  const next = sections[nextIndex];
                  if (next) activate(next.id);
                },
              })
            )
          )
        ),
        el(
          'section',
          {
            id: 'settings-panel-' + section,
            className: 'hs-settings-content hs-stack',
            role: 'tabpanel',
            tabIndex: 0,
            attrs: { 'aria-labelledby': 'options-nav-' + section },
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
        ...sections
          .filter(({ id }) => id !== section)
          .map(({ id }) =>
            el('div', {
              id: 'settings-panel-' + id,
              role: 'tabpanel',
              attrs: { hidden: '', 'aria-labelledby': 'options-nav-' + id },
            })
          ),
        confirmation === 'reset'
          ? createDialog({
              id: 'options-reset-dialog',
              title: 'Reset local data?',
              message: 'Your GitHub files and commits will stay in the repository.',
              confirmLabel: 'Reset data',
              destructive: true,
              onConfirm: () => void resetData(),
              onCancel: () => {
                confirmation = undefined;
                render();
              },
            })
          : confirmation === 'unlink'
            ? createDialog({
                id: 'options-unlink-dialog',
                title: 'Unlink repository?',
                message:
                  'This stops syncing to the selected repository. Your GitHub account stays connected, and existing files and commits stay in the repository.',
                confirmLabel: 'Unlink repository',
                destructive: true,
                onConfirm: () => void accountAction('UNLINK_REPO'),
                onCancel: () => {
                  confirmation = undefined;
                  render('options-unlink');
                },
              })
            : null
      )
    );
    if (section === 'import')
      disposeImport = mountBulkImportPanel(content, messaging, storage, settings.repo);
    if (section === 'advanced' && typeof __HACKERSYNC_DEV__ !== 'undefined' && __HACKERSYNC_DEV__)
      mountDevHarness(content);
    if (focusId) document.getElementById(focusId)?.focus?.();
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
