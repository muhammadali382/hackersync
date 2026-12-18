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

  it('Popup shows latest activity and toggles automatic sync', async () => {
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
    expect(pauseBtn?.getAttribute('aria-checked')).toBe('true');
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
      await initOnboarding(root as unknown as HTMLElement, messaging, storage, {
        authenticate: true,
      });
      expect(root.findById('onboarding-user-code')?.textContent).toBe('ABCD-1234');

      status = 'success';
      await vi.advanceTimersByTimeAsync(1500);
      expect(root.findById('onboarding-repo-mode')).toBeNull();

      verified = true;
      await vi.advanceTimersByTimeAsync(1500);
      expect(root.findById('onboarding-repo-mode')?.value).toBe('');
      expect(root.findById('onboarding-user-code')).toBeNull();
      expect(messaging.send).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'LIST_REPOS' })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])(
    'keeps visibility private=%s and retries only selection after a create',
    async (isPrivate) => {
      const storage = new FakeStorage();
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
            return { ok: true, data: { ok: true, repo } };
        }
        throw new Error(type);
      });

      const root = new FakeDomElement('div');
      await initOnboarding(root as unknown as HTMLElement, messaging, storage);
      const mode = root.findById('onboarding-repo-mode')!;
      expect(mode.value).toBe('');
      expect(root.findById('onboarding-select-repo')?.disabled).toBe(true);
      mode.value = 'create';
      mode.dispatchEvent('change');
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

      function submit(): void {
        root
          .findAll((element) => element.tagName === 'FORM')[0]
          ?.dispatchEvent('submit', { preventDefault: vi.fn() });
      }
      submit();
      await flushAsync();
      expect(root.findById('onboarding-error')?.textContent).toContain('Try again');
      expect(root.findById('onboarding-sync-count')).toBeNull();
      submit();
      await flushAsync();
      expect(root.findById('onboarding-sync-count')?.textContent).toBe('0');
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

  it('links only an explicitly chosen writable repository', async () => {
    const storage = new FakeStorage();
    const repo = {
      id: 1,
      owner: 'octocat',
      name: 'practice',
      fullName: 'octocat/practice',
      private: true,
      defaultBranch: 'main',
      canPush: true,
    };
    const messaging = createMockMessaging((type) => {
      if (type === 'GET_AUTH_STATUS')
        return { ok: true, data: { authenticated: true, verified: true, username: 'octocat' } };
      if (type === 'GET_SETTINGS') return { ok: true, data: defaultSettings() };
      if (type === 'LIST_REPOS')
        return {
          ok: true,
          data: {
            repos: [
              repo,
              { ...repo, name: 'read-only', fullName: 'octocat/read-only', canPush: false },
            ],
          },
        };
      if (type === 'SELECT_REPO') return { ok: true, data: { ok: true, repo } };
      throw new Error(type);
    });
    const root = new FakeDomElement('div');
    await initOnboarding(root as unknown as HTMLElement, messaging, storage);
    const mode = root.findById('onboarding-repo-mode')!;
    mode.value = 'existing';
    mode.dispatchEvent('change');
    await flushAsync();
    const choices = root.findById('onboarding-repo-select')!;
    expect(choices.value).toBe('');
    expect(choices.children.map((option) => option.value)).toEqual(['', 'octocat/practice']);
    expect(root.findById('onboarding-select-repo')?.disabled).toBe(true);
    choices.value = 'octocat/practice';
    choices.dispatchEvent('change');
    root
      .findAll((element) => element.tagName === 'FORM')[0]
      ?.dispatchEvent('submit', { preventDefault: vi.fn() });
    await flushAsync();
    expect(messaging.send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'SELECT_REPO',
        payload: { owner: 'octocat', name: 'practice', expectedPrivate: true },
      })
    );
    expect(root.findById('onboarding-sync-count')?.textContent).toBe('0');
  });

  it('opens the GitHub connection page directly from the signed-out popup', async () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open, addEventListener: vi.fn() });
    try {
      const messaging = createMockMessaging((type) => {
        if (type === 'PING') return { ok: true, data: { version: '0.1.0' } };
        if (type === 'GET_AUTH_STATUS')
          return { ok: true, data: { authenticated: false, verified: false } };
        if (type === 'GET_SETTINGS') return { ok: true, data: defaultSettings() };
        return { ok: true, data: { activeJobCount: 0 } };
      });
      const root = new FakeDomElement('div');
      await initPopup(root as unknown as HTMLElement, messaging, new FakeStorage());
      root.findById('popup-authenticate')?.click();
      expect(open).toHaveBeenCalledWith(
        'onboarding.html?authenticate=1',
        '_blank',
        'noopener,noreferrer'
      );
      expect(root.findById('popup-pause-toggle')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('counts problems rather than languages and keeps GitHub connected when unlinking', async () => {
    const storage = new FakeStorage();
    const solve = {
      hash: 'hash',
      commitSha: 'commit',
      commitUrl: 'https://github.com/octocat/sandbox',
      at: 10,
    };
    await storage.set({
      synced: {
        slugFolders: {},
        solves: {
          'one::py': { ...solve, path: 'one/Solution.py', difficulty: 'easy' },
          'one::js': { ...solve, path: 'one/Solution.js' },
          'two::py': { ...solve, path: 'two/Solution.py' },
        },
      },
    });
    const messaging = createMockMessaging((type) => {
      if (type === 'GET_AUTH_STATUS')
        return { ok: true, data: { authenticated: true, verified: true, username: 'octocat' } };
      if (type === 'GET_SETTINGS')
        return {
          ok: true,
          data: {
            ...defaultSettings(),
            repo: { owner: 'octocat', name: 'sandbox', branch: 'main', private: true },
          },
        };
      if (type === 'UNLINK_REPO') return { ok: true, data: { ok: true } };
      throw new Error(type);
    });
    const root = new FakeDomElement('div');
    await initOnboarding(root as unknown as HTMLElement, messaging, storage);
    expect(root.findById('onboarding-sync-count')?.textContent).toBe('2');
    expect(
      root.findAll((element) => element.tagName === 'DT').map((element) => element.textContent)
    ).toEqual(['Problems synced', 'Easy', 'Medium', 'Hard', 'Unrated']);
    root.findById('onboarding-unlink')?.click();
    expect(messaging.send).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'UNLINK_REPO' })
    );
    root.findById('onboarding-confirm-unlink')?.click();
    await flushAsync();
    expect(root.findById('onboarding-repo-mode')?.value).toBe('');
    expect(root.findById('onboarding-sync-count')).toBeNull();
    expect(messaging.send).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'GITHUB_LOGOUT' })
    );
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
      if (type === 'GITHUB_LOGOUT' || type === 'IMPORT_CANCEL')
        return { ok: true, data: { ok: true } };
      return { ok: false, error: { code: 'BAD_REQUEST', message: 'unknown' } };
    });

    const root = new FakeDomElement('div');
    await initOptions(root as unknown as HTMLElement, messaging, storage);

    expect(root.findById('options-account-summary')?.textContent).toBe('@octocat');
    root.findById('options-nav-sync')?.click();
    const template = root.findById('options-commit-template')!;
    template.value = '{action} {slug}';
    template.dispatchEvent('input');
    expect(root.findById('options-template-preview')?.textContent).toBe('Add two-sum');
    expect(root.findById('options-template-update-preview')?.textContent).toBe('Update two-sum');

    const nameDirInput = root.findById('options-namedir')!;
    nameDirInput.value = '../bad';
    root.findById('options-save')?.click();
    await flushAsync();
    expect(root.findById('options-notice')?.textContent).toContain('two lowercase folder segments');

    const validFolderInput = root.findById('options-namedir')!;
    validFolderInput.value = 'practice/arrays';
    root.findById('options-save')?.click();
    await flushAsync();
    expect(settings.nameDir).toBe('practice/arrays');
    expect(settings.commitTemplate).toBe('{action} {slug}');

    root.findById('options-nav-theme')?.click();
    expect(root.findById('theme-lilac')?.getAttribute('aria-pressed')).toBe('true');
    root.findById('theme-mint')?.click();
    await flushAsync();
    expect(settings.theme).toBe('mint');
    expect(root.findById('theme-mint')?.getAttribute('aria-pressed')).toBe('true');

    // Reset dialog opens and clears storage on confirm
    await storage.set({ customKey: 'val' });
    root.findById('options-nav-advanced')?.click();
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
