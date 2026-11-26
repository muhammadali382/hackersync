import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initPopup } from '../../src/ui/popup/index.ts';
import type { ResponseMessage } from '../../src/shared/messages.ts';
import type { MessagingPort } from '../../src/shared/ports.ts';

interface MockElement {
  id: string;
  tagName: string;
  textContent: string;
  children: MockElement[];
  appendChild: (child: MockElement) => void;
}

function createMockElement(tagName: string): MockElement {
  const el: MockElement = {
    id: '',
    tagName: tagName.toUpperCase(),
    textContent: '',
    children: [],
    appendChild(child: MockElement) {
      el.children.push(child);
    },
  };
  return el;
}

describe('Popup UI placeholder (P1-T7)', () => {
  let originalDocument: unknown;

  beforeEach(() => {
    originalDocument = (globalThis as Record<string, unknown>).document;

    (globalThis as Record<string, unknown>).document = {
      createElement: (tagName: string) => createMockElement(tagName),
      getElementById: () => null,
      body: createMockElement('body'),
      readyState: 'complete',
      addEventListener: vi.fn(),
    };
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).document = originalDocument;
    vi.restoreAllMocks();
  });

  it('renders "Background: ok, v0.1.0" when background responds successfully to PING and GET_STATUS', async () => {
    const send = vi.fn().mockImplementation(async (msg: { type: string }) => {
      if (msg.type === 'PING') {
        const res: ResponseMessage = {
          ok: true,
          data: { pong: true, time: 1000, version: '0.1.0' },
        };
        return res;
      }
      if (msg.type === 'GET_STATUS') {
        const res: ResponseMessage = {
          ok: true,
          data: { state: 'idle', activeJobCount: 0, paused: false, version: '0.1.0' },
        };
        return res;
      }
      if (msg.type === 'GET_AUTH_STATUS') {
        const res: ResponseMessage = {
          ok: true,
          data: { connected: false, verified: false },
        };
        return res;
      }
      if (msg.type === 'GET_SETTINGS') {
        const res: ResponseMessage = {
          ok: true,
          data: {
            nameDir: '',
            commitTemplate: 'Add: {title} [{language}]',
            includeReadme: true,
            includeStatement: 'auto',
            assessmentGuard: true,
            paused: false,
            skipLanguages: [],
          },
        };
        return res;
      }
      return { ok: false, error: { code: 'UNKNOWN', message: 'unexpected' } };
    });

    const mockMessaging: MessagingPort = {
      send,
      onMessage: vi.fn(() => () => {}),
    };

    const root = createMockElement('div');
    await initPopup(root as unknown as HTMLElement, mockMessaging);

    expect(send).toHaveBeenCalledTimes(4);
    expect(send).toHaveBeenNthCalledWith(1, expect.objectContaining({ v: 1, type: 'PING' }));
    expect(send).toHaveBeenNthCalledWith(2, expect.objectContaining({ v: 1, type: 'GET_STATUS' }));

    const container = root.children[0];
    expect(container).toBeDefined();
    if (!container) {
      throw new Error('container missing');
    }
    const statusEl = container.children.find((c) => c.id === 'popup-status');
    expect(statusEl).toBeDefined();
    expect(statusEl?.textContent).toBe('Background: ok, v0.1.0');
  });

  it('renders error code when background returns error response', async () => {
    const send = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Daemon is sleeping' },
    });

    const mockMessaging: MessagingPort = {
      send,
      onMessage: vi.fn(() => () => {}),
    };

    const root = createMockElement('div');
    await initPopup(root as unknown as HTMLElement, mockMessaging);

    const container = root.children[0];
    expect(container).toBeDefined();
    if (!container) {
      throw new Error('container missing');
    }
    const statusEl = container.children.find((c) => c.id === 'popup-status');
    expect(statusEl?.textContent).toBe('Background: error (SERVICE_UNAVAILABLE)');
  });

  it('renders error message when messaging.send throws an exception', async () => {
    const send = vi.fn().mockRejectedValue(new Error('Extension context invalidated'));

    const mockMessaging: MessagingPort = {
      send,
      onMessage: vi.fn(() => () => {}),
    };

    const root = createMockElement('div');
    await initPopup(root as unknown as HTMLElement, mockMessaging);

    const container = root.children[0];
    expect(container).toBeDefined();
    if (!container) {
      throw new Error('container missing');
    }
    const statusEl = container.children.find((c) => c.id === 'popup-status');
    expect(statusEl?.textContent).toBe('Background: error (Extension context invalidated)');
  });
});
