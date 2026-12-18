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

type ExtensionPage =
  | 'onboarding.html'
  | 'onboarding.html?authenticate=1'
  | 'options.html'
  | 'options.html#options-bulk-import';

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
      el('header', { className: 'hs-popup-head' }, hackerSyncWordmark()),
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
    body.appendChild(
      el(
        'section',
        { className: 'hs-popup-panel hs-stack' },
        el(
          'div',
          { className: 'hs-row-between' },
          el('span', {
            className: 'hs-state-pill',
            text: paused ? 'Paused' : active ? 'Syncing' : 'Sync enabled',
          }),
          el('span', { className: 'hs-muted', text: `${summary.total} synced` })
        ),
        el('a', {
          className: 'hs-destination__name',
          href: repositoryUrl(target.owner, target.name),
          target: '_blank',
          rel: 'noopener noreferrer',
          text: `${target.owner}/${target.name}`,
        }),
        el('p', {
          className: 'hs-muted',
          text: `${target.branch} · ${target.private ? 'Private' : 'Public'}`,
        })
      )
    );

    if (history.length > 0) {
      body.appendChild(
        el(
          'section',
          { className: 'hs-popup-panel hs-stack' },
          el('h2', { text: 'Recent syncs' }),
          el(
            'ul',
            { id: 'popup-history-list', className: 'hs-popup-history' },
            ...history.map((item) => {
              const href = safeGitHubLink(item.commitUrl);
              return el(
                'li',
                { className: 'hs-row-between' },
                el('span', { text: `${item.title} · ${item.languageLabel}` }),
                href
                  ? el('a', {
                      href,
                      target: '_blank',
                      rel: 'noopener noreferrer',
                      text: item.status,
                    })
                  : el('span', { className: 'hs-muted', text: item.status })
              );
            })
          )
        )
      );
    }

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
          id: 'popup-open-options',
          label: 'Options',
          variant: 'ghost',
          onClick: () => openExtensionPage('options.html'),
        }),
        createButton({
          id: 'popup-open-import',
          label: 'Import',
          variant: 'ghost',
          onClick: () => openExtensionPage('options.html#options-bulk-import'),
        }),
        createButton({
          id: 'popup-pause-toggle',
          label: paused ? 'Resume Sync' : 'Pause Sync',
          variant: 'ghost',
          loading: busy,
          onClick: async () => {
            busy = true;
            error = '';
            renderConnected(target);
            const response = await sendBgRequest('UPDATE_SETTINGS', { paused: !paused }, messaging);
            busy = false;
            if (response.ok) paused = !paused;
            else error = response.message;
            renderConnected(target);
          },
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
