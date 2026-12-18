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

  it('advances automatically only after the GitHub identity is verified', async () => {
    vi.useFakeTimers();
    try {
      const storage = new FakeStorage();
      let status = 'idle';
      let verified = false;
      const messaging = createMockMessaging((type) => {
        switch (type) {
          case 'GET_AUTH_STATUS':
            return {
              ok: true,
              data: {
                authenticated: status === 'success',
                verified,
                username: verified ? 'octocat' : null,
              },
            };
          case 'GET_SETTINGS':
            return { ok: true, data: defaultSettings() };
          case 'GITHUB_LOGIN_START':
            status = 'pending';
            return { ok: true, data: { status, displayCode: 'ABCD-1234' } };
          case 'GITHUB_LOGIN_STATUS':
            return {
              ok: true,
              data: { status, displayCode: status === 'pending' ? 'ABCD-1234' : undefined },
            };
          case 'LIST_REPOS':
            return { ok: true, data: { repos: [] } };
        }
        throw new Error(type);
      });
      const root = new FakeDomElement('div');
      await initOnboarding(root as unknown as HTMLElement, messaging, storage);
      root.findById('onboarding-next-welcome')?.click();
      await vi.advanceTimersByTimeAsync(0);
      root.findById('onboarding-start-login')?.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(root.findById('onboarding-user-code')?.textContent).toBe('ABCD-1234');

      status = 'success';
      await vi.advanceTimersByTimeAsync(1500);
      expect(root.findById('onboarding-repo-select')).toBeNull();

      verified = true;
      await vi.advanceTimersByTimeAsync(1500);
      expect(root.findById('onboarding-repo-select')?.value).toBe('');
      expect((await storage.get('onboardingStep'))['onboardingStep']).toBe(2);
      expect(root.findById('onboarding-poll-login')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])(
    'keeps visibility private=%s and retries only selection after a create',
    async (isPrivate) => {
      const storage = new FakeStorage();
      await storage.set({ onboardingStep: 2 });
      let settings = defaultSettings();
      let selectAttempts = 0;
      const repo = {
        id: 1,
        owner: 'octocat',
        name: 'sandbox',
        fullName: 'octocat/sandbox',
        private: isPrivate,
        defaultBranch: 'main',
        canPush: true,
      };
      const messaging = createMockMessaging((type) => {
        switch (type) {
          case 'GET_AUTH_STATUS':
            return { ok: true, data: { authenticated: true, verified: true, username: 'octocat' } };
          case 'GET_SETTINGS':
            return { ok: true, data: settings };
          case 'LIST_REPOS':
            return { ok: true, data: { repos: [repo] } };
          case 'CREATE_REPO':
            return { ok: true, data: { ok: true, repo } };
          case 'SELECT_REPO':
            selectAttempts += 1;
            if (selectAttempts === 1)
              return { ok: false, error: { code: 'VALIDATION_FAILED', message: 'Try again' } };
            settings = {
              ...settings,
              repo: {
                owner: repo.owner,
                name: repo.name,
                private: repo.private,
                branch: repo.defaultBranch,
              },
            };
            return { ok: true, data: { ok: true } };
        }
        throw new Error(type);
      });

      const root = new FakeDomElement('div');
      await initOnboarding(root as unknown as HTMLElement, messaging, storage);
      expect(root.findById('onboarding-repo-select')?.value).toBe('');
      expect(root.findById('onboarding-select-repo')?.disabled).toBe(true);
      const name = root.findById('onboarding-new-repo-name')!;
      expect(name.value).toBe('');
      name.value = repo.name;
      name.dispatchEvent('input');
      if (!isPrivate) {
        const visibility = root.findById('onboarding-visibility')!;
        visibility.value = 'public';
        visibility.dispatchEvent('change');
        expect(root.findById('onboarding-create-repo')?.disabled).toBe(true);
        const checkbox = root.findById('onboarding-public-ack')!;
        checkbox.checked = true;
        checkbox.dispatchEvent('change');
        expect(root.findById('onboarding-visibility')?.value).toBe('public');
        expect(root.findById('onboarding-new-repo-name')?.value).toBe(repo.name);
      }

      root.findById('onboarding-create-repo')?.click();
      await flushAsync();
      expect(root.findById('onboarding-create-error')?.textContent).toContain('Try again');
      expect((await storage.get('onboardingComplete'))['onboardingComplete']).toBeUndefined();
      root.findById('onboarding-create-repo')?.click();
      await flushAsync();
      expect((await storage.get('onboardingComplete'))['onboardingComplete']).toBe(true);
      expect(messaging.send).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'CREATE_REPO',
          payload: { name: 'sandbox', private: isPrivate },
        })
      );
      expect(
        vi
          .mocked(messaging.send)
          .mock.calls.filter(
            ([message]) =>
              typeof message === 'object' &&
              message !== null &&
              'type' in message &&
              message.type === 'CREATE_REPO'
          )
      ).toHaveLength(1);
      expect(messaging.send).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'SELECT_REPO',
          payload: { owner: 'octocat', name: 'sandbox', expectedPrivate: isPrivate },
        })
      );
      expect(root.findById('onboarding-path-preview')).toBeNull();
      const reopened = new FakeDomElement('div');
      await initOnboarding(reopened as unknown as HTMLElement, messaging, storage);
      expect(reopened.findById('onboarding-repo-select')).toBeNull();
      expect(
        reopened.findAll((element) => element.href === 'https://www.hackerrank.com/dashboard')
      ).toHaveLength(1);
    }
  );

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
