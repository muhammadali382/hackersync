import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import type {
  AuthStatusResponseData,
  CreateRepoResponseData,
  GitHubLoginStatusResponseData,
  ListReposResponseData,
  SettingsResponseData,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { createBanner, createButton, createCard, createStepper } from '../components/primitives.ts';
import { sendBgRequest } from '../hooks/client.ts';

const steps = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'github', label: 'GitHub' },
  { id: 'repo', label: 'Repository' },
];
type Repo = Pick<ListReposResponseData['repos'][number], 'owner' | 'name' | 'private'>;

export async function initOnboarding(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort
): Promise<void> {
  const stored = await storage.get(['onboardingStep', 'onboardingComplete']);
  const savedStep = stored['onboardingStep'];
  let step = savedStep === 1 ? 1 : savedStep === 2 || savedStep === 3 ? 2 : 0;
  let finished = false;
  let account: AuthStatusResponseData | undefined;
  let currentRepo: Repo | undefined;
  let repos: ListReposResponseData['repos'] = [];
  let repoPage = 0;
  let moreRepos = false;
  let device: GitHubLoginStatusResponseData | undefined;
  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  let authGeneration = 0;
  let busy = false;
  let error = '';
  let repoError = '';
  let createError = '';
  let selected = '';
  let name = '';
  let visibility = 'private';
  let acknowledgedSelection = '';
  let acknowledgedCreation = false;
  let created: Repo | undefined;

  async function saveStep(next: number): Promise<void> {
    step = next;
    error = '';
    await storage.set({ onboardingStep: step });
    render();
  }

  async function loadRepos(page = 1): Promise<void> {
    busy = true;
    repoError = '';
    render();
    const response = await sendBgRequest<ListReposResponseData>(
      'LIST_REPOS',
      { page, perPage: 100 },
      messaging
    );
    if (response.ok) {
      const writable = response.data.repos.filter((repo) => repo.canPush);
      const previous = page === 1 ? [] : repos;
      const byName = new Map(previous.map((repo) => [repoKey(repo), repo]));
      for (const repo of writable) byName.set(repoKey(repo), repo);
      repos = [...byName.values()];
      repoPage = page;
      moreRepos = response.data.repos.length === 100;
    } else {
      repoError = response.message;
    }
    busy = false;
    render();
  }

  async function enterRepository(): Promise<void> {
    authGeneration += 1;
    clearTimeout(statusTimer);
    device = undefined;
    await saveStep(2);
    await loadRepos();
  }

  async function refreshLogin(generation = authGeneration): Promise<void> {
    const previousCode = device?.displayCode;
    const previouslyAuthorized = account?.authenticated;
    const previousError = error;
    const result = await sendBgRequest<GitHubLoginStatusResponseData>(
      'GITHUB_LOGIN_STATUS',
      {},
      messaging
    );
    const identity = await sendBgRequest<AuthStatusResponseData>('GET_AUTH_STATUS', {}, messaging);
    if (generation !== authGeneration || step !== 1) return;

    if (identity.ok) account = identity.data;
    if (account?.authenticated && account.verified && account.username) {
      await enterRepository();
      return;
    }
    if (!result.ok) {
      error = result.message;
    } else {
      switch (result.data.status) {
        case 'pending':
        case 'slow_down':
          device = result.data;
          break;
        case 'success':
          // The background may still be fetching /user after receiving the access token.
          device = undefined;
          break;
        case 'expired':
          device = undefined;
          error = 'This code expired. Connect GitHub again to get a new code.';
          break;
        case 'denied':
          device = undefined;
          error = 'GitHub authorization was declined.';
          break;
        case 'error':
          device = undefined;
          error = 'GitHub authorization failed. Connect GitHub again.';
          break;
      }
    }
    if (
      previousCode !== device?.displayCode ||
      previouslyAuthorized !== account?.authenticated ||
      previousError !== error
    ) {
      render();
    }
    if (device || account?.authenticated) {
      statusTimer = setTimeout(() => void refreshLogin(generation), 1500);
    }
  }

  async function startLogin(): Promise<void> {
    busy = true;
    error = '';
    render();
    const result = await sendBgRequest<GitHubLoginStatusResponseData>(
      'GITHUB_LOGIN_START',
      {},
      messaging
    );
    busy = false;
    if (result.ok) {
      device = result.data;
      const generation = ++authGeneration;
      statusTimer = setTimeout(() => void refreshLogin(generation), 1500);
    } else {
      error = result.message;
    }
    render();
  }

  async function stopLogin(logout: boolean): Promise<void> {
    authGeneration += 1;
    clearTimeout(statusTimer);
    busy = true;
    render();
    const response = await sendBgRequest(
      logout ? 'GITHUB_LOGOUT' : 'GITHUB_LOGIN_CANCEL',
      {},
      messaging
    );
    busy = false;
    if (!response.ok) {
      error = response.message;
      render();
      return;
    }
    account = undefined;
    device = undefined;
    finished = false;
    if (logout) {
      currentRepo = undefined;
      repos = [];
      moreRepos = false;
      repoPage = 0;
    }
    selected = '';
    created = undefined;
    acknowledgedSelection = '';
    acknowledgedCreation = false;
    await storage.set({ onboardingComplete: false });
    await saveStep(1);
  }

  function loginPage(): HTMLElement {
    const verifying = account?.authenticated === true;
    return createCard(
      'Connect GitHub',
      verifying
        ? el('p', { text: 'GitHub authorized HackerSync. Checking your account…' })
        : el('p', {
            text: device
              ? 'Enter this code on GitHub. Setup continues here once you authorize.'
              : 'Authorize HackerSync to write to the repository you choose.',
          }),
      device?.displayCode
        ? el('div', {
            id: 'onboarding-user-code',
            className: 'hs-code-box',
            text: device.displayCode,
          })
        : null,
      device?.displayCode
        ? el('a', {
            className: 'hs-btn hs-btn--primary',
            href: 'https://github.com/login/device',
            target: '_blank',
            rel: 'noopener noreferrer',
            text: 'Open GitHub',
          })
        : null,
      el(
        'div',
        { className: 'hs-row' },
        device || verifying
          ? createButton({
              label: verifying ? 'Use another account' : 'Cancel',
              disabled: busy,
              onClick: () => void stopLogin(verifying),
            })
          : createButton({
              id: 'onboarding-start-login',
              label: 'Connect GitHub',
              variant: 'primary',
              loading: busy,
              onClick: () => void startLogin(),
            }),
        verifying
          ? createButton({
              label: 'Retry account verification',
              disabled: busy,
              onClick: async () => {
                busy = true;
                render();
                const result = await sendBgRequest('GITHUB_VERIFY', {}, messaging);
                busy = false;
                error = result.ok ? '' : result.message;
                clearTimeout(statusTimer);
                render();
                await refreshLogin();
              },
            })
          : null
      )
    );
  }

  function repoKey(repo: Repo): string {
    return `${repo.owner}/${repo.name}`;
  }

  async function selectRepository(repo: Repo, fromCreate: boolean): Promise<void> {
    const response = await sendBgRequest(
      'SELECT_REPO',
      { owner: repo.owner, name: repo.name, expectedPrivate: repo.private },
      messaging
    );
    busy = false;
    if (!response.ok) {
      if (fromCreate) createError = `Repository created. Selection failed. ${response.message}`;
      else repoError = response.message;
      render();
      return;
    }
    currentRepo = repo;
    await storage.set({ onboardingStep: 2, onboardingComplete: true });
    finished = true;
    render();
  }

  function publicConfirmation(creating: boolean): HTMLElement {
    return el(
      'label',
      { className: 'hs-row' },
      el('input', {
        id: creating ? 'onboarding-public-ack' : 'onboarding-existing-public-ack',
        type: 'checkbox',
        checked: creating ? acknowledgedCreation : acknowledgedSelection === selected,
        disabled: busy,
        onChange: (event) => {
          const checked = (event.target as HTMLInputElement).checked;
          if (creating) acknowledgedCreation = checked;
          else acknowledgedSelection = checked ? selected : '';
          render();
        },
      }),
      'I understand that anyone can see solutions synced to this repository.'
    );
  }

  function repositoryPage(): HTMLElement {
    const candidate = repos.find((repo) => repoKey(repo) === selected);
    const createPublic = visibility === 'public';
    const options = el(
      'select',
      {
        id: 'onboarding-repo-select',
        className: 'hs-select',
        disabled: busy,
        onChange: (event) => {
          selected = (event.target as HTMLSelectElement).value;
          acknowledgedSelection = '';
          repoError = '';
          render();
        },
      },
      el('option', { value: '', text: 'Select a repository…' }),
      ...repos.map((repo) =>
        el('option', {
          value: repoKey(repo),
          text: `${repo.fullName} (${repo.private ? 'private' : 'public'})`,
        })
      )
    );
    options.value = selected;

    const visibilitySelect = el(
      'select',
      {
        id: 'onboarding-visibility',
        className: 'hs-select',
        disabled: busy || !!created,
        onChange: (event) => {
          visibility = (event.target as HTMLSelectElement).value;
          acknowledgedCreation = false;
          createError = '';
          render();
        },
      },
      el('option', { value: 'private', text: 'Private (recommended)' }),
      el('option', { value: 'public', text: 'Public' })
    );
    visibilitySelect.value = visibility;

    return createCard(
      'Choose a repository',
      el(
        'div',
        { className: 'hs-row-between' },
        el('p', { text: `Connected to GitHub as @${account?.username ?? ''}` }),
        createButton({
          label: 'Switch GitHub account',
          variant: 'ghost',
          disabled: busy,
          onClick: () => void stopLogin(true),
        })
      ),
      currentRepo
        ? el('p', { className: 'hs-muted', text: `Current repository: ${repoKey(currentRepo)}` })
        : null,
      el('label', { htmlFor: 'onboarding-repo-select', text: 'Existing repository' }),
      options,
      candidate && !candidate.private ? publicConfirmation(false) : null,
      repoError ? el('p', { id: 'onboarding-repo-error', role: 'alert', text: repoError }) : null,
      el(
        'div',
        { className: 'hs-row' },
        createButton({
          id: 'onboarding-select-repo',
          label: 'Use selected repository',
          disabled:
            busy || !candidate || (!candidate.private && acknowledgedSelection !== selected),
          onClick: () => {
            if (!candidate || busy) return;
            busy = true;
            repoError = '';
            render();
            void selectRepository(candidate, false);
          },
        }),
        createButton({
          label: 'Refresh list',
          variant: 'ghost',
          disabled: busy,
          onClick: () => void loadRepos(),
        }),
        moreRepos
          ? createButton({
              label: 'Load more',
              disabled: busy,
              onClick: () => void loadRepos(repoPage + 1),
            })
          : null
      ),
      el('hr'),
      el('h3', { text: 'Create a repository' }),
      el('label', { htmlFor: 'onboarding-new-repo-name', text: 'Repository name' }),
      el('input', {
        id: 'onboarding-new-repo-name',
        className: 'hs-input',
        type: 'text',
        value: name,
        placeholder: 'hackerrank-solutions',
        disabled: busy || !!created,
        onInput: (event) => {
          name = (event.target as HTMLInputElement).value;
        },
      }),
      el('label', { htmlFor: 'onboarding-visibility', text: 'Visibility' }),
      visibilitySelect,
      createPublic && !created ? publicConfirmation(true) : null,
      createError
        ? el('p', { id: 'onboarding-create-error', role: 'alert', text: createError })
        : null,
      createButton({
        id: 'onboarding-create-repo',
        label: created ? 'Retry repository selection' : 'Create & select repository',
        variant: 'primary',
        disabled: busy || (createPublic && !acknowledgedCreation && !created),
        onClick: async () => {
          if (busy) return;
          const trimmed = name.trim();
          if (
            !created &&
            (!/^[A-Za-z0-9._-]{1,100}$/.test(trimmed) || trimmed === '.' || trimmed === '..')
          ) {
            createError =
              'Enter a repository name using letters, numbers, periods, hyphens or underscores.';
            render();
            return;
          }
          busy = true;
          createError = '';
          render();
          if (!created) {
            const response = await sendBgRequest<CreateRepoResponseData>(
              'CREATE_REPO',
              { name: trimmed, private: !createPublic },
              messaging
            );
            if (!response.ok) {
              createError = response.message;
              busy = false;
              render();
              return;
            }
            created = { ...response.data.repo, private: !createPublic };
          }
          await selectRepository(created, true);
        },
      })
    );
  }

  function render(): void {
    clearChildren(root);
    const content = finished
      ? createCard(
          'Setup complete',
          el('p', {
            text: `${currentRepo ? repoKey(currentRepo) + ' is ready. ' : ''}Submit a practice solution on HackerRank to sync it when it’s accepted.`,
          }),
          el('a', {
            className: 'hs-btn hs-btn--primary',
            href: 'https://www.hackerrank.com/dashboard',
            text: 'Open HackerRank',
          }),
          createButton({
            label: 'Change repository',
            variant: 'ghost',
            onClick: async () => {
              finished = false;
              created = undefined;
              selected = '';
              name = '';
              visibility = 'private';
              acknowledgedSelection = '';
              acknowledgedCreation = false;
              await enterRepository();
            },
          })
        )
      : step === 0
        ? createCard(
            'Sync your HackerRank solutions',
            el('p', {
              text: 'Send accepted practice solutions and their READMEs to a GitHub repository you choose.',
            }),
            createButton({
              id: 'onboarding-next-welcome',
              label: 'Get started',
              variant: 'primary',
              onClick: async () => {
                await saveStep(1);
                await refreshLogin();
              },
            })
          )
        : step === 1
          ? loginPage()
          : repositoryPage();

    root.appendChild(
      el(
        'main',
        { id: 'onboarding-container', className: 'hs-page-container hs-setup hs-stack' },
        el('h1', { text: 'HackerSync Setup' }),
        finished ? null : createStepper(steps, step),
        error ? createBanner({ tone: 'error', title: 'GitHub connection', message: error }) : null,
        content
      )
    );
  }

  const identity = await sendBgRequest<AuthStatusResponseData>('GET_AUTH_STATUS', {}, messaging);
  if (identity.ok) account = identity.data;
  const settings = await sendBgRequest<SettingsResponseData>('GET_SETTINGS', {}, messaging);
  if (settings.ok) currentRepo = settings.data.repo ?? undefined;
  const verified = account?.authenticated && account.verified && account.username;
  if (verified && stored['onboardingComplete'] === true && currentRepo) {
    finished = true;
  } else if (step > 0) {
    if (verified) {
      await enterRepository();
      return;
    }
    step = 1;
    render();
    await refreshLogin();
    return;
  }
  render();
}

if (typeof document !== 'undefined') {
  const start = (): void => {
    void initOnboarding(document.getElementById('app') ?? document.body);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
}
