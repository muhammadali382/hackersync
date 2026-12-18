import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import type {
  AuthStatusResponseData,
  PingResponseData,
  SettingsResponseData,
  StatusResponseData,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { el } from '../components/dom.ts';
import {
  hackerSyncWordmark,
  projectLinks,
  repositoryUrl,
  settingsLink,
  syncStats,
} from '../components/identity.ts';
import { createButton } from '../components/primitives.ts';
import { readRecentHistory, sendBgRequest } from '../hooks/client.ts';
import { readSyncSummary } from '../hooks/sync-summary.ts';

import { watchTheme } from '../hooks/theme.ts';

function openSetup(verified: boolean): void {
  if (typeof window !== 'undefined') {
    window.open(
      verified ? 'onboarding.html?repository=1' : 'onboarding.html?authenticate=1',
      '_blank',
      'noopener,noreferrer'
    );
  }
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
        hackerSyncWordmark(true, true),
        settingsLink(true)
      ),
      status,
      body,
      projectLinks()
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
          onClick: () => openSetup(accountVerified),
        })
      )
    );
    return;
  }

  const [history, summary] = await Promise.all([
    readRecentHistory(storage, 1),
    readSyncSummary(storage),
  ]);
  const latest = history[0];
  const latestHref = safeGitHubLink(latest?.commitUrl);
  const syncLabel = settings.data.paused
    ? 'Sync paused'
    : syncStatus.data.activeJobCount > 0
      ? 'Syncing'
      : latest?.status === 'failed'
        ? 'Needs attention'
        : 'Sync enabled';
  const latestResult =
    latest?.status === 'failed'
      ? 'Needs attention'
      : latest?.status === 'skipped'
        ? 'Skipped'
        : latest?.status === 'noop'
          ? 'Already synced'
          : 'View commit';
  body.appendChild(
    el(
      'section',
      { className: 'hs-popup-panel hs-stack' },
      el(
        'div',
        { className: 'hs-popup-repository hs-stack' },
        el('a', {
          className: 'hs-destination__name',
          href: repositoryUrl(repo.owner, repo.name),
          target: '_blank',
          rel: 'noopener noreferrer',
          text: repo.owner + '/' + repo.name,
        }),
        el(
          'div',
          { className: 'hs-row-between' },
          el('span', {
            className: 'hs-muted',
            text: repo.branch + ' · ' + (repo.private ? 'Private' : 'Public'),
          }),
          el('span', {
            className: 'hs-state-pill hs-popup-sync-state',
            text: syncLabel,
            attrs: {
              'data-attention': String(latest?.status === 'failed' && !settings.data.paused),
            },
          })
        )
      ),
      syncStats(summary, 'popup-sync-count'),
      latest
        ? el(
            'div',
            { id: 'popup-latest', className: 'hs-popup-latest' },
            el('h2', { text: 'Latest activity' }),
            el(
              'div',
              { className: 'hs-row-between' },
              el('strong', { text: latest.title }),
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
        : null
    )
  );
}

if (typeof document !== 'undefined') {
  const start = (): void => {
    void initPopup(document.getElementById('app') ?? document.body);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
