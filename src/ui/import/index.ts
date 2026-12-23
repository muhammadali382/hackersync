import '../../shared/zod-config.ts';
import { Selection, type Candidate } from './selection.ts';
import { z } from 'zod';
import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import type { RepoSettings } from '../../shared/domain.ts';
import type { KnownRequestType } from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { repositoryUrl } from '../components/identity.ts';
import { createButton, createDialog } from '../components/primitives.ts';
import { sendBgRequest, subscribeStorageKeys } from '../hooks/client.ts';

const historySchema = z.array(
  z.object({
    at: z.number(),
    mode: z.string(),
    status: z.string(),
    done: z.number(),
    failed: z.number(),
    repo: z.object({ owner: z.string(), name: z.string(), branch: z.string() }),
    items: z.array(
      z.object({
        title: z.string(),
        language: z.string(),
        submitted: z.number(),
        difficulty: z.string().optional(),
        at: z.number().optional(),
        sha: z.string().optional(),
        message: z.string().optional(),
        error: z.string().optional(),
      })
    ),
  })
);

interface ImportFailure {
  readonly submissionId: number;
  readonly title: string;
  readonly languageId: string;
  readonly message: string;
}

interface ImportState {
  readonly state: keyof typeof statusLabels;
  items: Candidate[];
  syncedItems?: Candidate[];
  checking?: number;
  scanned?: number;
  scanTotal?: number;
  scanId?: number;
  solved?: number;
  retryAt?: number;
  started?: number;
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
  let selection = new Selection();
  let history: z.infer<typeof historySchema> = [];
  function update() {
    const active = document.activeElement as HTMLInputElement | null;
    const id = active?.id;
    const caret = active?.selectionStart;
    const scroller = container.querySelector?.('.hs-import-scroll');
    const top = scroller?.scrollTop ?? 0;
    const left = scroller?.scrollLeft ?? 0;
    void storage.set({
      importSelection: { scanId: state?.scanId, ids: [...selection.ids], method: selection.method },
    });
    render();
    const list = container.querySelector?.('.hs-import-scroll');
    if (
      list &&
      (id?.startsWith('import-row-') ||
        id?.startsWith('import-lang-') ||
        id === 'import-page-check')
    ) {
      list.scrollTop = top;
      list.scrollLeft = left;
    }
    if (id) {
      const input = document.getElementById?.(id) as HTMLInputElement | null;
      input?.focus?.({ preventScroll: true });
      if (caret != null) input?.setSelectionRange?.(caret, caret);
    }
  }
  let error = '';
  let confirm = false;
  let disposed = false;
  let requestVersion = 0;
  const pending = new Set<KnownRequestType>();

