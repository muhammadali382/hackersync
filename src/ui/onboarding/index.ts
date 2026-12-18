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
import { HACKERRANK_PRACTICE, hackerSyncWordmark, repositoryUrl } from '../components/identity.ts';
import { createButton } from '../components/primitives.ts';
import { copyToClipboard, sendBgRequest, subscribeStorageKeys } from '../hooks/client.ts';
import { readSyncSummary } from '../hooks/sync-summary.ts';

import { watchTheme } from '../hooks/theme.ts';

type Repo = NonNullable<SettingsResponseData['repo']>;
type ListedRepo = ListReposResponseData['repos'][number];
type SetupMode = '' | 'existing' | 'create';

function repoKey(repo: Pick<Repo, 'owner' | 'name'>): string {
  return `${repo.owner}/${repo.name}`;
}

export async function initOnboarding(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort,
  {
    authenticate = false,
    repository = false,
  }: { authenticate?: boolean; repository?: boolean } = {}
): Promise<void> {
  let account: AuthStatusResponseData | undefined;
  let currentRepo: Repo | undefined;
  let summary = await readSyncSummary(storage);
  let verified = false;
  let choosing = repository;
  let confirmUnlink = false;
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

  async function unlinkRepository(): Promise<void> {
    busy = true;
    error = '';
    render();
    const result = await sendBgRequest('UNLINK_REPO', {}, messaging);
    busy = false;
    if (result.ok) {
      currentRepo = undefined;
      confirmUnlink = false;
      choosing = false;
      resetRepositoryForm();
    } else {
      error = result.message;
    }
    render(true);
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
          ? el('a', {
              className: 'hs-btn hs-btn--primary',
              href: 'https://github.com/login/device',
              target: '_blank',
              rel: 'noopener noreferrer',
              text: 'Continue on GitHub',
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
            text: 'Waiting for GitHub authorization',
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
        el('span', { className: 'hs-state-pill', text: `GitHub · @${account?.username ?? ''}` }),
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
          choosing
            ? createButton({
                label: 'Back',
                variant: 'ghost',
                disabled: busy,
                onClick: () => {
                  choosing = false;
                  resetRepositoryForm();
                  render(true);
                },
              })
            : null
        )
      )
    );
  }

  function dashboard(repo: Repo): HTMLElement {
    const counts = [
      { label: 'Easy', value: summary.easy, tone: 'easy' },
      { label: 'Medium', value: summary.medium, tone: 'medium' },
      { label: 'Hard', value: summary.hard, tone: 'hard' },
    ];
    if (summary.unrated) counts.push({ label: 'Unrated', value: summary.unrated, tone: 'unrated' });
    return el(
      'section',
      { className: 'hs-flow-card hs-stack' },
      el('h2', { text: 'Your sync dashboard' }),
      el(
        'div',
        { className: 'hs-destination' },
        el('span', { className: 'hs-state-pill', text: 'Repository linked' }),
        el('a', {
          className: 'hs-destination__name',
          href: repositoryUrl(repo.owner, repo.name),
          target: '_blank',
          rel: 'noopener noreferrer',
          text: repoKey(repo),
        }),
        el('span', {
          className: 'hs-muted',
          text: `${repo.branch} · ${repo.private ? 'Private' : 'Public'}`,
        })
      ),
      el(
        'dl',
        { className: 'hs-sync-stats', attrs: { 'aria-label': 'Sync statistics' } },
        el(
          'div',
          { className: 'hs-sync-stat hs-sync-stat--total' },
          el('dt', { text: 'Problems synced' }),
          el('dd', { id: 'onboarding-sync-count', text: String(summary.total) })
        ),
        ...counts.map(({ label, value, tone }) =>
          el(
            'div',
            { className: `hs-sync-stat hs-sync-stat--${tone}` },
            el('dt', { text: label }),
            el('dd', { text: String(value) })
          )
        )
      ),
      el(
        'div',
        { className: 'hs-row' },
        el('a', {
          className: 'hs-btn hs-btn--primary',
          href: HACKERRANK_PRACTICE,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'Open HackerRank',
        }),
        createButton({
          label: 'Change repository',
          variant: 'ghost',
          disabled: busy,
          onClick: () => {
            choosing = true;
            confirmUnlink = false;
            resetRepositoryForm();
            render(true);
          },
        }),
        !confirmUnlink
          ? createButton({
              id: 'onboarding-unlink',
              label: 'Unlink',
              variant: 'ghost',
              onClick: () => {
                confirmUnlink = true;
                render();
              },
            })
          : null
      ),
      confirmUnlink
        ? el(
            'div',
            { className: 'hs-unlink-confirm hs-stack' },
            el('p', {
              text: 'Stop syncing to this repository? Its files and commits will stay on GitHub.',
            }),
            el(
              'div',
              { className: 'hs-row' },
              createButton({
                id: 'onboarding-confirm-unlink',
                label: 'Unlink repository',
                variant: 'danger',
                loading: busy,
                onClick: () => void unlinkRepository(),
              }),
              createButton({
                label: 'Cancel',
                variant: 'ghost',
                disabled: busy,
                onClick: () => {
                  confirmUnlink = false;
                  error = '';
                  render();
                },
              })
            )
          )
        : null
    );
  }

  function render(focus = false): void {
    const oldFocus = document.activeElement?.id;
    clearChildren(root);
    const content = !verified
      ? authenticationPage()
      : currentRepo && !choosing
        ? dashboard(currentRepo)
        : repositoryPage();
    const heading = el('h1', {
      id: 'onboarding-heading',
      tabIndex: -1,
      text: 'HackerRank to GitHub',
    });
    root.appendChild(
      el(
        'main',
        { id: 'onboarding-container', className: 'hs-flow' },
        el(
          'header',
          { className: 'hs-flow-intro' },
          hackerSyncWordmark(),
          heading,
          el('p', {
            text: 'Sync accepted practice solutions and their READMEs to your GitHub repository.',
          })
        ),
        el(
          'div',
          { className: 'hs-stack' },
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
  if (settings.ok) currentRepo = settings.data.repo;
  watchTheme(storage, settings.ok ? settings.data.theme : undefined);
  const unsubscribe = subscribeStorageKeys(
    ['synced'],
    () => {
      void readSyncSummary(storage).then((counts) => {
        summary = counts;
        if (verified && currentRepo && !choosing) render();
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

if (typeof document !== 'undefined') {
  const start = (): void => {
    const query = new URLSearchParams(window.location.search);
    void initOnboarding(
      document.getElementById('app') ?? document.body,
      messagingPort,
      storagePort,
      {
        authenticate: query.get('authenticate') === '1',
        repository: query.get('repository') === '1',
      }
    );
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
