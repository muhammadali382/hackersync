import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import type {
  AuthStatusResponseData,
  PingResponseData,
  SettingsResponseData,
  StatusResponseData,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { hackerSyncWordmark, repositoryUrl } from '../components/identity.ts';
import { createButton } from '../components/primitives.ts';
import { readRecentHistory, sendBgRequest } from '../hooks/client.ts';
import { readSyncSummary } from '../hooks/sync-summary.ts';

import { watchTheme } from '../hooks/theme.ts';

type ExtensionPage =
  | 'onboarding.html'
  | 'onboarding.html?authenticate=1'
  | 'onboarding.html?repository=1'
  | 'options.html'
  | 'options.html#import';

function openExtensionPage(path: ExtensionPage): void {
  if (typeof window !== 'undefined') window.open(path, '_blank', 'noopener,noreferrer');
}

function safeGitHubLink(candidate?: string): string | undefined {
  try {
    const url = new URL(candidate ?? '');
    return url.origin === 'https://github.com' && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

export async function initPopup(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort
): Promise<void> {
  document.body.className = 'hs-popup-body';
  const status = el('p', { id: 'popup-status', role: 'status', text: 'Connecting to HackerSync…' });
  const body = el('div', { id: 'popup-body', className: 'hs-stack' });
  root.appendChild(
    el(
      'main',
      { id: 'popup-container', className: 'hs-stack' },
      el(
        'header',
        { className: 'hs-popup-head' },
        hackerSyncWordmark(),
        createButton({
          label: 'Options',
          variant: 'ghost',
          onClick: () => openExtensionPage('options.html'),
        })
      ),
      status,
      body
    )
  );

  const [ping, syncStatus, auth, settings] = await Promise.all([
    sendBgRequest<PingResponseData>('PING', {}, messaging),
    sendBgRequest<StatusResponseData>('GET_STATUS', {}, messaging),
    sendBgRequest<AuthStatusResponseData>('GET_AUTH_STATUS', {}, messaging),
    sendBgRequest<SettingsResponseData>('GET_SETTINGS', {}, messaging),
  ]);
  status.hidden = true;
  if (!ping.ok || !syncStatus.ok || !auth.ok || !settings.ok) {
    const failure = [ping, syncStatus, auth, settings].find((result) => !result.ok);
    if (failure && !failure.ok) {
      status.textContent = `Background: error (${failure.thrown ? failure.message : failure.code})`;
    }
    body.appendChild(
      el('p', {
        className: 'hs-flow-error',
        role: 'alert',
        text: 'HackerSync couldn’t load. Reopen the popup to retry.',
      })
    );
    body.appendChild(
      createButton({ label: 'Options', onClick: () => openExtensionPage('options.html') })
    );
    return;
  }
  status.textContent = `Background: ok, v${ping.data.version}`;
  watchTheme(storage, settings.data.theme);
  const accountVerified = Boolean(
    auth.data.authenticated && auth.data.verified && auth.data.username
  );
  const repo = settings.data.repo;

  if (!accountVerified || !repo) {
    body.appendChild(
      el(
        'section',
        { className: 'hs-popup-panel hs-stack' },
        el('h2', { text: accountVerified ? 'Link a repository' : 'Connect GitHub' }),
        el('p', {
          text: accountVerified
            ? 'Choose where your accepted solutions will go.'
            : 'Sync accepted HackerRank solutions and READMEs to your GitHub repository.',
          className: 'hs-muted',
        }),
        createButton({
          id: accountVerified ? 'popup-choose-repo' : 'popup-authenticate',
          label: accountVerified ? 'Choose repository' : 'Authenticate with GitHub',
          variant: 'primary',
          onClick: () =>
            openExtensionPage(
              accountVerified ? 'onboarding.html' : 'onboarding.html?authenticate=1'
            ),
        })
      )
    );
    return;
  }

  const [history, summary] = await Promise.all([
    readRecentHistory(storage, 5),
    readSyncSummary(storage),
  ]);
  const active = syncStatus.data.activeJobCount > 0;
  let paused = settings.data.paused;
  let busy = false;
  let error = '';

  function renderConnected(target: NonNullable<SettingsResponseData['repo']>): void {
    clearChildren(body);
    const latest = history[0];
    const latestHref = safeGitHubLink(latest?.commitUrl);
    const latestResult =
      latest?.status === 'failed'
        ? 'Needs attention'
        : latest?.status === 'skipped'
          ? 'Skipped'
          : latest?.status === 'noop'
            ? 'Already up to date'
            : 'Pushed to GitHub';
    const syncLabel = paused
      ? 'Paused'
      : active
        ? 'Syncing'
        : latest?.status === 'failed'
          ? 'Needs attention'
          : 'Up to date';
    body.appendChild(
      el(
        'section',
        { className: 'hs-popup-panel hs-popup-dashboard' },
        el(
          'div',
          { className: 'hs-popup-status' },
          el('span', { className: 'hs-state-pill', text: 'GitHub connected' }),
          el('strong', { text: syncLabel }),
          el('span', { className: 'hs-muted', text: `${summary.total} synced` })
        ),
        el(
          'div',
          { className: 'hs-popup-repository hs-row-between' },
          el(
            'div',
            {},
            el('span', { className: 'hs-muted', text: 'Repository' }),
            el('a', {
              className: 'hs-destination__name',
              href: repositoryUrl(target.owner, target.name),
              target: '_blank',
              rel: 'noopener noreferrer',
              text: `${target.owner}/${target.name}`,
            }),
            el('span', {
              className: 'hs-muted',
              text: `${target.branch} · ${target.private ? 'Private' : 'Public'}`,
            })
          ),
          createButton({
            label: 'Change',
            ariaLabel: 'Change sync repository',
            variant: 'ghost',
            onClick: () => openExtensionPage('onboarding.html?repository=1'),
          })
        ),
        el(
          'div',
          { className: 'hs-popup-toggle-row hs-row-between' },
          el('span', { id: 'popup-auto-label', text: 'Auto-sync accepted solutions' }),
          el('button', {
            id: 'popup-pause-toggle',
            type: 'button',
            className: 'hs-switch',
            role: 'switch',
            attrs: { 'aria-checked': String(!paused), 'aria-labelledby': 'popup-auto-label' },
            disabled: busy,
            onClick: async () => {
              busy = true;
              error = '';
              renderConnected(target);
              const response = await sendBgRequest<SettingsResponseData>(
                'UPDATE_SETTINGS',
                { paused: !paused },
                messaging
              );
              busy = false;
              if (response.ok) paused = response.data.paused;
              else error = response.message;
              renderConnected(target);
              document.getElementById('popup-pause-toggle')?.focus?.();
            },
          })
        ),
        el(
          'div',
          {
            className: 'hs-popup-latest hs-stack',
            attrs: { 'data-result': latest?.status ?? 'empty' },
          },
          el('h2', { text: 'Latest activity' }),
          latest
            ? el(
                'ul',
                { id: 'popup-history-list', className: 'hs-popup-history' },
                el(
                  'li',
                  {},
                  el('strong', { text: latest.title }),
                  el('span', { className: 'hs-muted', text: latest.languageLabel }),
                  latestHref
                    ? el('a', {
                        href: latestHref,
                        target: '_blank',
                        rel: 'noopener noreferrer',
                        text: latestResult,
                      })
                    : el('span', { className: 'hs-muted', text: latestResult })
                )
              )
            : el('p', { className: 'hs-muted', text: 'No sync activity yet.' })
        ),
        el('a', {
          className: 'hs-btn hs-btn--primary hs-popup-open-repo',
          href: repositoryUrl(target.owner, target.name),
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'Open repository',
        })
      )
    );
    body.appendChild(
      el(
        'div',
        { className: 'hs-popup-actions' },
        createButton({
          id: 'popup-open-onboarding',
          label: 'Dashboard',
          variant: 'ghost',
          onClick: () => openExtensionPage('onboarding.html'),
        }),
        createButton({
          id: 'popup-open-import',
          label: 'Import history',
          variant: 'ghost',
          onClick: () => openExtensionPage('options.html#import'),
        })
      )
    );
    if (error)
      body.appendChild(el('p', { className: 'hs-flow-error', role: 'alert', text: error }));
  }

  renderConnected(repo);
}

if (typeof document !== 'undefined') {
  const start = (): void => {
    void initPopup(document.getElementById('app') ?? document.body);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
