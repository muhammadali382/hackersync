import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TOAST_HOST_ID, dismissInPageToast, showInPageToast } from '../../src/content/toast.js';
import { defaultSettings, type Theme } from '../../src/shared/domain.js';
import type { MessagingPort } from '../../src/shared/ports.js';
import { openGitHubDeviceTab } from '../../src/platform/github-tab.js';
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

describe('UI Views & Shadow DOM Toast', () => {
  let env: ReturnType<typeof installFakeDocument>;

  beforeEach(() => {
    env = installFakeDocument();
  });

  afterEach(() => {
    env.cleanup();
  });

  const layoutOrders = [
    ['lilac', ['account', 'repository', 'activity']],
    ['mint', ['repository', 'auto', 'activity']],
    ['apricot', ['repository', 'activity']],
    ['cobalt', ['status-card', 'repository', 'auto', 'activity']],
  ] as const;

  it.each(layoutOrders)(
    'renders the %s panel order and keeps the dashboard and settings links',
    async (theme, order) => {
      const storage = new FakeStorage();
      const solve = {
        hash: 'hash',
        commitSha: 'commit',
        commitUrl: 'https://github.com/octocat/repo',
        at: 1000,
      };
      await storage.set({
        synced: {
          slugFolders: {},
          solves: {
            'two-sum::py': { ...solve, path: 'two-sum/Solution.py', difficulty: 'easy' },
            'two-sum::js': { ...solve, path: 'two-sum/Solution.js' },
            'arrays::py': { ...solve, path: 'arrays/Solution.py', difficulty: 'medium' },
          },
        },
        history: [
          {
            id: 'h1',
            submissionId: '1',
            slug: 'two-sum',
            title: 'Two Sum',
            languageLabel: 'Python 3',
            status: 'synced',
            commitUrl: 'https://github.com/octocat/repo/commit/abc',
            acceptedAt: 500,
            at: 1000,
          },
        ],
      });

      const settings = {
        ...defaultSettings(),
        theme,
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
      expect(root.findById('popup-sync-count')?.textContent).toBe('2');
      const [layout] = root.findAll((element) => element.getAttribute('data-layout') === theme);
      expect(layout?.children.map((child) => child.className.split(' ')[1])).toEqual(
        order.map((part) => 'hs-popup-' + part)
      );
      expect(layout?.findAll((element) => element.textContent === 'Two Sum')).toHaveLength(1);
      const events = root.findAll((element) => element.className === 'hs-popup-event');
      expect(events).toHaveLength(theme === 'apricot' ? 2 : 0);
      if (theme === 'apricot') {
        expect(events[0]?.children[0]?.textContent).toBe('Solution accepted');
        expect(events[1]?.getAttribute('data-pushed')).toBe('true');
        expect(events[1]?.children[0]?.textContent).toBe('Pushed to GitHub');
      }
      if (theme === 'lilac') {
        expect(root.findAll((element) => element.textContent === 'Synced to GitHub')).toHaveLength(
          1
        );
      }
      if (theme === 'cobalt') {
        expect(
          root.findAll((element) => element.className.includes('hs-popup-status-card--success'))
        ).toHaveLength(1);
      }
      expect(root.findById('popup-pause-toggle')).toBeNull();
      const links = root.findAll((element) => element.tagName === 'A');
      expect(
        links.filter(({ href }) => href.split('#')[0]?.endsWith('.html')).map(({ href }) => href)
      ).toEqual([
        'onboarding.html',
        'options.html',
        ...(theme === 'mint' || theme === 'cobalt' ? ['options.html#behavior'] : []),
      ]);
      expect(links.find(({ href }) => href === 'onboarding.html')?.getAttribute('aria-label')).toBe(
        'Open HackerSync dashboard'
      );
      expect(links.find(({ href }) => href === 'options.html')?.getAttribute('aria-label')).toBe(
        'Settings'
      );
      expect(links.find(({ textContent }) => textContent === 'GitHub')?.href).toMatch(
        /^https:\/\/github\.com\//
      );
      expect(links.find(({ textContent }) => textContent === 'LinkedIn')?.href).toMatch(
        /^https:\/\/www\.linkedin\.com\/in\//
      );
      expect(links.find(({ textContent }) => textContent === 'Email')?.href).toMatch(/^mailto:/);
    }
  );

  const statusCases = [
    {
      theme: 'apricot',
      pending: 0,
      paused: false,
      failure: false,
      latest: 'synced',
      label: 'Pushed to GitHub',
    },
    {
      theme: 'cobalt',
      pending: 1,
      paused: false,
      failure: false,
      latest: 'synced',
      label: 'Syncing',
    },
    {
      theme: 'cobalt',
      pending: 0,
      paused: true,
      failure: false,
      latest: 'synced',
      label: 'Paused',
    },
    {
      theme: 'cobalt',
      pending: 0,
      paused: false,
      failure: true,
      latest: 'synced',
      label: 'Needs attention',
    },
    {
      theme: 'cobalt',
      pending: 0,
      paused: false,
      failure: false,
      latest: 'skipped',
      label: 'Ready to sync',
    },
    {
      theme: 'cobalt',
      pending: 0,
      paused: false,
      failure: false,
      latest: 'noop',
      label: 'Up to date',
    },
  ] as const;

  it.each(statusCases)(
    'shows $label for the $theme layout and current history',
    async ({ theme, pending, paused, failure, latest, label }) => {
      const storage = new FakeStorage();
      const settings = {
        ...defaultSettings(),
        theme: theme as Theme,
        paused,
        repo: { owner: 'octocat', name: 'repo', branch: 'main', private: true },
      };
      const entry = { title: 'Two Sum', languageLabel: 'Python 3', at: 1000 };
      await storage.set({
        history: [
          { ...entry, id: 'latest', submissionId: '2', status: latest },
          ...(failure ? [{ ...entry, id: 'older', submissionId: '1', status: 'failed' }] : []),
        ],
      });
      const messaging = createMockMessaging((type) => {
        if (type === 'PING') return { ok: true, data: { version: '0.1.0' } };
        if (type === 'GET_STATUS')
          return { ok: true, data: { state: 'idle', activeJobCount: pending } };
        if (type === 'GET_SETTINGS') return { ok: true, data: settings };
        return { ok: true, data: { authenticated: true, verified: true, username: 'octocat' } };
      });
      const root = new FakeDomElement('div');
      await initPopup(root as unknown as HTMLElement, messaging, storage);
      expect(root.findAll((element) => element.textContent === label)).toHaveLength(1);
      expect(
        root.findAll((element) => element.className.includes('hs-popup-status-card--success'))
      ).toHaveLength(label === 'Up to date' ? 1 : 0);
      if (theme === 'apricot') {
        expect(root.findAll((element) => element.className === 'hs-popup-event')).toHaveLength(1);
        expect(root.findAll((element) => element.textContent === 'View commit')).toHaveLength(0);
      }
    }
  );

  it.each([13, 14])(
    'advances only after verification and respects active tab %i',
    async (activeTab) => {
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
          openDeviceTab: openGitHubDeviceTab,
          authenticate: true,
        });
        expect(root.findById('onboarding-user-code')?.textContent).toBe('ABCD-1234');

        const update = vi.fn();
        vi.stubGlobal('browser', {
          tabs: {
            getCurrent: async () => ({ id: 12, windowId: 1 }),
            create: async () => ({ id: 13 }),
            query: async () => [{ id: activeTab }],
            update,
          },
        });
        root.findById('onboarding-continue')?.dispatchEvent('click', { preventDefault: vi.fn() });
        status = 'success';
        await vi.advanceTimersByTimeAsync(1500);
        expect(root.findById('onboarding-repo-mode')).toBeNull();

        expect(update).not.toHaveBeenCalled();
        verified = true;
        await vi.advanceTimersByTimeAsync(1500);
        expect(root.findById('onboarding-repo-mode')?.value).toBe('');
        if (activeTab === 13) expect(update).toHaveBeenCalledWith(12, { active: true });
        else expect(update).not.toHaveBeenCalled();
        expect(root.findById('onboarding-user-code')).toBeNull();
        expect(messaging.send).not.toHaveBeenCalledWith(
          expect.objectContaining({ type: 'LIST_REPOS' })
        );
      } finally {
        vi.unstubAllGlobals();
        vi.useRealTimers();
      }
    }
  );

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
      expect(root.findById('onboarding-complete')?.textContent).toBe("You're all set!");
      expect(root.findById('onboarding-visibility-summary')?.textContent).toBe(
        isPrivate ? 'Private' : 'Public'
      );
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

  it('links an explicitly chosen writable repository and stays in setup', async () => {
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
      if (type === 'GET_SETTINGS')
        return { ok: true, data: { ...defaultSettings(), paused: true } };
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
    await initOnboarding(root as unknown as HTMLElement, messaging, storage, { repository: true });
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
    expect(root.findById('onboarding-sync-count')).toBeNull();
    expect(root.findById('onboarding-sync-state')?.textContent).toBe('Paused');
    expect(root.findById('onboarding-import')?.href).toBe('options.html#import');
    expect(root.findById('onboarding-dashboard')?.href).toBe('onboarding.html');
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

  it('counts unique problems on the dashboard and unlinks from Account without disconnecting', async () => {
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
    let linked = true;
    const messaging = createMockMessaging((type) => {
      if (type === 'GET_AUTH_STATUS')
        return { ok: true, data: { authenticated: true, verified: true, username: 'octocat' } };
      if (type === 'GET_SETTINGS')
        return {
          ok: true,
          data: {
            ...defaultSettings(),
            repo: linked
              ? { owner: 'octocat', name: 'sandbox', branch: 'main', private: true }
              : undefined,
          },
        };
      if (type === 'UNLINK_REPO') {
        linked = false;
        return { ok: true, data: { ok: true } };
      }
      throw new Error(type);
    });
    const dashboard = new FakeDomElement('div');
    await initOnboarding(dashboard as unknown as HTMLElement, messaging, storage);
    expect(dashboard.findById('onboarding-sync-count')?.textContent).toBe('2');
    expect(
      dashboard.findAll((element) => element.tagName === 'DT').map((element) => element.textContent)
    ).toEqual(['Problems synced', 'Easy', 'Medium', 'Hard', 'Unrated']);
    expect(dashboard.findAll((element) => element.href === 'options.html')).toHaveLength(1);

    const settingsPage = new FakeDomElement('div');
    await initOptions(settingsPage as unknown as HTMLElement, messaging, storage);
    settingsPage.findById('options-unlink')?.click();
    expect(messaging.send).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'UNLINK_REPO' })
    );
    settingsPage.findById('options-unlink-dialog-confirm')?.click();
    await flushAsync();
    expect(settingsPage.findById('options-repo-summary')?.textContent).toBe('No repository linked');
    expect(settingsPage.findById('options-account-summary')?.textContent).toBe('@octocat');
    expect(messaging.send).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'GITHUB_LOGOUT' })
    );
  });

  it('saves output, behavior, and theme in separate tabs and confirms Reset Data', async () => {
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
    const accountTab = root.findById('options-nav-account');
    expect(accountTab?.getAttribute('aria-selected')).toBe('true');
    accountTab?.dispatchEvent('keydown', { key: 'ArrowDown', preventDefault: vi.fn() });
    expect(root.findById('options-nav-output')?.getAttribute('aria-selected')).toBe('true');
    expect(root.findById('options-skip-languages')).toBeNull();
    const submitCurrent = () =>
      root
        .findAll((element) => element.tagName === 'FORM')[0]
        ?.dispatchEvent('submit', { preventDefault: vi.fn() });
    const template = root.findById('options-commit-template')!;
    template.value = '{action} {slug}';
    template.dispatchEvent('input');
    expect(root.findById('options-template-preview')?.textContent).toBe('Add two-sum');
    expect(root.findById('options-template-update-preview')?.textContent).toBe('Update two-sum');

    const nameDirInput = root.findById('options-namedir')!;
    nameDirInput.value = '../bad';
    submitCurrent();
    await flushAsync();
    expect(root.findById('options-notice')?.textContent).toContain('two lowercase folder segments');

    const validFolderInput = root.findById('options-namedir')!;
    validFolderInput.value = 'practice/arrays';
    submitCurrent();
    await flushAsync();
    expect(settings.nameDir).toBe('practice/arrays');
    expect(settings.commitTemplate).toBe('{action} {slug}');

    root.findById('options-nav-behavior')?.click();
    expect(root.findById('options-commit-template')).toBeNull();
    root.findById('options-auto-sync')!.checked = false;
    root.findById('options-skip-languages')!.value = 'BASH, sql, bash';
    submitCurrent();
    await flushAsync();
    expect(settings.paused).toBe(true);
    expect(settings.skipLanguages).toEqual(['bash', 'sql']);
    expect(settings.commitTemplate).toBe('{action} {slug}');

    root.findById('options-nav-theme')?.click();
    expect(root.findById('theme-lilac')?.getAttribute('aria-pressed')).toBe('true');
    root.findById('theme-mint')?.click();
    expect(settings.theme).toBe('lilac');
    expect(root.findById('theme-mint')?.getAttribute('aria-pressed')).toBe('true');
    root.findById('options-save-theme')?.click();
    await flushAsync();
    expect(settings.theme).toBe('mint');
    expect(root.findById('theme-mint')?.getAttribute('aria-pressed')).toBe('true');

    expect(settings.paused).toBe(true);
    root.findById('options-nav-import')?.click();
    expect(root.findById('options-bulk-import')).not.toBeNull();

    root.findById('options-nav-about')?.click();
    const about = root.findById('settings-panel-about');
    expect(
      about?.findAll((element) => element.className.startsWith('hs-project-icon '))
    ).toHaveLength(4);
    expect(about?.findAll((element) => element.href.startsWith('mailto:'))).toHaveLength(1);
    expect(about?.findAll((element) => element.href.endsWith('/issues'))).toHaveLength(1);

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
