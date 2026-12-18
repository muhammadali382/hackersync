import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import type { RepoSettings, Theme } from '../../shared/domain.ts';
import type {
  AuthStatusResponseData,
  PingResponseData,
  SettingsResponseData,
  StatusResponseData,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { el, type DomChild } from '../components/dom.ts';
import {
  hackerSyncWordmark,
  projectLinks,
  repositoryUrl,
  settingsLink,
  syncStats,
} from '../components/identity.ts';
import { createButton } from '../components/primitives.ts';
import { readRecentHistory, sendBgRequest, type UiHistoryItem } from '../hooks/client.ts';
import { readSyncSummary, type SyncSummary } from '../hooks/sync-summary.ts';
import { applyTheme, watchTheme } from '../hooks/theme.ts';

type Indicator = {
  label: string;
  tone: 'ready' | 'success' | 'attention' | 'busy' | 'paused';
  icon: string;
};

function openSetup(verified: boolean): void {
  if (typeof window !== 'undefined') {
    window.open(
      verified ? 'onboarding.html?repository=1' : 'onboarding.html?authenticate=1',
      '_blank',
      'noopener,noreferrer'
    );
  }
}

function safeGitHubLink(candidate?: string): URL | undefined {
  try {
    const url = new URL(candidate ?? '');
    return url.origin === 'https://github.com' && !url.username && !url.password ? url : undefined;
  } catch {
    return undefined;
  }
}

function belongsToRepository(item: UiHistoryItem, repoPath: string): boolean {
  const url = safeGitHubLink(item.commitUrl);
  if (!url) return true;
  const path = url.pathname.toLowerCase();
  return path === repoPath || path.startsWith(repoPath + '/commit/');
}

function hasUnresolvedFailure(history: readonly UiHistoryItem[]): boolean {
  const seen = new Set<string>();
  return history.some((entry) => {
    const key = entry.submissionId || entry.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return entry.status === 'failed';
  });
}

function syncIndicator(
  status: StatusResponseData,
  paused: boolean,
  history: readonly UiHistoryItem[]
): Indicator {
  if (paused || status.paused || status.state === 'paused') {
    return { label: 'Paused', tone: 'paused', icon: 'Ⅱ' };
  }
  if (status.state === 'error' || hasUnresolvedFailure(history)) {
    return { label: 'Needs attention', tone: 'attention', icon: '!' };
  }
  if (status.activeJobCount > 0 || status.state === 'syncing') {
    return { label: 'Syncing', tone: 'busy', icon: '↻' };
  }
  const latest = history[0];
  if (latest?.status === 'synced' || latest?.status === 'noop') {
    return { label: 'Up to date', tone: 'success', icon: '✓' };
  }
  return { label: 'Ready to sync', tone: 'ready', icon: '○' };
}

function section(className: string, ...children: DomChild[]): HTMLElement {
  return el('section', { className: 'hs-popup-card ' + className }, ...children);
}

function indicator(state: Indicator, large = false): HTMLElement {
  return el(
    'div',
    {
      className: large ? 'hs-popup-indicator hs-popup-indicator--large' : 'hs-popup-indicator',
      attrs: { 'data-tone': state.tone },
    },
    el('span', {
      className: 'hs-popup-indicator-icon',
      attrs: { 'aria-hidden': 'true' },
      text: state.icon,
    }),
    el('strong', { text: state.label })
  );
}

function repositoryCard(repo: RepoSettings): HTMLElement {
  return section(
    'hs-popup-repository',
    el('h2', { text: 'Repository' }),
    el('a', {
      className: 'hs-popup-repository-name',
      href: repositoryUrl(repo.owner, repo.name),
      target: '_blank',
      rel: 'noopener noreferrer',
      text: repo.owner + '/' + repo.name,
    }),
    el('p', {
      className: 'hs-muted',
      text: repo.branch + ' · ' + (repo.private ? 'Private' : 'Public'),
    })
  );
}

function autoSyncCard(enabled: boolean): HTMLElement {
  return section(
    'hs-popup-auto',
    el('h2', { text: 'Auto-sync' }),
    el(
      'div',
      { className: 'hs-row-between' },
      el('span', {
        className: 'hs-popup-auto-state',
        attrs: { 'data-enabled': String(enabled) },
        text: enabled ? 'Enabled' : 'Off',
      }),
      el('a', {
        className: 'hs-popup-text-link',
        href: 'options.html#behavior',
        target: '_blank',
        rel: 'noopener noreferrer',
        text: 'Settings',
        attrs: { 'aria-label': 'Auto-sync settings' },
      })
    )
  );
}

function timestamp(at?: number): HTMLElement | null {
  if (at === undefined || !Number.isFinite(at) || at < 0 || at > 8.64e15) return null;
  const date = new Date(at);
  const text = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
  return el('time', { className: 'hs-muted', attrs: { datetime: date.toISOString() }, text });
}

function activityCard(
  theme: Theme,
  latest: UiHistoryItem | undefined,
  state: Indicator,
  summary: SyncSummary
): HTMLElement {
  const url = safeGitHubLink(latest?.commitUrl);
  const commit = url?.pathname.includes('/commit/')
    ? el('a', {
        className: 'hs-popup-text-link',
        href: url.href,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: 'View commit',
      })
    : null;
  const status = latest?.status;
  const outcome: Indicator =
    status === 'synced'
      ? {
          label: theme === 'lilac' ? 'Synced to GitHub' : 'Pushed to GitHub',
          tone: 'success',
          icon: '✓',
        }
      : status === 'noop'
        ? { label: 'Already synced', tone: 'ready', icon: '✓' }
        : status === 'failed'
          ? { label: 'Needs attention', tone: 'attention', icon: '!' }
          : { label: 'Skipped', tone: 'ready', icon: '–' };
  const statusInActivity =
    (theme === 'mint' || theme === 'apricot') &&
    (state.tone === 'busy' ||
      state.tone === 'paused' ||
      (state.tone === 'attention' && status !== 'failed'));

  return section(
    'hs-popup-activity',
    el('h2', { text: 'Latest activity' }),
    statusInActivity ? indicator(state) : null,
    latest && theme === 'apricot'
      ? el(
          'ol',
          { className: 'hs-popup-timeline' },
          status === 'synced' && latest.acceptedAt !== undefined && latest.acceptedAt <= latest.at
            ? el(
                'li',
                { className: 'hs-popup-event' },
                el('strong', { text: 'Solution accepted' }),
                timestamp(latest.acceptedAt)
              )
            : null,
          el(
            'li',
            { className: 'hs-popup-event', attrs: { 'data-pushed': String(status === 'synced') } },
            status === 'synced' ? el('strong', { text: outcome.label }) : indicator(outcome),
            el('p', { text: latest.title }),
            timestamp(latest.at),
            commit
          )
        )
      : latest
        ? el(
            'div',
            { className: 'hs-popup-activity-detail' },
            el('strong', { text: latest.title }),
            timestamp(latest.at),
            el('div', { className: 'hs-row-between' }, indicator(outcome), commit)
          )
        : el('p', { className: 'hs-muted', text: 'No sync activity yet.' }),
    syncStats(summary, 'popup-sync-count')
  );
}

function connectedLayout(
  theme: Theme,
  repo: RepoSettings,
  username: string,
  syncStatus: StatusResponseData,
  paused: boolean,
  history: readonly UiHistoryItem[],
  summary: SyncSummary
): HTMLElement {
  const repoPath = new URL(repositoryUrl(repo.owner, repo.name)).pathname.toLowerCase();
  const currentHistory = history.filter((item) => belongsToRepository(item, repoPath));
  const state = syncIndicator(syncStatus, paused, currentHistory);
  const repository = repositoryCard(repo);
  const activity = activityCard(theme, currentHistory[0], state, summary);
  const autoSync = autoSyncCard(state.tone !== 'paused');
  const account = section(
    'hs-popup-account',
    el('h2', { text: 'Connected account' }),
    el(
      'div',
      { className: 'hs-row-between' },
      el('strong', { text: '@' + username }),
      state.tone === 'success' ? null : indicator(state)
    )
  );
  const cards = {
    lilac: [account, repository, activity],
    mint: [repository, autoSync, activity],
    apricot: [repository, activity],
    cobalt: [
      section(
        state.tone === 'success'
          ? 'hs-popup-status-card hs-popup-status-card--success'
          : 'hs-popup-status-card',
        indicator(state, true)
      ),
      repository,
      autoSync,
      activity,
    ],
  };
  return el(
    'div',
    { className: 'hs-popup-layout', attrs: { 'data-layout': theme } },
    ...cards[theme]
  );
}

export async function initPopup(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort
): Promise<void> {
  document.body.className = 'hs-popup-body';
  const status = el('p', { id: 'popup-status', role: 'status', text: 'Connecting to HackerSync…' });
  const body = el('div', { id: 'popup-body' });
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
      status.textContent =
        'Background: error (' + (failure.thrown ? failure.message : failure.code) + ')';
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

  status.textContent = 'Background: ok, v' + ping.data.version;
  const selectedTheme = settings.data.theme;
  applyTheme(selectedTheme);
  const { username } = auth.data;
  const accountVerified = auth.data.authenticated && auth.data.verified && Boolean(username);
  const { repo } = settings.data;

  if (!accountVerified || !repo || !username) {
    watchTheme(storage, selectedTheme);
    body.appendChild(
      section(
        'hs-popup-setup',
        el('h2', { text: accountVerified ? 'Link a repository' : 'Connect GitHub' }),
        el('p', {
          className: 'hs-muted',
          text: accountVerified
            ? 'Choose where your accepted solutions will go.'
            : 'Sync accepted HackerRank practice solutions to GitHub.',
        }),
        createButton({
          id: accountVerified ? 'popup-choose-repo' : 'popup-authenticate',
          label: accountVerified ? 'Choose repository' : 'Authenticate with GitHub',
          variant: 'primary',
          onClick: () => openSetup(accountVerified === true),
        })
      )
    );
    return;
  }

  const [history, summary] = await Promise.all([
    readRecentHistory(storage, 200),
    readSyncSummary(storage),
  ]);
  const renderLayout = (theme: Theme) =>
    body.replaceChildren(
      connectedLayout(
        theme,
        repo,
        username,
        syncStatus.data,
        settings.data.paused,
        history,
        summary
      )
    );
  watchTheme(storage, selectedTheme, renderLayout);
  renderLayout(selectedTheme);
}

if (typeof document !== 'undefined') {
  const start = (): void => {
    void initPopup(document.getElementById('app') ?? document.body);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
