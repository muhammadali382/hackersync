import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import type {
  AuthStatusResponseData,
  CreateRepoResponseData,
  GitHubLoginStatusResponseData,
  ListReposResponseData,
  SelectRepoResponseData,
  SettingsResponseData,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import {
  HACKERRANK_PRACTICE,
  hackerSyncWordmark,
  projectLinks,
  repositoryUrl,
  settingsLink,
  syncStats,
} from '../components/identity.ts';
import { createButton } from '../components/primitives.ts';
import { copyToClipboard, sendBgRequest, subscribeStorageKeys } from '../hooks/client.ts';
import { readSyncSummary } from '../hooks/sync-summary.ts';

import { watchTheme } from '../hooks/theme.ts';

type Repo = NonNullable<SettingsResponseData['repo']>;
type ListedRepo = ListReposResponseData['repos'][number];
type ReturnToSetup = () => Promise<void>;
type SetupMode = '' | 'existing' | 'create';

function repoKey(repo: Pick<Repo, 'owner' | 'name'>): string {
  return `${repo.owner}/${repo.name}`;
}

export async function initOnboarding(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort,
  {
    openDeviceTab,
    authenticate = false,
    repository = false,
  }: {
    openDeviceTab?: () => Promise<ReturnToSetup>;
    authenticate?: boolean;
    repository?: boolean;
  } = {}
): Promise<void> {
  let account: AuthStatusResponseData | undefined;
  let currentRepo: Repo | undefined;
  let summary = await readSyncSummary(storage);
  let verified = false;
  let choosing = repository;
  let completed = false;
  let paused: boolean | undefined;
  let returnToSetup: Promise<ReturnToSetup | undefined> | undefined;

  let device: GitHubLoginStatusResponseData | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let busy = false;
  let error = '';
  let copied = false;
  let mode: SetupMode = '';
  let repos: ListedRepo[] = [];
  let page = 0;
  let hasMore = false;
  let selected = '';
  let name = '';
  let visibility = 'private';
  let publicAcknowledged = false;
  let created: ListedRepo | undefined;

  function continueOnGitHub(): void {
    if (!openDeviceTab) return;
    const attempt = openDeviceTab().catch(() => {
      if (returnToSetup === attempt && !verified) {
        error =
          'Open github.com/login/device in another tab and enter your code. Then return here.';
        render();
      }
      return undefined;
    });
    returnToSetup = attempt;
  }

  function setAccount(data: AuthStatusResponseData): void {
    account = data;
    verified = Boolean(data.authenticated && data.verified && data.username);
  }

  function scheduleStatus(): void {
    clearTimeout(timer);
    const requestGeneration = generation;
    timer = setTimeout(() => void checkLogin(requestGeneration), 1500);
  }

  async function checkLogin(requestGeneration = generation): Promise<void> {
    const flow = await sendBgRequest<GitHubLoginStatusResponseData>(
      'GITHUB_LOGIN_STATUS',
      {},
      messaging
    );
    const identity = await sendBgRequest<AuthStatusResponseData>('GET_AUTH_STATUS', {}, messaging);
    if (requestGeneration !== generation) return;
    const oldCode = device?.displayCode;
    const wasAuthenticated = account?.authenticated;
    const oldError = error;
    if (identity.ok) setAccount(identity.data);

    if (verified) {
      const restore = returnToSetup;
      returnToSetup = undefined;
      // Closed or replaced tabs must never interrupt setup.
      void restore?.then((activate) => activate?.()).catch(() => undefined);
      generation += 1;
      clearTimeout(timer);
      device = undefined;
      error = '';
      render(true);
      return;
    }
    if (!flow.ok) {
      error = flow.message;
    } else if (flow.data.status === 'pending' || flow.data.status === 'slow_down') {
      device = flow.data;
      error = '';
    } else {
      device = undefined;
      if (flow.data.status === 'expired')
        error = 'This code expired. Authenticate to get a new one.';
      if (flow.data.status === 'denied') error = 'GitHub authorization was declined.';
      if (flow.data.status === 'error') error = 'GitHub authorization failed. Please try again.';
    }
    if (
      oldCode !== device?.displayCode ||
      wasAuthenticated !== account?.authenticated ||
      oldError !== error
    ) {
      render();
    }
    if (device || account?.authenticated) scheduleStatus();
  }

  async function authenticateWithGitHub(): Promise<void> {
    if (busy) return;
    returnToSetup = undefined;
    busy = true;
    error = '';
    copied = false;
    render();
    const result = await sendBgRequest<GitHubLoginStatusResponseData>(
      'GITHUB_LOGIN_START',
      {},
      messaging
    );
    busy = false;
    if (result.ok) {
      device = result.data;
      scheduleStatus();
    } else {
      error = result.message;
    }
    render(true);
  }

  async function stopLogin(logout: boolean): Promise<void> {
    returnToSetup = undefined;
    generation += 1;
    clearTimeout(timer);
    busy = true;
    render();
    const result = await sendBgRequest(
      logout ? 'GITHUB_LOGOUT' : 'GITHUB_LOGIN_CANCEL',
      {},
      messaging
    );
    busy = false;
    if (result.ok) {
      account = undefined;
      verified = false;
      device = undefined;
      error = '';
      if (logout) {
        currentRepo = undefined;
        repos = [];
        page = 0;
        hasMore = false;
        resetRepositoryForm();
      }
    } else {
      error = result.message;
      if (device || account?.authenticated) scheduleStatus();
    }
    render(true);
  }

  function resetRepositoryForm(): void {
    mode = '';
    selected = '';
    name = '';
    visibility = 'private';
    publicAcknowledged = false;
    created = undefined;
    error = '';
  }

  async function loadRepos(next = 1): Promise<void> {
    busy = true;
    error = '';
    render();
    const result = await sendBgRequest<ListReposResponseData>(
      'LIST_REPOS',
      { page: next, perPage: 100 },
      messaging
    );
    busy = false;
    if (result.ok) {
      const byName = new Map((next === 1 ? [] : repos).map((repo) => [repoKey(repo), repo]));
      for (const repo of result.data.repos) {
        if (repo.canPush) byName.set(repoKey(repo), repo);
      }
      repos = [...byName.values()];
      page = next;
      hasMore = result.data.repos.length === 100;
      if (!byName.has(selected)) selected = '';
    } else {
      error = result.message;
    }
    render();
  }

  async function saveRepository(repo: Pick<Repo, 'owner' | 'name' | 'private'>): Promise<void> {
    const result = await sendBgRequest<SelectRepoResponseData>(
      'SELECT_REPO',
      { owner: repo.owner, name: repo.name, expectedPrivate: repo.private },
      messaging
    );
    busy = false;
    if (!result.ok) {
      error = created ? `Repository created. Linking failed. ${result.message}` : result.message;
      render();
      return;
    }
    currentRepo = { ...repo, branch: result.data.repo.defaultBranch };
    summary = await readSyncSummary(storage);
    choosing = false;
    completed = true;
    resetRepositoryForm();
    render(true);
  }

  async function submitRepository(): Promise<void> {
    if (busy) return;
    if (mode === 'existing') {
      const candidate = repos.find((repo) => repoKey(repo) === selected);
      if (!candidate || (!candidate.private && !publicAcknowledged)) return;
      busy = true;
      error = '';
      render();
      await saveRepository(candidate);
    } else if (mode === 'create') {
      const trimmed = name.trim();
      if (
        !created &&
        (!/^[A-Za-z0-9._-]{1,100}$/.test(trimmed) || trimmed === '.' || trimmed === '..')
      ) {
        error = 'Use 1 to 100 letters, numbers, periods, hyphens or underscores.';
        render();
        return;
      }
      if (!created && visibility === 'public' && !publicAcknowledged) return;
      busy = true;
      error = '';
      render();
      if (!created) {
        const result = await sendBgRequest<CreateRepoResponseData>(
          'CREATE_REPO',
          { name: trimmed, private: visibility === 'private' },
          messaging
        );
        if (!result.ok) {
          busy = false;
          error = result.message;
          render();
          return;
        }
        created = { ...result.data.repo, private: visibility === 'private' };
      }
      await saveRepository(created);
    }
  }

  function authenticationPage(): HTMLElement {
    const pending = device?.displayCode;
    return el(
      'section',
      { className: 'hs-flow-card hs-stack' },
      el('h2', { text: 'Connect your GitHub account' }),
      pending
        ? el('p', {
            text: 'Copy the code and enter it on GitHub. This page continues automatically once your account is verified.',
          })
        : el('p', {
            text: account?.authenticated
              ? 'Verifying your GitHub account…'
              : 'Authorize repository access so HackerSync can commit your accepted solutions.',
          }),
      pending
        ? el(
            'div',
            { className: 'hs-device-code' },
            el('code', { id: 'onboarding-user-code', text: pending }),
            createButton({
              label: copied ? 'Copied' : 'Copy code',
              onClick: async () => {
                copied = await copyToClipboard(pending);
                render();
              },
            })
          )
        : null,
      el(
        'div',
        { className: 'hs-row' },
        pending
          ? createButton({
              id: 'onboarding-continue',
              label: 'Continue on GitHub',
              variant: 'primary',
              onClick: continueOnGitHub,
            })
          : account?.authenticated
            ? createButton({
                label: 'Retry verification',
                loading: busy,
                onClick: async () => {
                  const requestGeneration = ++generation;
                  clearTimeout(timer);
                  busy = true;
                  render();
                  const result = await sendBgRequest('GITHUB_VERIFY', {}, messaging);
                  busy = false;
                  error = result.ok ? '' : result.message;
                  render();
                  await checkLogin(requestGeneration);
                },
              })
            : createButton({
                id: 'onboarding-start-login',
                label: 'Authenticate with GitHub',
                variant: 'primary',
                loading: busy,
                onClick: () => void authenticateWithGitHub(),
              }),
        pending || account?.authenticated
          ? createButton({
              label: account?.authenticated ? 'Switch account' : 'Cancel',
              variant: 'ghost',
              disabled: busy,
              onClick: () => void stopLogin(Boolean(account?.authenticated)),
            })
          : null
      ),
      pending
        ? el('p', {
            className: 'hs-muted',
            role: 'status',
            text: 'Waiting for GitHub. If this tab does not reopen automatically, return here after approving access.',
          })
        : null
    );
  }

  function repositoryPage(): HTMLElement {
    const candidate = repos.find((repo) => repoKey(repo) === selected);
    const publicRepo = mode === 'existing' ? candidate?.private === false : visibility === 'public';
    const method = el(
      'select',
      {
        id: 'onboarding-repo-mode',
        className: 'hs-select',
        disabled: busy,
        onChange: (event) => {
          const value = (event.target as HTMLSelectElement).value;
          mode = value === 'create' || value === 'existing' ? value : '';
          publicAcknowledged = false;
          error = '';
          render();
          if (mode === 'existing' && !page) void loadRepos();
        },
      },
      el('option', { value: '', text: 'Choose an option…' }),
      el('option', { value: 'create', text: 'Create a new repository' }),
      el('option', { value: 'existing', text: 'Link an existing repository' })
    );
    method.value = mode;

    const candidates = el(
      'select',
      {
        id: 'onboarding-repo-select',
        className: 'hs-select',
        disabled: busy,
        onChange: (event) => {
          selected = (event.target as HTMLSelectElement).value;
          publicAcknowledged = false;
          error = '';
          render();
        },
      },
      el('option', { value: '', text: 'Select a repository…' }),
      ...repos.map((repo) =>
        el('option', {
          value: repoKey(repo),
          text: `${repo.fullName} · ${repo.private ? 'Private' : 'Public'}`,
        })
      )
    );
    candidates.value = selected;

    const visibilitySelect = el(
      'select',
      {
        id: 'onboarding-visibility',
        className: 'hs-select',
        disabled: busy || Boolean(created),
        onChange: (event) => {
          visibility = (event.target as HTMLSelectElement).value;
          publicAcknowledged = false;
          render();
        },
      },
      el('option', { value: 'private', text: 'Private' }),
      el('option', { value: 'public', text: 'Public' })
    );
    visibilitySelect.value = visibility;

    return el(
      'section',
      { className: 'hs-flow-card hs-stack' },
      el('h2', { text: 'Choose your sync repository' }),
      el(
        'div',
        { className: 'hs-row-between hs-flow-account' },
        el('span', {
          className: 'hs-state-pill',
          text: `GitHub connected · @${account?.username ?? ''}`,
        }),
        createButton({
          label: 'Switch account',
          variant: 'ghost',
          disabled: busy,
          onClick: () => void stopLogin(true),
        })
      ),
      el(
        'form',
        {
          className: 'hs-stack',
          onSubmit: (event) => {
            event.preventDefault();
            void submitRepository();
          },
        },
        el('label', { htmlFor: 'onboarding-repo-mode', text: 'Repository action' }),
        method,
        mode === 'existing'
          ? el(
              'div',
              { className: 'hs-stack' },
              el('label', { htmlFor: 'onboarding-repo-select', text: 'Repository' }),
              candidates,
              el(
                'div',
                { className: 'hs-row' },
                !busy && page > 0 && repos.length === 0
                  ? el('span', {
                      className: 'hs-muted',
                      text: 'No repositories with push access on this page.',
                    })
                  : null,
                createButton({
                  label: 'Refresh list',
                  variant: 'ghost',
                  disabled: busy,
                  onClick: () => void loadRepos(),
                }),
                hasMore
                  ? createButton({
                      label: 'Load more',
                      disabled: busy,
                      onClick: () => void loadRepos(page + 1),
                    })
                  : null
              )
            )
          : null,
        mode === 'create'
          ? el(
              'div',
              { className: 'hs-stack' },
              el('label', { htmlFor: 'onboarding-new-repo-name', text: 'Repository name' }),
              el('input', {
                id: 'onboarding-new-repo-name',
                className: 'hs-input',
                type: 'text',
                value: name,
                placeholder: 'hackerrank-solutions',
                disabled: busy || Boolean(created),
                onInput: (event) => {
                  name = (event.target as HTMLInputElement).value;
                },
              }),
              el('label', { htmlFor: 'onboarding-visibility', text: 'Visibility' }),
              visibilitySelect
            )
          : null,
        publicRepo && !created
          ? el(
              'label',
              { className: 'hs-public-confirm' },
              el('input', {
                id: 'onboarding-public-ack',
                type: 'checkbox',
                checked: publicAcknowledged,
                disabled: busy,
                onChange: (event) => {
                  publicAcknowledged = (event.target as HTMLInputElement).checked;
                  render();
                },
              }),
              'Anyone can view solutions synced to a public repository.'
            )
          : null,
        el(
          'div',
          { className: 'hs-row' },
          createButton({
            id: mode === 'create' ? 'onboarding-create-repo' : 'onboarding-select-repo',
            type: 'submit',
            label:
              mode === 'create'
                ? created
                  ? 'Retry linking'
                  : 'Create and link'
                : 'Link repository',
            variant: 'primary',
            loading: busy,
            disabled:
              !mode ||
              (mode === 'existing' && !candidate) ||
              (publicRepo && !publicAcknowledged && !created),
          }),
          choosing && currentRepo
            ? el('a', {
                className: 'hs-btn hs-btn--ghost',
                href: 'options.html#account',
                text: 'Back to settings',
              })
            : null
        )
      )
    );
  }

  function dashboard(repo: Repo, heading: HTMLElement): HTMLElement {
    return el(
      'section',
      { className: 'hs-flow-card hs-stack' },
      heading,
      el(
        'div',
        { className: 'hs-destination' },
        el('a', {
          className: 'hs-destination__name',
          href: repositoryUrl(repo.owner, repo.name),
          target: '_blank',
          rel: 'noopener noreferrer',
          text: repoKey(repo),
        }),
        el('span', {
          className: 'hs-muted',
          text: repo.branch + ' · ' + (repo.private ? 'Private' : 'Public'),
        })
      ),
      syncStats(summary, 'onboarding-sync-count'),
      el('a', {
        className: 'hs-btn hs-btn--primary',
        href: HACKERRANK_PRACTICE,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: 'Open HackerRank',
      }),
      projectLinks()
    );
  }

  function repositoryLinked(repo: Repo): HTMLElement {
    return el(
      'section',
      { className: 'hs-flow-card hs-stack' },
      el('h2', { id: 'onboarding-complete', role: 'status', text: "You're all set!" }),
      el('p', {
        className: 'hs-muted',
        text:
          paused === false
            ? 'Your next accepted practice solution will sync to this repository.'
            : 'Repository linked. Review your sync preferences in Settings.',
      }),
      el(
        'dl',
        { className: 'hs-setup-summary' },
        el('dt', { text: 'GitHub' }),
        el('dd', { text: '@' + account?.username }),
        el('dt', { text: 'Repository' }),
        el(
          'dd',
          {},
          el('a', {
            href: repositoryUrl(repo.owner, repo.name),
            target: '_blank',
            rel: 'noopener noreferrer',
            text: repoKey(repo),
          })
        ),
        el('dt', { text: 'Visibility' }),
        el('dd', {
          id: 'onboarding-visibility-summary',
          text: repo.private ? 'Private' : 'Public',
        }),
        el('dt', { text: 'Auto-sync' }),
        el('dd', {
          id: 'onboarding-sync-state',
          text: paused === undefined ? 'Unknown' : paused ? 'Paused' : 'Enabled',
        })
      ),
      el('a', {
        className: 'hs-btn hs-btn--primary',
        href: HACKERRANK_PRACTICE,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: 'Open HackerRank',
      }),
      el('a', {
        id: 'onboarding-import',
        className: 'hs-btn',
        href: 'options.html#import',
        text: 'Import previous solutions',
      }),
      el(
        'div',
        { className: 'hs-row-between' },
        el('a', { id: 'onboarding-dashboard', href: 'onboarding.html', text: 'Go to dashboard' }),
        el('a', { href: 'options.html#account', text: 'Settings' })
      )
    );
  }

  function render(focus = false): void {
    const oldFocus = document.activeElement?.id;
    clearChildren(root);
    const linked = verified && !choosing ? currentRepo : undefined;
    const showDashboard = Boolean(linked && !completed);
    const heading = el('h1', {
      id: 'onboarding-heading',
      tabIndex: -1,
      text: showDashboard ? 'Sync dashboard' : 'HackerRank to GitHub',
    });
    const content = linked
      ? completed
        ? repositoryLinked(linked)
        : dashboard(linked, heading)
      : verified
        ? repositoryPage()
        : authenticationPage();
    root.appendChild(
      el(
        'main',
        {
          id: 'onboarding-container',
          className: showDashboard ? 'hs-flow hs-flow--dashboard' : 'hs-flow',
        },
        showDashboard
          ? el('header', { className: 'hs-dashboard-header' }, hackerSyncWordmark(), settingsLink())
          : el(
              'header',
              { className: 'hs-flow-intro' },
              hackerSyncWordmark(true),
              heading,
              el('p', {
                text: 'Sync accepted practice solutions and their READMEs to your GitHub repository.',
              })
            ),
        el(
          'div',
          { className: 'hs-stack' },
          !showDashboard
            ? el(
                'ol',
                { className: 'hs-setup-progress', attrs: { 'aria-label': 'Setup progress' } },
                ...['GitHub', 'Repository', 'Done'].map((label, index) => {
                  const step = linked ? 2 : verified ? 1 : 0;
                  return el('li', {
                    text: label,
                    className: index <= step ? 'is-active' : '',
                    attrs: index === step ? { 'aria-current': 'step' } : {},
                  });
                })
              )
            : null,
          error
            ? el('p', {
                id: 'onboarding-error',
                className: 'hs-flow-error',
                role: 'alert',
                text: error,
              })
            : null,
          content
        )
      )
    );
    if (focus) heading.focus?.();
    else if (oldFocus) document.getElementById(oldFocus)?.focus?.();
  }

  const [identity, settings] = await Promise.all([
    sendBgRequest<AuthStatusResponseData>('GET_AUTH_STATUS', {}, messaging),
    sendBgRequest<SettingsResponseData>('GET_SETTINGS', {}, messaging),
  ]);
  if (identity.ok) setAccount(identity.data);
  else error = identity.message;
  if (settings.ok) {
    currentRepo = settings.data.repo;
    paused = settings.data.paused;
  }
  watchTheme(storage, settings.ok ? settings.data.theme : undefined);
  const unsubscribe = subscribeStorageKeys(
    ['synced'],
    () => {
      void readSyncSummary(storage).then((counts) => {
        summary = counts;
        if (verified && currentRepo && !choosing && !completed) render();
      });
    },
    storage
  );
  if (typeof window !== 'undefined')
    window.addEventListener(
      'pagehide',
      () => {
        clearTimeout(timer);
        generation += 1;
        unsubscribe();
      },
      { once: true }
    );

  render();
  if (!verified) {
    await checkLogin();
    if (authenticate && !verified && !device && !account?.authenticated && !error) {
      await authenticateWithGitHub();
    }
  }
}