  async function refresh(): Promise<void> {
    const version = ++requestVersion;
    const response = await sendBgRequest<ImportState>('GET_IMPORT_STATUS', {}, messaging);
    const saved = await storage.get(['importSelection', 'importHistory']);
    if (disposed || version !== requestVersion) return;
    history = historySchema.safeParse(saved.importHistory).data ?? [];
    if (response.ok && response.data.scanId !== state?.scanId) {
      selection = new Selection();
      const draft = z
        .object({
          scanId: z.number(),
          ids: z.array(z.number()),
          method: z.enum(['single', 'bulk', 'sequential']),
        })
        .safeParse(saved.importSelection);
      if (draft.success && draft.data.scanId === response.data.scanId) {
        selection.ids = new Set(draft.data.ids);
        selection.method = draft.data.method;
      }
    }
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
    const ready = status === 'ready';
    const scanning = status === 'scanning';
    const picked = ready
      ? (state?.items?.filter((i) => selection.ids.has(i.submissionId)) ?? [])
      : [];
    const problems = new Set(picked.map((i) => i.rawSlug)).size;
    const message =
      error ||
      (state?.retryAt && (running || scanning)
        ? 'Waiting to retry automatically after ' + new Date(state.retryAt).toLocaleTimeString()
        : state?.lastError);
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
      el(
        'div',
        { className: 'hs-row-between hs-import-heading' },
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
        target
      ),
      scanning
        ? el('progress', {
            className: 'hs-import-progress',
            attrs: {
              'aria-label': 'Scanning history',
              ...(state?.scanTotal
                ? { max: String(state.scanTotal), value: String(state.scanned ?? 0) }
                : {}),
            },
          })
        : null,
      scanning && state?.scanned !== undefined
        ? el('p', {
            role: 'status',
            text:
              state.scanned +
              (scanning && state.scanTotal ? ' of ' + state.scanTotal : '') +
              ' submissions scanned' +
              (state.solved !== undefined ? ' · ' + state.solved + ' solved problems' : ''),
          })
        : null,
      scanning && state?.checking !== undefined
        ? el('p', { text: 'Checking problem difficulty · ' + state.checking + ' checked' })
        : null,
      (ready || (status === 'completed' && state?.started === undefined)) && state
        ? el('p', {
            className: 'hs-muted',
            text: [
              state.scanned !== undefined ? state.scanned + ' submissions scanned' : '',
              ready ? new Set(state.items.map((i) => i.rawSlug)).size + ' problems ready' : '',
              state.syncedItems?.length
                ? state.syncedItems.length + ' solutions already synced'
                : '',
            ]
              .filter(Boolean)
              .join(' · '),
          })
        : null,
      (ready || (status === 'completed' && state?.syncedItems?.length)) && state
        ? selection.render(state.items, state.syncedItems ?? [], update)
        : null,
      running && state?.started !== undefined
        ? el('p', {
            role: 'status',
            text:
              state.cursor +
              ' of ' +
              state.total +
              ' solutions processed' +
              (running && state.items[state.cursor]
                ? ' · ' + state.items[state.cursor]?.title
                : ''),
          })
        : null,
      running && state?.total
        ? el('progress', {
            className: 'hs-import-progress',
            attrs: {
              value: String(state.cursor),
              max: String(state.total),
              'aria-label': 'Solutions processed',
            },
          })
        : null,
      state?.started !== undefined && !running
        ? el('p', {
            role: 'status',
            text:
              state.done +
              ' imported · ' +
              state.skipped +
              ' unchanged · ' +
              state.failed.length +
              ' failed',
          })
        : status === 'idle'
          ? el('p', {
              className: 'hs-muted',
              text: 'Scan accepted HackerRank practice submissions to choose what to import.',
            })
          : null,
      message ? el('p', { className: 'hs-flow-error', role: 'alert', text: message }) : null,
      el(
        'div',
        { className: 'hs-row hs-import-actions' },
        !running && status !== 'scanning' && status !== 'paused'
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
              label: ready ? 'Import selected (' + problems + ')' : 'Resume import',
              variant: 'primary',
              disabled: busy || (ready && !problems),
              onClick: () => {
                if (!ready) void act('IMPORT_START');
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
        scanning || status === 'running' || status === 'paused'
          ? createButton({
              id: 'import-cancel-btn',
              label: scanning ? 'Cancel scan' : 'Cancel import',
              variant: 'ghost',
              disabled: scanning ? false : busy,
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
                disabled:
                  busy ||
                  status !== 'completed' ||
                  !state?.items.some((i) => i.submissionId === item.submissionId),
                onClick: () => void act('IMPORT_RETRY_FAILED', { submissionId: item.submissionId }),
              })
            )
          )
        )
      );
    }
    container.appendChild(panel);
    if (history.length && !scanning && !running) {
      container.appendChild(
        el(
          'details',
          { className: 'hs-import-history' },
          el('summary', { text: 'Recent imports (' + history.length + ')' }),
          el(
            'div',
            { className: 'hs-row-between' },
            createButton({
              label: 'Clear history',
              onClick: () => {
                if (
                  window.confirm(
                    'Clear local import history? GitHub files and duplicate protection will stay intact.'
                  )
                )
                  void storage.remove(['importHistory']).then(refresh);
              },
            })
          ),
          ...history.map((entry) =>
            el(
              'details',
              {},
              el('summary', {
                text:
                  new Date(entry.at).toLocaleString() +
                  ' · ' +
                  entry.mode +
                  ' · ' +
                  entry.done +
                  ' imported · ' +
                  entry.failed +
                  ' failed · ' +
                  entry.status,
              }),
              el('p', {
                text: entry.repo.owner + '/' + entry.repo.name + ' · ' + entry.repo.branch,
              }),
              ...entry.items.map((item) =>
                el(
                  'p',
                  {},
                  item.title +
                    ' · ' +
                    item.language +
                    ' · ' +
                    (item.difficulty ?? 'Unrated') +
                    ' · Solved ' +
                    new Date(item.submitted).toLocaleDateString() +
                    ' · ',
                  item.sha
                    ? el('a', {
                        text:
                          (item.message ?? 'View commit') +
                          ' · ' +
                          new Date(item.at ?? entry.at).toLocaleString(),
                        href:
                          repositoryUrl(entry.repo.owner, entry.repo.name) +
                          '/commit/' +
                          encodeURIComponent(item.sha),
                        target: '_blank',
                        rel: 'noopener noreferrer',
                      })
                    : (item.error ?? (item.at ? 'Unchanged' : 'Not imported'))
                )
              )
            )
          )
        )
      );
    }

    if (confirm && ready && problems) {
      container.appendChild(
        createDialog({
          id: 'import-confirm-dialog',
          title: 'Import accepted solutions?',
          message: `${problems} problems · ${picked.length} solutions · ${selection.mode} → ${repo.owner}/${repo.name} (${repo.branch}). ${repo.private ? 'Private repository.' : 'Public repository. Anyone can see these solutions.'} ${selection.mode !== 'sequential' ? selection.custom : ''}`,
          confirmLabel: 'Start import',
          onConfirm: () => {
            confirm = false;
            void act('IMPORT_START', {
              ids: picked.map((i) => i.submissionId),
              mode: selection.mode,
              scanId: state?.scanId,
              ...(selection.mode !== 'sequential' && selection.custom.trim()
                ? { message: selection.custom.trim() }
                : {}),
            });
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
