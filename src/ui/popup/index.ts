/**
 * src/ui/popup/index.ts
 *
 * Extension popup UI (P5-T4):
 * - Preserves #popup-container & #popup-status connectivity contract.
 * - Shows connected/disconnected/paused/syncing/error states, last-5 history list,
 *   pause toggle, and quick navigation to Options / Onboarding.
 */

import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import { ErrorCode } from '../../shared/errors.ts';
import type {
  AuthStatusResponseData,
  DiagnosticsResponseData,
  PingResponseData,
  SettingsResponseData,
  StatusResponseData,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { createErrorBanner, type ErrorActionKind } from '../components/error-banner.ts';
import {
  createBanner,
  createButton,
  createCard,
  createEmptyState,
} from '../components/primitives.ts';
import {
  copyToClipboard,
  readRecentHistory,
  sendBgRequest,
  type UiHistoryItem,
} from '../hooks/client.ts';

function openExtensionPage(path: 'options.html' | 'onboarding.html'): void {
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(path, '_blank', 'noopener,noreferrer');
  }
}

export async function initPopup(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort
): Promise<void> {
  if (typeof document !== 'undefined' && document.body && document.body.className !== undefined) {
    document.body.className = 'hs-popup-body';
  }

  const container = el('div', { id: 'popup-container', className: 'hs-stack' });
  const header = el('div', { className: 'hs-row-between' }, el('h1', { text: 'HackerSync' }));
  const statusEl = el('p', {
    id: 'popup-status',
    className: 'hs-muted',
    text: 'Connecting to background...',
  });

  container.appendChild(header);
  container.appendChild(statusEl);
  root.appendChild(container);

  const pingRes = await sendBgRequest<PingResponseData>('PING', {}, messaging);
  if (!pingRes.ok) {
    statusEl.textContent = `Background: error (${pingRes.thrown ? pingRes.message : pingRes.code})`;
    return;
  }

  const statusRes = await sendBgRequest<StatusResponseData>('GET_STATUS', {}, messaging);
  if (!statusRes.ok) {
    statusEl.textContent = `Background: error (${statusRes.thrown ? statusRes.message : statusRes.code})`;
    return;
  }

  statusEl.textContent = `Background: ok, v${pingRes.data.version}`;

  const [authRes, settingsRes, history] = await Promise.all([
    sendBgRequest<AuthStatusResponseData>('GET_AUTH_STATUS', {}, messaging),
    sendBgRequest<SettingsResponseData>('GET_SETTINGS', {}, messaging),
    readRecentHistory(storage, 5),
  ]);

  const connected = authRes.ok && authRes.data.authenticated;
  const paused = settingsRes.ok ? settingsRes.data.paused : statusRes.data.paused;
  const repo = settingsRes.ok ? settingsRes.data.repo : undefined;

  async function handleBannerAction(kind: ErrorActionKind): Promise<void> {
    if (kind === 'reconnect_github') openExtensionPage('onboarding.html');
    else if (kind === 'open_options') openExtensionPage('options.html');
    else if (kind === 'copy_diagnostics') {
      const diag = await sendBgRequest<DiagnosticsResponseData>('GET_DIAGNOSTICS', {}, messaging);
      if (diag.ok) {
        await copyToClipboard(JSON.stringify(diag.data.entries, null, 2));
      }
    } else if (kind === 'login_hackerrank' && typeof window !== 'undefined') {
      window.open('https://www.hackerrank.com/auth/login', '_blank', 'noopener,noreferrer');
    }
  }

  function renderBody(currentPaused: boolean, recentItems: readonly UiHistoryItem[]): void {
    // Keep header + statusEl, replace dynamic cards below
    const bodyHost = el('div', { id: 'popup-body', className: 'hs-stack' });

    if (!connected) {
      bodyHost.appendChild(
        createErrorBanner(ErrorCode.NEEDS_AUTH, (k) => {
          void handleBannerAction(k);
        })
      );
    } else if (!repo) {
      bodyHost.appendChild(
        createErrorBanner(ErrorCode.REPO_MISSING, (k) => {
          void handleBannerAction(k);
        })
      );
    } else if (currentPaused) {
      bodyHost.appendChild(
        createBanner({
          tone: 'warn',
          title: 'Syncing is paused',
          message: 'New accepted submissions are queued until you resume.',
          actionLabel: 'Resume',
          onAction: () => {
            void (async () => {
              await sendBgRequest('UPDATE_SETTINGS', { paused: false }, messaging);
              clearChildren(bodyHost);
              renderBody(false, recentItems);
            })();
          },
        })
      );
    } else if (statusRes.ok && statusRes.data.activeJobCount > 0) {
      bodyHost.appendChild(
        createBanner({
          tone: 'info',
          title: 'Syncing in progress',
          message: `${statusRes.data.activeJobCount} job(s) active.`,
        })
      );
    } else {
      bodyHost.appendChild(
        createBanner({
          tone: 'success',
          title: `Connected (${repo.owner}/${repo.name})`,
          message: `Ready to sync to ${repo.branch} (${repo.private ? 'private' : 'public'}).`,
        })
      );
    }

    const historyChildren: HTMLElement[] = [];
    if (recentItems.length === 0) {
      historyChildren.push(
        createEmptyState(
          'No synced solutions yet',
          'Solve a HackerRank practice problem to sync it here.'
        )
      );
    } else {
      const list = el('ul', { id: 'popup-history-list', className: 'hs-stack' });
      for (const item of recentItems) {
        const row = el(
          'li',
          { className: 'hs-row-between' },
          el('span', { text: `${item.title} [${item.languageLabel}]` }),
          item.commitUrl
            ? el('a', {
                href: item.commitUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
                text: item.status,
              })
            : el('span', { className: 'hs-muted', text: item.status })
        );
        list.appendChild(row);
      }
      historyChildren.push(list);
    }

    bodyHost.appendChild(createCard('Recent Syncs', ...historyChildren));

    bodyHost.appendChild(
      el(
        'div',
        { className: 'hs-row-between' },
        createButton({
          id: 'popup-pause-toggle',
          label: currentPaused ? 'Resume Sync' : 'Pause Sync',
          onClick: () => {
            void (async () => {
              const nextPaused = !currentPaused;
              await sendBgRequest('UPDATE_SETTINGS', { paused: nextPaused }, messaging);
              clearChildren(bodyHost);
              renderBody(nextPaused, recentItems);
            })();
          },
        }),
        createButton({
          id: 'popup-open-options',
          label: 'Options',
          onClick: () => openExtensionPage('options.html'),
        }),
        createButton({
          id: 'popup-open-import',
          label: 'Import',
          onClick: () => openExtensionPage('options.html'),
        }),
        createButton({
          id: 'popup-open-onboarding',
          label: 'Setup',
          onClick: () => openExtensionPage('onboarding.html'),
        })
      )
    );

    const existingBody = Array.from(container.children).find((c) => c.id === 'popup-body');
    if (existingBody && typeof container.replaceChild === 'function') {
      container.replaceChild(bodyHost, existingBody);
    } else {
      container.appendChild(bodyHost);
    }
  }

  renderBody(paused, history);
}

if (typeof document !== 'undefined') {
  const start = (): void => {
    const app = document.getElementById('app') ?? document.body;
    void initPopup(app);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
}
