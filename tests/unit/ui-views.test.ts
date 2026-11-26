import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TOAST_HOST_ID, dismissInPageToast, showInPageToast } from '../../src/content/toast.js';
import { defaultSettings } from '../../src/shared/domain.js';
import type { MessagingPort } from '../../src/shared/ports.js';
import { initOnboarding } from '../../src/ui/onboarding/index.js';
import { initOptions } from '../../src/ui/options/index.js';
import { initPopup } from '../../src/ui/popup/index.js';
import { FakeStorage } from '../fakes/index.js';
import { FakeDomElement, installFakeDocument } from './dom-shim.js';

async function flushAsync(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}
function createMockMessaging(
  handler: (type: string, payload: Record<string, unknown>) => unknown
): MessagingPort {
  return {
    send: vi.fn(async (msg: unknown) => {
      const m = msg as { type: string; payload: Record<string, unknown> };
      return handler(m.type, m.payload) as never;
    }),
    onMessage: vi.fn(() => () => {}),
  };
}

describe('UI Views & Shadow DOM Toast (P5-T3..T6, P5-T8)', () => {
  let env: ReturnType<typeof installFakeDocument>;

  beforeEach(() => {
    env = installFakeDocument();
  });

  afterEach(() => {
    env.cleanup();
  });

  it('Popup renders connected idle state, last-5 history, and toggles pause', async () => {
    const storage = new FakeStorage();
    await storage.set({
      history: [
        {
          id: 'h1',
          submissionId: '1',
          slug: 'two-sum',
          title: 'Two Sum',
          languageLabel: 'Python 3',
          status: 'synced',
          commitUrl: 'https://github.com/octocat/repo/commit/abc',
          at: 1000,
        },
      ],
    });

    const settings = {
      ...defaultSettings(),
      repo: { owner: 'octocat', name: 'repo', branch: 'main', private: true },
    };

    const messaging = createMockMessaging((type, payload) => {
      if (type === 'PING') return { ok: true, data: { pong: true, time: 1, version: '0.1.0' } };
      if (type === 'GET_STATUS')
        return {
          ok: true,
          data: { state: 'idle', activeJobCount: 0, paused: false, version: '0.1.0' },
        };
      if (type === 'GET_AUTH_STATUS')
        return { ok: true, data: { authenticated: true, verified: true, username: 'octocat' } };
      if (type === 'GET_SETTINGS') return { ok: true, data: settings };
      if (type === 'UPDATE_SETTINGS') return { ok: true, data: { ...settings, ...payload } };
      return { ok: false, error: { code: 'BAD_REQUEST', message: 'unknown' } };
    });

    const root = new FakeDomElement('div');
    await initPopup(root as unknown as HTMLElement, messaging, storage);

    expect(root.findById('popup-status')?.textContent).toBe('Background: ok, v0.1.0');
    const historyList = root.findById('popup-history-list');
    expect(historyList?.children).toHaveLength(1);

    const pauseBtn = root.findById('popup-pause-toggle');
    expect(pauseBtn?.textContent).toBe('Pause Sync');
    pauseBtn?.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(messaging.send).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'UPDATE_SETTINGS', payload: { paused: true } })
    );
  });

  it('Onboarding walks through Welcome -> GitHub Device Flow -> Repo -> Preview and persists step', async () => {
    const storage = new FakeStorage();
    let authed = false;
    let settings = defaultSettings();

    const messaging = createMockMessaging((type, payload) => {
      if (type === 'GET_AUTH_STATUS') {
        return { ok: true, data: { authenticated: authed, verified: authed, username: 'octocat' } };
      }
      if (type === 'GET_SETTINGS') {
        return { ok: true, data: settings };
      }
      if (type === 'GITHUB_LOGIN_START') {
        return {
          ok: true,
          data: {
            status: 'polling',
            displayCode: 'ABCD-1234',
            verificationUri: 'https://github.com/login/device',
          },
        };
      }
      if (type === 'GITHUB_LOGIN_STATUS') {
        authed = true;
        return { ok: true, data: { status: 'success', username: 'octocat' } };
      }
      if (type === 'LIST_REPOS') {
        return {
          ok: true,
          data: {
            repos: [
              {
                owner: 'octocat',
                name: 'hr-solutions',
                fullName: 'octocat/hr-solutions',
                private: true,
                defaultBranch: 'main',
                canPush: true,
              },
            ],
          },
        };
      }
      if (type === 'SELECT_REPO') {
        settings = {
          ...settings,
          repo: {
            owner: String(payload['owner']),
            name: String(payload['name']),
            branch: 'main',
            private: true,
          },
        };
        return { ok: true, data: { ok: true } };
      }
      if (type === 'UPDATE_SETTINGS') {
        settings = { ...settings, ...payload };
        return { ok: true, data: settings };
      }
      return { ok: false, error: { code: 'BAD_REQUEST', message: 'unknown' } };
    });

    const root = new FakeDomElement('div');
    await initOnboarding(root as unknown as HTMLElement, messaging, storage);

    // Step 1 -> Step 2
    root.findById('onboarding-next-welcome')?.click();
    await flushAsync();
    expect((await storage.get(['onboardingStep']))['onboardingStep']).toBe(1);

    // Start Device Flow & Poll
    root.findById('onboarding-start-login')?.click();
    await flushAsync();
    expect(root.findById('onboarding-user-code')?.textContent).toBe('ABCD-1234');

    root.findById('onboarding-poll-login')?.click();
    await flushAsync();

    // Next to Repo step
    root.findById('onboarding-next-github')?.click();
    await flushAsync();
    expect((await storage.get(['onboardingStep']))['onboardingStep']).toBe(2);

    // Select repo & advance to Preview
    root.findById('onboarding-select-repo')?.click();
    await flushAsync();
    root.findById('onboarding-next-repo')?.click();
    await flushAsync();
    expect(root.findById('onboarding-path-preview')?.textContent).toContain('two-sum/Solution.py');
  });

  it('Options validates nameDir, updates live template preview, and confirms Reset Data', async () => {
    const storage = new FakeStorage();
    let settings = defaultSettings();

    const messaging = createMockMessaging((type, payload) => {
      if (type === 'GET_SETTINGS') return { ok: true, data: settings };
      if (type === 'GET_AUTH_STATUS')
        return { ok: true, data: { authenticated: true, verified: true, username: 'octocat' } };
      if (type === 'UPDATE_SETTINGS') {
        settings = { ...settings, ...payload };
        return { ok: true, data: settings };
      }
      if (type === 'GITHUB_LOGOUT') return { ok: true, data: { ok: true } };
      return { ok: false, error: { code: 'BAD_REQUEST', message: 'unknown' } };
    });

    const root = new FakeDomElement('div');
    await initOptions(root as unknown as HTMLElement, messaging, storage);

    // Invalid nameDir rejected client-side
    const nameDirInput = root.findById('options-namedir')!;
    nameDirInput.value = '../bad';
    root.findById('options-save')?.click();
    await flushAsync();
    const noticeText =
      root
        .findById('options-notice')
        ?.children.map((c) => c.textContent)
        .join(' ') ?? '';
    expect(noticeText).toContain('Invalid nameDir');

    // Reset dialog opens and clears storage on confirm
    await storage.set({ customKey: 'val' });
    root.findById('options-reset-data')?.click();
    expect(root.findById('options-reset-dialog')).not.toBeNull();
    root.findById('options-reset-dialog-confirm')?.click();
    await flushAsync();
    expect((await storage.get(['customKey']))['customKey']).toBeUndefined();
  });

  it('Shadow DOM Toast renders safely via textContent and never steals focus', () => {
    const shown = showInPageToast(
      {
        title: 'Synced <script>alert(1)</script>',
        detail: 'Two Sum [Python 3]',
        tone: 'success',
      },
      0
    );
    expect(shown).toBe(true);
    expect(env.focusCalls).toBe(0);

    const host = env.body.findById(TOAST_HOST_ID);
    expect(host).not.toBeNull();
    expect(host?.getAttribute('tabindex')).toBe('-1');
    const region = host?.shadowRoot?.getElementById('hs-toast-region');
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(region?.children[0]?.children[0]?.textContent).toBe('Synced <script>alert(1)</script>');

    dismissInPageToast();
    expect(region?.children).toHaveLength(0);
  });
});
