import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import type { RepoSettings } from '../../shared/domain.ts';
import type { KnownRequestType } from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { repositoryUrl } from '../components/identity.ts';
import { createButton, createDialog } from '../components/primitives.ts';
import { sendBgRequest, subscribeStorageKeys } from '../hooks/client.ts';

interface ImportFailure {
  readonly submissionId: number;
  readonly title: string;
  readonly languageId: string;
  readonly message: string;
}

interface ImportState {
  readonly state: keyof typeof statusLabels;
  readonly cursor: number;
  readonly total: number;
  readonly done: number;
  readonly skipped: number;
  readonly failed: readonly ImportFailure[];
  readonly lastError?: string | undefined;
}

const statusLabels = {
  idle: 'Ready to scan',
  scanning: 'Scanning HackerRank history',
  ready: 'Ready to import',
  running: 'Import in progress',
  paused: 'Import paused',
  completed: 'Import complete',
  cancelled: 'Import cancelled',
  error: 'Import needs attention',
};

export function mountBulkImportPanel(
  container: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort,
  repo?: RepoSettings
): () => void {
  let state: ImportState | undefined;
  let error = '';
  let confirm = false;
  let disposed = false;
  let requestVersion = 0;
  const pending = new Set<KnownRequestType>();

  async function refresh(): Promise<void> {
    const version = ++requestVersion;
    const response = await sendBgRequest<ImportState>('GET_IMPORT_STATUS', {}, messaging);
    if (disposed || version !== requestVersion) return;
    if (response.ok) state = response.data;
    else error = response.message;
    render();
  }

  async function act(type: KnownRequestType, payload: Record<string, unknown> = {}): Promise<void> {
    if (pending.has(type)) return;
    pending.add(type);
    error = '';
    render();
    const response = await sendBgRequest<ImportState>(type, payload, messaging);
    pending.delete(type);
    if (disposed) return;
    if (!response.ok) error = response.message;
    await refresh();
  }

  function render(): void {
    clearChildren(container);
    if (!repo) {
      container.appendChild(
        el(
          'div',
          { className: 'hs-settings-block hs-stack' },
          el('h2', { text: 'Link a repository to import solutions' }),
          el('a', {
            href: 'onboarding.html?repository=1',
            className: 'hs-btn hs-btn--primary',
            text: 'Choose repository',
          })
        )
      );
      return;
    }

    const status = state?.state ?? 'idle';
    const running = status === 'running';
    const busy =
      (pending.has('IMPORT_START') && !running) ||
      pending.has('IMPORT_SCAN') ||
      pending.has('IMPORT_PAUSE') ||
      pending.has('IMPORT_CANCEL') ||
      pending.has('IMPORT_RETRY_FAILED');
    const canStart =
      status === 'ready' ||
      status === 'paused' ||
      (status === 'error' && Boolean(state && state.cursor < state.total));
    const message = error || state?.lastError;
    const target = el(
      'p',
      { className: 'hs-muted' },
      'Destination',
      el('a', {
        className: 'hs-destination__name',
        href: repositoryUrl(repo.owner, repo.name),
        target: '_blank',
        rel: 'noopener noreferrer',
        text: `${repo.owner}/${repo.name}`,
      }),
      `· ${repo.branch}`
    );
    target.className = 'hs-row hs-muted';

    const panel = el(
      'div',
      { className: 'hs-settings-block hs-import-panel hs-stack' },
      target,
      el('h2', {
        id: 'import-summary',
        role: 'status',
        text: state
          ? status === 'completed' && state.total === 0
            ? 'No new solutions found'
            : statusLabels[status]
          : error
            ? 'Import status unavailable'
            : 'Loading import…',
      }),
      state?.total
        ? el('progress', {
            className: 'hs-import-progress',
            attrs: {
              value: String(state.cursor),
              max: String(state.total),
              'aria-label': 'Solutions processed',
            },
          })
        : null,
      state && status !== 'idle'
        ? el(
            'dl',
            { className: 'hs-import-stats' },
            ...[
              ['Imported', state.done],
              ['Skipped', state.skipped],
              ['Failed', state.failed.length],
            ].map(([label, count]) =>
              el('div', {}, el('dt', { text: String(label) }), el('dd', { text: String(count) }))
            )
          )
        : el('p', {
            className: 'hs-muted',
            text: 'Scan your accepted HackerRank practice submissions to see what can be imported.',
          }),
      message ? el('p', { className: 'hs-flow-error', role: 'alert', text: message }) : null,
      el(
        'div',
        { className: 'hs-row' },
        !running && status !== 'scanning'
          ? createButton({
              id: 'import-scan-btn',
              label: status === 'idle' ? 'Scan history' : 'Scan again',
              variant: canStart ? 'secondary' : 'primary',
              disabled: !state || busy,
              loading: pending.has('IMPORT_SCAN'),
              onClick: () => void act('IMPORT_SCAN'),
            })
          : null,
        canStart && !running
          ? createButton({
              id: 'import-start-btn',
              label: status === 'paused' ? 'Resume import' : 'Start import',
              variant: 'primary',
              disabled: busy,
              onClick: () => {
                if (status === 'paused') void act('IMPORT_START');
                else {
                  confirm = true;
                  render();
                }
              },
            })
          : null,
        status === 'running'
          ? createButton({
              id: 'import-pause-btn',
              label: 'Pause',
              disabled: busy,
              onClick: () => void act('IMPORT_PAUSE'),
            })
          : null,
        status === 'running' || status === 'paused' || status === 'ready'
          ? createButton({
              id: 'import-cancel-btn',
              label: 'Cancel import',
              variant: 'ghost',
              disabled: busy,
              onClick: () => void act('IMPORT_CANCEL'),
            })
          : null,
        !state && error
          ? createButton({
              label: 'Retry loading',
              onClick: () => {
                error = '';
                void refresh();
              },
            })
          : null
      )
    );

    if (state?.failed.length) {
      panel.appendChild(
        el(
          'ul',
          { id: 'import-failed-list', className: 'hs-import-failures' },
          ...state.failed.map((item) =>
            el(
              'li',
              { className: 'hs-row-between' },
              el(
                'div',
                {},
                el('strong', { text: item.title }),
                el('p', { className: 'hs-muted', text: item.message || item.languageId })
              ),
              createButton({
                id: `import-retry-${item.submissionId}`,
                label: 'Retry',
                disabled: busy || running || status === 'scanning',
                onClick: () => void act('IMPORT_RETRY_FAILED', { submissionId: item.submissionId }),
              })
            )
          )
        )
      );
    }
    container.appendChild(panel);

    if (confirm) {
      container.appendChild(
        createDialog({
          id: 'import-confirm-dialog',
          title: 'Import accepted solutions?',
          message: `HackerSync will add up to ${state?.total ?? 0} solutions to ${repo.owner}/${repo.name} in batches.`,
          confirmLabel: 'Start import',
          onConfirm: () => {
            confirm = false;
            void act('IMPORT_START');
          },
          onCancel: () => {
            confirm = false;
            render();
          },
        })
      );
    }
  }

  render();
  if (!repo) return () => {};
  const unsubscribe = subscribeStorageKeys(['import'], () => void refresh(), storage);
  void refresh();
  return () => {
    disposed = true;
    unsubscribe();
  };
}
