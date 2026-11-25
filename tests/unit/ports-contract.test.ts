import { describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Ports
import type {
  AlarmCreateInfo,
  AlarmInfo,
  BadgeColor,
  ClockPort,
  RandomPort,
  StorageChanges,
} from '../../src/shared/ports.ts';

// Real wrappers
import { WebExtStorage } from '../../src/platform/storage.ts';
import { WebExtAlarms } from '../../src/platform/alarms.ts';
import { WebExtNotifications } from '../../src/platform/notifications.ts';
import { WebExtMessaging } from '../../src/platform/messaging.ts';
import { WebExtBadge } from '../../src/platform/badge.ts';
import { SystemClock } from '../../src/platform/clock.ts';
import { SystemRandom } from '../../src/platform/random.ts';
import { WebExtWebRequest } from '../../src/platform/webRequest.ts';

// Fakes
import {
  FakeAlarms,
  FakeBadge,
  FakeClock,
  FakeMessaging,
  FakeNotifications,
  FakeRandom,
  FakeStorage,
  FakeWebRequest,
} from '../fakes/index.ts';

// ============================================================================
// 1. StoragePort Contract Tests
// ============================================================================

describe.each([
  {
    name: 'FakeStorage',
    setup: () => {
      const port = new FakeStorage();
      return {
        port,
        cleanup: () => {},
      };
    },
  },
  {
    name: 'WebExtStorage',
    setup: () => {
      const store = new Map<string, unknown>();
      const listeners = new Set<(changes: any, areaName: string) => void>();

      const browserStub = {
        storage: {
          local: {
            get: vi.fn(async (keys?: any) => {
              const res: Record<string, unknown> = {};
              if (keys === null || keys === undefined) {
                for (const [k, v] of store.entries()) {
                  res[k] = v;
                }
                return res;
              }
              if (typeof keys === 'string') {
                if (store.has(keys)) {
                  res[keys] = store.get(keys);
                }
                return res;
              }
              if (Array.isArray(keys)) {
                for (const k of keys) {
                  if (store.has(k)) {
                    res[k] = store.get(k);
                  }
                }
                return res;
              }
              if (typeof keys === 'object') {
                for (const [k, def] of Object.entries(keys)) {
                  res[k] = store.has(k) ? store.get(k) : def;
                }
                return res;
              }
              return res;
            }),
            set: vi.fn(async (items: Record<string, unknown>) => {
              const changes: Record<string, any> = {};
              for (const [k, v] of Object.entries(items)) {
                changes[k] = { oldValue: store.get(k), newValue: v };
                store.set(k, v);
              }
              if (Object.keys(changes).length > 0) {
                for (const l of listeners) {
                  l(changes, 'local');
                }
              }
            }),
            remove: vi.fn(async (keys: string | string[]) => {
              const list = Array.isArray(keys) ? keys : [keys];
              const changes: Record<string, any> = {};
              for (const k of list) {
                if (store.has(k)) {
                  changes[k] = { oldValue: store.get(k) };
                  store.delete(k);
                }
              }
              if (Object.keys(changes).length > 0) {
                for (const l of listeners) {
                  l(changes, 'local');
                }
              }
            }),
            clear: vi.fn(async () => {
              if (store.size === 0) return;
              const changes: Record<string, any> = {};
              for (const [k, v] of store.entries()) {
                changes[k] = { oldValue: v };
              }
              store.clear();
              for (const l of listeners) {
                l(changes, 'local');
              }
            }),
          },
          onChanged: {
            addListener: vi.fn((fn: any) => listeners.add(fn)),
            removeListener: vi.fn((fn: any) => listeners.delete(fn)),
            hasListener: vi.fn((fn: any) => listeners.has(fn)),
          },
        },
      };

      (globalThis as any).browser = browserStub;
      return {
        port: new WebExtStorage(),
        cleanup: () => {
          delete (globalThis as any).browser;
        },
      };
    },
  },
])('StoragePort Contract: $name', ({ setup }) => {
  it('returns empty object when storage is empty', async () => {
    const { port, cleanup } = setup();
    try {
      const res = await port.get('missing');
      expect(res).toEqual({});
      const all = await port.get();
      expect(all).toEqual({});
    } finally {
      cleanup();
    }
  });

  it('stores and retrieves a single item by key', async () => {
    const { port, cleanup } = setup();
    try {
      await port.set({ token: 'ghp_abc123' });
      const res = await port.get('token');
      expect(res).toEqual({ token: 'ghp_abc123' });
    } finally {
      cleanup();
    }
  });

  it('stores and retrieves multiple items with array query', async () => {
    const { port, cleanup } = setup();
    try {
      await port.set({ a: 1, b: 'two', c: true });
      const res = await port.get(['a', 'c', 'missing']);
      expect(res).toEqual({ a: 1, c: true });
    } finally {
      cleanup();
    }
  });

  it('resolves default values for missing keys when given an object query', async () => {
    const { port, cleanup } = setup();
    try {
      await port.set({ existing: 'val' });
      const res = await port.get({ existing: 'default1', fallback: 'default2' });
      expect(res).toEqual({ existing: 'val', fallback: 'default2' });
    } finally {
      cleanup();
    }
  });

  it('retrieves all stored items when keys is null or undefined', async () => {
    const { port, cleanup } = setup();
    try {
      await port.set({ x: 10, y: 20 });
      expect(await port.get(null)).toEqual({ x: 10, y: 20 });
      expect(await port.get(undefined)).toEqual({ x: 10, y: 20 });
    } finally {
      cleanup();
    }
  });

  it('removes a single key', async () => {
    const { port, cleanup } = setup();
    try {
      await port.set({ keep: 1, drop: 2 });
      await port.remove('drop');
      expect(await port.get()).toEqual({ keep: 1 });
    } finally {
      cleanup();
    }
  });

  it('removes multiple keys via array', async () => {
    const { port, cleanup } = setup();
    try {
      await port.set({ a: 1, b: 2, c: 3 });
      await port.remove(['a', 'c']);
      expect(await port.get()).toEqual({ b: 2 });
    } finally {
      cleanup();
    }
  });

  it('clears all stored items', async () => {
    const { port, cleanup } = setup();
    try {
      await port.set({ a: 1, b: 2 });
      await port.clear();
      expect(await port.get()).toEqual({});
    } finally {
      cleanup();
    }
  });

  it('fires onChanged listener on set with oldValue and newValue', async () => {
    const { port, cleanup } = setup();
    try {
      const changesReceived: StorageChanges[] = [];
      const unlisten = port.onChanged((c) => changesReceived.push(c));

      await port.set({ key1: 'initial' });
      expect(changesReceived.length).toBe(1);
      expect(changesReceived[0]?.key1).toEqual({ oldValue: undefined, newValue: 'initial' });

      await port.set({ key1: 'updated' });
      expect(changesReceived.length).toBe(2);
      expect(changesReceived[1]?.key1).toEqual({ oldValue: 'initial', newValue: 'updated' });

      unlisten();
    } finally {
      cleanup();
    }
  });

  it('fires onChanged listener on remove with oldValue', async () => {
    const { port, cleanup } = setup();
    try {
      await port.set({ item: 'to_delete' });
      const changesReceived: StorageChanges[] = [];
      const unlisten = port.onChanged((c) => changesReceived.push(c));

      await port.remove('item');
      expect(changesReceived.length).toBe(1);
      expect(changesReceived[0]?.item).toEqual({ oldValue: 'to_delete' });

      unlisten();
    } finally {
      cleanup();
    }
  });

  it('fires multiple listeners in order of registration', async () => {
    const { port, cleanup } = setup();
    try {
      const order: number[] = [];
      const un1 = port.onChanged(() => order.push(1));
      const un2 = port.onChanged(() => order.push(2));

      await port.set({ test: true });
      expect(order).toEqual([1, 2]);

      un1();
      un2();
    } finally {
      cleanup();
    }
  });

  it('stops firing listener after unsubscribing', async () => {
    const { port, cleanup } = setup();
    try {
      const calls: StorageChanges[] = [];
      const unlisten = port.onChanged((c) => calls.push(c));

      await port.set({ first: 1 });
      expect(calls.length).toBe(1);

      unlisten();

      await port.set({ second: 2 });
      expect(calls.length).toBe(1);
    } finally {
      cleanup();
    }
  });
});

describe('WebExtStorage Area Isolation Invariants', () => {
  it('does NOT call listeners for onChanged events from areaName "sync" or "managed"', () => {
    let rawListener: ((changes: any, areaName: string) => void) | undefined;

    const browserStub = {
      storage: {
        local: {
          get: vi.fn(),
          set: vi.fn(),
          remove: vi.fn(),
          clear: vi.fn(),
        },
        onChanged: {
          addListener: vi.fn((fn: any) => {
            rawListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    };
    (globalThis as any).browser = browserStub;

    try {
      const storage = new WebExtStorage();
      let listenerCalled = false;
      storage.onChanged(() => {
        listenerCalled = true;
      });

      expect(rawListener).toBeDefined();

      // Fire onChanged with 'sync' - must be ignored
      rawListener!({ key: { newValue: 'val' } }, 'sync');
      expect(listenerCalled).toBe(false);

      // Fire onChanged with 'managed' - must be ignored
      rawListener!({ key: { newValue: 'val' } }, 'managed');
      expect(listenerCalled).toBe(false);

      // Fire onChanged with 'local' - must be delivered
      rawListener!({ key: { newValue: 'val' } }, 'local');
      expect(listenerCalled).toBe(true);
    } finally {
      delete (globalThis as any).browser;
    }
  });
});

// ============================================================================
// 2. AlarmsPort Contract Tests
// ============================================================================

describe.each([
  {
    name: 'FakeAlarms',
    setup: () => {
      const fake = new FakeAlarms();
      return {
        port: fake,
        triggerAlarm: (name: string) => fake.fire(name),
        cleanup: () => {},
      };
    },
  },
  {
    name: 'WebExtAlarms',
    setup: () => {
      const alarms = new Map<string, any>();
      const listeners = new Set<(alarm: any) => void>();

      const browserStub = {
        alarms: {
          create: vi.fn(async (name: string, info: AlarmCreateInfo) => {
            const scheduledTime = info.when ?? Date.now() + (info.delayInMinutes ?? 0) * 60_000;
            alarms.set(name, {
              name,
              scheduledTime,
              periodInMinutes: info.periodInMinutes,
            });
          }),
          get: vi.fn(async (name: string) => alarms.get(name)),
          clear: vi.fn(async (name: string) => alarms.delete(name)),
          onAlarm: {
            addListener: vi.fn((fn: any) => listeners.add(fn)),
            removeListener: vi.fn((fn: any) => listeners.delete(fn)),
          },
        },
      };

      (globalThis as any).browser = browserStub;
      return {
        port: new WebExtAlarms(),
        triggerAlarm: (name: string) => {
          const a = alarms.get(name) ?? { name, scheduledTime: Date.now() };
          for (const l of listeners) l(a);
        },
        cleanup: () => {
          delete (globalThis as any).browser;
        },
      };
    },
  },
])('AlarmsPort Contract: $name', ({ setup }) => {
  it('creates and retrieves an alarm by name', async () => {
    const { port, cleanup } = setup();
    try {
      await port.create('sync-alarm', { delayInMinutes: 15, periodInMinutes: 60 });
      const alarm = await port.get('sync-alarm');
      expect(alarm).toBeDefined();
      expect(alarm?.name).toBe('sync-alarm');
      expect(alarm?.periodInMinutes).toBe(60);
      expect(typeof alarm?.scheduledTime).toBe('number');
    } finally {
      cleanup();
    }
  });

  it('returns undefined for non-existent alarm', async () => {
    const { port, cleanup } = setup();
    try {
      const alarm = await port.get('does-not-exist');
      expect(alarm).toBeUndefined();
    } finally {
      cleanup();
    }
  });

  it('clears an existing alarm and returns true, or false if missing', async () => {
    const { port, cleanup } = setup();
    try {
      await port.create('temp-alarm', { delayInMinutes: 5 });
      const cleared = await port.clear('temp-alarm');
      expect(cleared).toBe(true);
      expect(await port.get('temp-alarm')).toBeUndefined();

      const clearedAgain = await port.clear('temp-alarm');
      expect(clearedAgain).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('registers listener and dispatches fired alarms', async () => {
    const { port, triggerAlarm, cleanup } = setup();
    try {
      const received: AlarmInfo[] = [];
      const unlisten = port.onAlarm((a) => received.push(a));

      await port.create('heartbeat', { when: 1234567890 });
      triggerAlarm('heartbeat');

      expect(received.length).toBe(1);
      expect(received[0]?.name).toBe('heartbeat');

      unlisten();
    } finally {
      cleanup();
    }
  });

  it('unsubscribing removes alarm listener', async () => {
    const { port, triggerAlarm, cleanup } = setup();
    try {
      const received: AlarmInfo[] = [];
      const unlisten = port.onAlarm((a) => received.push(a));

      await port.create('test-alarm', { delayInMinutes: 1 });
      triggerAlarm('test-alarm');
      expect(received.length).toBe(1);

      unlisten();
      triggerAlarm('test-alarm');
      expect(received.length).toBe(1);
    } finally {
      cleanup();
    }
  });
});

// ============================================================================
// 3. NotificationsPort Contract Tests
// ============================================================================

describe.each([
  {
    name: 'FakeNotifications',
    setup: () => {
      const fake = new FakeNotifications();
      return {
        port: fake,
        cleanup: () => {},
      };
    },
  },
  {
    name: 'WebExtNotifications',
    setup: () => {
      const shown = new Map<string, any>();
      const browserStub = {
        notifications: {
          create: vi.fn(async (id: string, options: any) => {
            shown.set(id, options);
            return id;
          }),
          clear: vi.fn(async (id: string) => shown.delete(id)),
        },
      };
      (globalThis as any).browser = browserStub;
      return {
        port: new WebExtNotifications(),
        cleanup: () => {
          delete (globalThis as any).browser;
        },
      };
    },
  },
])('NotificationsPort Contract: $name', ({ setup }) => {
  it('shows a notification and returns its id', async () => {
    const { port, cleanup } = setup();
    try {
      const id = await port.show('sync-success', 'HackerSync', 'Successfully synced problem');
      expect(id).toBe('sync-success');
    } finally {
      cleanup();
    }
  });

  it('clears an existing notification returning true, or false if missing', async () => {
    const { port, cleanup } = setup();
    try {
      await port.show('notice-1', 'Title', 'Message');
      expect(await port.clear('notice-1')).toBe(true);
      expect(await port.clear('notice-1')).toBe(false);
    } finally {
      cleanup();
    }
  });
});

// ============================================================================
// 4. MessagingPort Contract Tests
// ============================================================================

describe.each([
  {
    name: 'FakeMessaging',
    setup: () => {
      const fake = new FakeMessaging();
      return {
        port: fake,
        cleanup: () => {},
      };
    },
  },
  {
    name: 'WebExtMessaging',
    setup: () => {
      const listeners = new Set<(msg: any, sender: any, sendResponse: any) => any>();
      const browserStub = {
        runtime: {
          id: 'browser-sender',
          sendMessage: vi.fn(async (message: any) => {
            let lastRes: any = undefined;
            for (const l of listeners) {
              const res = await l(message, { id: 'browser-sender' }, vi.fn());
              if (res !== undefined) {
                lastRes = res;
              }
            }
            return lastRes;
          }),
          onMessage: {
            addListener: vi.fn((fn: any) => listeners.add(fn)),
            removeListener: vi.fn((fn: any) => listeners.delete(fn)),
          },
        },
      };
      (globalThis as any).browser = browserStub;
      return {
        port: new WebExtMessaging(),
        cleanup: () => {
          delete (globalThis as any).browser;
        },
      };
    },
  },
])('MessagingPort Contract: $name', ({ setup }) => {
  it('sends a message and receives handler response', async () => {
    const { port, cleanup } = setup();
    try {
      const unlisten = port.onMessage(async (msg: any) => {
        if (msg?.type === 'PING') {
          return { type: 'PONG', payload: 'ok' };
        }
        return undefined;
      });

      const response = await port.send<{ type: string; payload: string }>({ type: 'PING' });
      expect(response).toEqual({ type: 'PONG', payload: 'ok' });

      unlisten();
    } finally {
      cleanup();
    }
  });

  it('unsubscribing removes message handler', async () => {
    const { port, cleanup } = setup();
    try {
      let callCount = 0;
      const unlisten = port.onMessage(async () => {
        callCount++;
        return 'acknowledged';
      });

      await port.send({ data: 1 });
      expect(callCount).toBe(1);

      unlisten();
      await port.send({ data: 2 });
      expect(callCount).toBe(1);
    } finally {
      cleanup();
    }
  });
});

describe('WebExtMessaging Sender Validation & Async Handling (QUALITY §4.1)', () => {
  it('foreign sender never reaches the handler', () => {
    const extensionId = 'hackersync@muhammadali.dev';
    let rawListener: ((msg: any, sender: any, sendResponse: any) => any) | undefined;

    const browserStub = {
      runtime: {
        id: extensionId,
        sendMessage: vi.fn(),
        onMessage: {
          addListener: vi.fn((fn: any) => {
            rawListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    };
    (globalThis as any).browser = browserStub;

    try {
      const messaging = new WebExtMessaging();
      let handlerCalled = false;
      messaging.onMessage((_msg, _sender) => {
        handlerCalled = true;
        return 'response';
      });

      expect(rawListener).toBeDefined();

      // Dispatch message from a foreign sender
      const result = rawListener!({ type: 'HELLO' }, { id: 'foreign-extension-id' }, vi.fn());

      expect(handlerCalled).toBe(false);
      expect(result).toBeUndefined();
    } finally {
      delete (globalThis as any).browser;
    }
  });

  it('own-extension sender reaches the handler', async () => {
    const extensionId = 'hackersync@muhammadali.dev';
    let rawListener: ((msg: any, sender: any, sendResponse: any) => any) | undefined;

    const browserStub = {
      runtime: {
        id: extensionId,
        sendMessage: vi.fn(),
        onMessage: {
          addListener: vi.fn((fn: any) => {
            rawListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    };
    (globalThis as any).browser = browserStub;

    try {
      const messaging = new WebExtMessaging();
      let receivedMsg: any = null;
      let receivedSender: any = null;
      messaging.onMessage((msg, sender) => {
        receivedMsg = msg;
        receivedSender = sender;
        return { ok: true };
      });

      expect(rawListener).toBeDefined();

      const result = rawListener!({ action: 'SYNC' }, { id: extensionId }, vi.fn());

      expect(receivedMsg).toEqual({ action: 'SYNC' });
      expect(receivedSender).toEqual({ id: extensionId });
      await expect(result).resolves.toEqual({ ok: true });
    } finally {
      delete (globalThis as any).browser;
    }
  });

  it('async response is returned from promise-based handler', async () => {
    const extensionId = 'hackersync@muhammadali.dev';
    let rawListener: ((msg: any, sender: any, sendResponse: any) => any) | undefined;

    const browserStub = {
      runtime: {
        id: extensionId,
        sendMessage: vi.fn(),
        onMessage: {
          addListener: vi.fn((fn: any) => {
            rawListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    };
    (globalThis as any).browser = browserStub;

    try {
      const messaging = new WebExtMessaging();
      messaging.onMessage(async (msg) => {
        await Promise.resolve();
        return { echoed: msg };
      });

      expect(rawListener).toBeDefined();

      const result = rawListener!({ payload: 123 }, { id: extensionId }, vi.fn());

      expect(result).toBeInstanceOf(Promise);
      await expect(result).resolves.toEqual({ echoed: { payload: 123 } });
    } finally {
      delete (globalThis as any).browser;
    }
  });
});

// ============================================================================
// 5. BadgePort Contract Tests
// ============================================================================

describe.each([
  {
    name: 'FakeBadge',
    setup: () => {
      const fake = new FakeBadge();
      return {
        port: fake,
        cleanup: () => {},
      };
    },
  },
  {
    name: 'WebExtBadge',
    setup: () => {
      const browserStub = {
        browserAction: {
          setBadgeText: vi.fn(async (_details: { text: string | null }) => {}),
          setBadgeBackgroundColor: vi.fn(async (_details: { color: BadgeColor }) => {}),
        },
      };
      (globalThis as any).browser = browserStub;
      return {
        port: new WebExtBadge(),
        cleanup: () => {
          delete (globalThis as any).browser;
        },
      };
    },
  },
])('BadgePort Contract: $name', ({ setup }) => {
  it('sets text and clears with null without throwing', async () => {
    const { port, cleanup } = setup();
    try {
      await expect(port.setText('ERR')).resolves.not.toThrow();
      await expect(port.setText(null)).resolves.not.toThrow();
    } finally {
      cleanup();
    }
  });

  it('sets color with hex string and RGBA array', async () => {
    const { port, cleanup } = setup();
    try {
      await expect(port.setColor('#22c55e')).resolves.not.toThrow();
      await expect(port.setColor([239, 68, 68, 255])).resolves.not.toThrow();
    } finally {
      cleanup();
    }
  });
});

// ============================================================================
// 6. ClockPort Contract Tests
// ============================================================================

describe.each([
  {
    name: 'FakeClock',
    factory: () => new FakeClock(1_700_000_000_000),
  },
  {
    name: 'SystemClock',
    factory: () => new SystemClock(),
  },
])('ClockPort Contract: $name', ({ factory }) => {
  it('returns a positive number timestamp', () => {
    const clock: ClockPort = factory();
    const time = clock.now();
    expect(typeof time).toBe('number');
    expect(time).toBeGreaterThan(0);
  });
});

// ============================================================================
// 7. RandomPort Contract Tests
// ============================================================================

describe.each([
  {
    name: 'FakeRandom',
    factory: () => new FakeRandom(),
  },
  {
    name: 'SystemRandom',
    factory: () => new SystemRandom(),
  },
])('RandomPort Contract: $name', ({ factory }) => {
  it('returns non-empty random identifier string', () => {
    const rng: RandomPort = factory();
    const id = rng.randomId();
    expect(typeof id).toBe('string');
    expect(id.length).toBeGreaterThan(0);
  });

  it('successive calls return different identifiers', () => {
    const rng: RandomPort = factory();
    const id1 = rng.randomId();
    const id2 = rng.randomId();
    expect(id1).not.toBe(id2);
  });
});

// ============================================================================
// 7b. WebRequestPort Contract Tests
// ============================================================================

describe.each([
  {
    name: 'FakeWebRequest',
    setup: () => {
      const fake = new FakeWebRequest();
      return {
        port: fake,
        dispatchBeforeRequest: (url: string, method: string) =>
          fake.triggerBeforeRequest({ requestId: 'req-1', url, method, timeStamp: 1000 }),
        cleanup: () => {},
      };
    },
  },
  {
    name: 'WebExtWebRequest',
    setup: () => {
      const beforeReqListeners = new Set<(details: any) => any>();
      const sendHdrListeners = new Set<(details: any) => any>();
      const rawFilter = {
        ondata: null as any,
        onstop: null as any,
        onerror: null as any,
        write: vi.fn(),
        close: vi.fn(),
        disconnect: vi.fn(),
      };
      const browserStub = {
        webRequest: {
          onBeforeRequest: {
            addListener: vi.fn((cb: any) => beforeReqListeners.add(cb)),
            removeListener: vi.fn((cb: any) => beforeReqListeners.delete(cb)),
          },
          onBeforeSendHeaders: {
            addListener: vi.fn((cb: any) => sendHdrListeners.add(cb)),
            removeListener: vi.fn((cb: any) => sendHdrListeners.delete(cb)),
          },
          filterResponseData: vi.fn(() => rawFilter),
        },
      };
      (globalThis as any).browser = browserStub;
      return {
        port: new WebExtWebRequest(),
        dispatchBeforeRequest: (url: string, method: string) => {
          for (const cb of beforeReqListeners) {
            cb({ requestId: 'req-1', url, method, timeStamp: 1000 });
          }
        },
        cleanup: () => {
          delete (globalThis as any).browser;
        },
      };
    },
  },
])('WebRequestPort Contract: $name', ({ setup }) => {
  it('registers, triggers, unsubscribes listeners and obtains a StreamFilter', () => {
    const { port, dispatchBeforeRequest, cleanup } = setup();
    try {
      const seen: string[] = [];
      const unsub = port.onBeforeRequest(
        ['https://www.hackerrank.com/rest/contests/*/challenges/*/submissions*'],
        (details) => {
          seen.push(`${details.method} ${details.requestId}`);
        },
        true
      );
      const unsubHdr = port.onBeforeSendHeaders(['https://www.hackerrank.com/rest/*'], () => {}, [
        'requestHeaders',
      ]);

      dispatchBeforeRequest(
        'https://www.hackerrank.com/rest/contests/master/challenges/py-hello-world/submissions',
        'POST'
      );
      expect(seen).toEqual(['POST req-1']);

      const filter = port.filterResponseData('req-1');
      expect(filter).not.toBeNull();

      unsub();
      unsubHdr();
      dispatchBeforeRequest(
        'https://www.hackerrank.com/rest/contests/master/challenges/py-hello-world/submissions',
        'POST'
      );
      expect(seen).toHaveLength(1);
    } finally {
      cleanup();
    }
  });
});

// ============================================================================
// 8. Invariants & Security Guardrails
// ============================================================================

describe('Security & Architectural Invariants', () => {
  function getSrcFiles(dir: string): string[] {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...getSrcFiles(fullPath));
      } else if (/\.(ts|tsx|js|jsx|mts|cts)$/.test(entry.name)) {
        files.push(fullPath);
      }
    }
    return files;
  }

  it('INVARIANT: no file in src/ contains storage.sync', () => {
    const srcDir = path.resolve(__dirname, '../../src');
    const files = getSrcFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/storage\.sync/i.test(content)) {
        violations.push(path.relative(srcDir, file));
      }
    }

    expect(violations, `Forbidden 'storage.sync' found in files: ${violations.join(', ')}`).toEqual(
      []
    );
  });

  it('INVARIANT: no production file in src/platform or src/shared contains console.*', () => {
    const targetDirs = [
      path.resolve(__dirname, '../../src/platform'),
      path.resolve(__dirname, '../../src/shared'),
    ];

    const violations: string[] = [];
    for (const dir of targetDirs) {
      const files = getSrcFiles(dir);
      for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        if (/\bconsole\.(log|info|warn|error|debug|trace)\b/.test(content)) {
          violations.push(path.relative(path.resolve(__dirname, '../../src'), file));
        }
      }
    }

    expect(violations, `Forbidden 'console.*' logging found in: ${violations.join(', ')}`).toEqual(
      []
    );
  });

  it('INVARIANT: no file in src/platform uses setTimeout or setInterval', () => {
    const platformDir = path.resolve(__dirname, '../../src/platform');
    const files = getSrcFiles(platformDir);

    const violations: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/\b(setTimeout|setInterval)\b/.test(content)) {
        violations.push(path.relative(platformDir, file));
      }
    }

    expect(
      violations,
      `Forbidden setTimeout/setInterval found in: ${violations.join(', ')}`
    ).toEqual([]);
  });

  it('INVARIANT: background/index.ts imports and registers alarm listener at top level synchronously via alarmsPort', () => {
    const bgPath = path.resolve(__dirname, '../../src/background/index.ts');
    const content = fs.readFileSync(bgPath, 'utf8');

    expect(content).toContain("import { alarmsPort } from '../platform/alarms.ts'");
    expect(content).toContain('alarmsPort.onAlarm(');
    // Asserts no raw browser.alarms call is used directly in background
    expect(content).not.toContain('browser.alarms');
  });
});
