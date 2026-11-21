/**
 * src/ui/popup/index.ts
 *
 * Minimal popup placeholder for Phase 1.
 * Connects to background script via platform messaging port,
 * verifies connectivity with PING and GET_STATUS, and displays status.
 */

import { messagingPort } from '../../platform/messaging.ts';
import type { PingResponseData, ResponseMessage } from '../../shared/messages.ts';
import type { MessagingPort } from '../../shared/ports.ts';

export async function initPopup(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort
): Promise<void> {
  const container = document.createElement('div');
  container.id = 'popup-container';

  const heading = document.createElement('h1');
  heading.textContent = 'HackerSync';
  container.appendChild(heading);

  const statusEl = document.createElement('p');
  statusEl.id = 'popup-status';
  statusEl.textContent = 'Connecting to background...';
  container.appendChild(statusEl);

  root.appendChild(container);

  try {
    const pingId = `popup-ping-${Date.now()}`;
    const pingResponse = await messaging.send<ResponseMessage>({
      v: 1,
      id: pingId,
      type: 'PING',
      payload: {},
    });

    if (!pingResponse || !pingResponse.ok) {
      const code = pingResponse?.error?.code ?? 'UNKNOWN_ERROR';
      statusEl.textContent = `Background: error (${code})`;
      return;
    }

    const statusId = `popup-status-${Date.now()}`;
    const statusResponse = await messaging.send<ResponseMessage>({
      v: 1,
      id: statusId,
      type: 'GET_STATUS',
      payload: {},
    });

    if (!statusResponse || !statusResponse.ok) {
      const code = statusResponse?.error?.code ?? 'UNKNOWN_ERROR';
      statusEl.textContent = `Background: error (${code})`;
      return;
    }

    const version = (pingResponse.data as PingResponseData).version;
    statusEl.textContent = `Background: ok, v${version}`;
  } catch (caught) {
    const msg = caught instanceof Error ? caught.message : String(caught);
    statusEl.textContent = `Background: error (${msg})`;
  }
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
