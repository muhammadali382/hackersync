/**
 * src/ui/import/index.ts
 *
 * Bulk Import UI panel (P6-T4):
 * Scan summary -> Confirm dialog -> Progress (Pause/Cancel) -> Results & individual Retry.
 */

import { messagingPort } from '../../platform/messaging.ts';
import type { MessagingPort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { createBanner, createButton, createCard, createDialog } from '../components/primitives.ts';
import { sendBgRequest } from '../hooks/client.ts';

export interface UiBulkImportFailedItem {
  readonly submissionId: number;
  readonly slug: string;
  readonly title: string;
  readonly languageId: string;
  readonly errorCode: string;
  readonly message: string;
}

export interface UiBulkImportState {
  readonly state:
    'idle' | 'scanning' | 'ready' | 'running' | 'paused' | 'completed' | 'cancelled' | 'error';
  readonly cursor: number;
  readonly total: number;
  readonly done: number;
  readonly skipped: number;
  readonly failed: readonly UiBulkImportFailedItem[];
  readonly lastError?: string | undefined;
}

export async function mountBulkImportPanel(
  container: HTMLElement,
  messaging: MessagingPort = messagingPort
): Promise<void> {
  let state: UiBulkImportState = {
    state: 'idle',
    cursor: 0,
    total: 0,
    done: 0,
    skipped: 0,
    failed: [],
  };
  let showConfirmDialog = false;

  async function refresh(): Promise<void> {
    const res = await sendBgRequest<UiBulkImportState>('GET_IMPORT_STATUS', {}, messaging);
    if (res.ok) {
      state = res.data;
    }
  }

  function render(): void {
    clearChildren(container);

    const children: HTMLElement[] = [
      el('p', {
        id: 'import-summary',
        text: `Status: ${state.state} · Imported: ${state.done}/${state.total} · Skipped: ${state.skipped} · Failed: ${state.failed.length}`,
      }),
    ];

    if (state.lastError) {
      children.push(
        createBanner({
          id: 'import-error-banner',
          tone: 'error',
          title: 'Bulk import attention',
          message: state.lastError,
        })
      );
    }

    const controls = el(
      'div',
      { className: 'hs-row' },
      createButton({
        id: 'import-scan-btn',
        label: 'Scan History',
        disabled: state.state === 'scanning' || state.state === 'running',
        onClick: async () => {
          const res = await sendBgRequest<UiBulkImportState>('IMPORT_SCAN', {}, messaging);
          if (res.ok) state = res.data;
          render();
        },
      }),
      createButton({
        id: 'import-start-btn',
        label: state.state === 'paused' ? 'Resume Import' : 'Start Import',
        variant: 'primary',
        disabled: state.state !== 'ready' && state.state !== 'paused' && state.state !== 'error',
        onClick: () => {
          if (state.state === 'paused') {
            void (async () => {
              const res = await sendBgRequest<UiBulkImportState>('IMPORT_START', {}, messaging);
              if (res.ok) state = res.data;
              render();
            })();
            return;
          }
          showConfirmDialog = true;
          render();
        },
      }),
      createButton({
        id: 'import-pause-btn',
        label: 'Pause',
        disabled: state.state !== 'running',
        onClick: async () => {
          const res = await sendBgRequest<UiBulkImportState>('IMPORT_PAUSE', {}, messaging);
          if (res.ok) state = res.data;
          render();
        },
      }),
      createButton({
        id: 'import-cancel-btn',
        label: 'Cancel',
        variant: 'danger',
        disabled: state.state !== 'running' && state.state !== 'paused' && state.state !== 'ready',
        onClick: async () => {
          const res = await sendBgRequest<UiBulkImportState>('IMPORT_CANCEL', {}, messaging);
          if (res.ok) state = res.data;
          render();
        },
      })
    );
    children.push(controls);

    if (state.failed.length > 0) {
      const failList = el('ul', { id: 'import-failed-list', className: 'hs-stack' });
      for (const f of state.failed) {
        failList.appendChild(
          el(
            'li',
            { className: 'hs-row-between' },
            el('span', { text: `${f.title} (${f.languageId}) — ${f.errorCode}` }),
            createButton({
              id: `import-retry-${f.submissionId}`,
              label: 'Retry',
              onClick: async () => {
                const res = await sendBgRequest<UiBulkImportState>(
                  'IMPORT_RETRY_FAILED',
                  { submissionId: f.submissionId },
                  messaging
                );
                if (res.ok) state = res.data;
                render();
              },
            })
          )
        );
      }
      children.push(failList);
    }

    if (showConfirmDialog) {
      children.push(
        createDialog({
          id: 'import-confirm-dialog',
          title: 'Start bulk import?',
          message: `This will import ${state.total} accepted solution(s) in batches of up to 25 problems per commit.`,
          confirmLabel: 'Start Import',
          onConfirm: () => {
            showConfirmDialog = false;
            void (async () => {
              const res = await sendBgRequest<UiBulkImportState>('IMPORT_START', {}, messaging);
              if (res.ok) state = res.data;
              render();
            })();
          },
          onCancel: () => {
            showConfirmDialog = false;
            render();
          },
        })
      );
    }

    container.appendChild(createCard('Bulk Import Past Solutions', ...children));
  }

  await refresh();
  render();
}
