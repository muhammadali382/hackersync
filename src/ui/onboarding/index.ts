/**
 * src/ui/onboarding/index.ts
 *
 * 4-step Onboarding wizard: Welcome -> GitHub Device Flow -> Repo Picker/Creator -> Folder Preview (P5-T3).
 */

import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import { isValidNameDir, normalizeSlug, type Settings } from '../../shared/domain.ts';
import type {
  AuthStatusResponseData,
  GitHubLoginStartResponseData,
  GitHubLoginStatusResponseData,
  ListReposResponseData,
  SettingsResponseData,
} from '../../shared/messages.ts';
import type { MessagingPort, StoragePort } from '../../shared/ports.ts';
import { clearChildren, el } from '../components/dom.ts';
import { createErrorBanner } from '../components/error-banner.ts';
import {
  createBanner,
  createButton,
  createCard,
  createStepper,
  type StepItem,
} from '../components/primitives.ts';
import { sendBgRequest } from '../hooks/client.ts';

const ONBOARDING_STEPS: readonly StepItem[] = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'github', label: 'GitHub' },
  { id: 'repo', label: 'Repository' },
  { id: 'preview', label: 'Preview' },
];

export interface OnboardingState {
  step: number;
  deviceCode?: GitHubLoginStartResponseData | undefined;
  authStatus?: AuthStatusResponseData | undefined;
  repos?: ListReposResponseData['repos'] | undefined;
  settings?: Settings | undefined;
  errorMsg?: string | undefined;
  publicAck: boolean;
  finished: boolean;
}

export async function initOnboarding(
  root: HTMLElement,
  messaging: MessagingPort = messagingPort,
  storage: StoragePort = storagePort
): Promise<void> {
  const stored = await storage.get(['onboardingStep']);
  const initialStep =
    typeof stored['onboardingStep'] === 'number' &&
    stored['onboardingStep'] >= 0 &&
    stored['onboardingStep'] < ONBOARDING_STEPS.length
      ? stored['onboardingStep']
      : 0;

  const state: OnboardingState = {
    step: initialStep,
    publicAck: false,
    finished: false,
  };

  async function setStep(next: number): Promise<void> {
    state.step = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, next));
    state.errorMsg = undefined;
    await storage.set({ onboardingStep: state.step });
    render();
  }

  async function refreshData(): Promise<void> {
    const authRes = await sendBgRequest<AuthStatusResponseData>('GET_AUTH_STATUS', {}, messaging);
    if (authRes.ok) state.authStatus = authRes.data;

    const settingsRes = await sendBgRequest<SettingsResponseData>('GET_SETTINGS', {}, messaging);
    if (settingsRes.ok) state.settings = settingsRes.data;
  }

  function renderWelcomeStep(): HTMLElement {
    return createCard(
      'Welcome to HackerSync',
      el('p', {
        text: 'HackerSync automatically syncs your accepted HackerRank practice solutions and generated READMEs to a GitHub repository of your choice.',
      }),
      createBanner({
        tone: 'info',
        title: 'Privacy & Unofficial Notice',
        message:
          'HackerSync is an unofficial extension. It uses your existing HackerRank browser session read-only and sends code only to the GitHub repository you select.',
      }),
      el(
        'div',
        { className: 'hs-row-between' },
        el('span', { className: 'hs-muted', text: 'Private repos are used by default.' }),
        createButton({
          id: 'onboarding-next-welcome',
          label: 'Get Started',
          variant: 'primary',
          onClick: () => {
            void setStep(1);
          },
        })
      )
    );
  }

  function renderGitHubStep(): HTMLElement {
    const connected = state.authStatus?.authenticated === true;
    const content: HTMLElement[] = [];

    if (connected && state.authStatus) {
      content.push(
        createBanner({
          tone: 'success',
          title: `Connected as @${state.authStatus.username ?? 'github-user'}`,
          message: state.authStatus.verified
            ? 'GitHub identity verified.'
            : 'Token saved; click Verify if needed.',
        })
      );
    } else if (state.deviceCode) {
      content.push(
        el('p', { text: '1. Open GitHub verification page and enter this one-time code:' }),
        el('div', {
          id: 'onboarding-user-code',
          className: 'hs-code-box',
          text: state.deviceCode.displayCode ?? '',
        }),
        el('a', {
          href: state.deviceCode.verificationUri ?? 'https://github.com/login/device',
          target: '_blank',
          rel: 'noopener noreferrer',
          text: `Open ${state.deviceCode.verificationUri ?? 'https://github.com/login/device'}`,
        }),
        el(
          'div',
          { className: 'hs-row' },
          createButton({
            id: 'onboarding-poll-login',
            label: 'Check Authorization Status',
            variant: 'primary',
            onClick: async () => {
              const res = await sendBgRequest<GitHubLoginStatusResponseData>(
                'GITHUB_LOGIN_STATUS',
                {},
                messaging
              );
              if (!res.ok) {
                state.errorMsg = res.message;
              } else if (res.data.status === 'success') {
                state.deviceCode = undefined;
                await refreshData();
              } else if (res.data.status === 'expired' || res.data.status === 'error') {
                state.deviceCode = undefined;
                state.errorMsg = res.data.error ?? 'Device code expired. Start again.';
              } else {
                state.errorMsg = `Waiting for GitHub authorization (${res.data.status})...`;
              }
              render();
            },
          }),
          createButton({
            id: 'onboarding-cancel-login',
            label: 'Cancel',
            variant: 'ghost',
            onClick: async () => {
              await sendBgRequest('GITHUB_LOGIN_CANCEL', {}, messaging);
              state.deviceCode = undefined;
              render();
            },
          })
        )
      );
    } else {
      content.push(
        el('p', {
          text: 'Connect your GitHub account using OAuth Device Flow (no password or PAT copy-paste required).',
        }),
        createButton({
          id: 'onboarding-start-login',
          label: 'Connect GitHub',
          variant: 'primary',
          onClick: async () => {
            const res = await sendBgRequest<GitHubLoginStartResponseData>(
              'GITHUB_LOGIN_START',
              {},
              messaging
            );
            if (!res.ok) {
              state.errorMsg = res.message;
            } else {
              state.deviceCode = res.data;
              state.errorMsg = undefined;
            }
            render();
          },
        })
      );
    }

    return createCard(
      'Connect GitHub',
      ...content,
      el(
        'div',
        { className: 'hs-row-between' },
        createButton({
          id: 'onboarding-back-github',
          label: 'Back',
          onClick: () => {
            void setStep(0);
          },
        }),
        createButton({
          id: 'onboarding-next-github',
          label: 'Next',
          variant: 'primary',
          disabled: !connected,
          onClick: async () => {
            const reposRes = await sendBgRequest<ListReposResponseData>(
              'LIST_REPOS',
              { page: 1, perPage: 30 },
              messaging
            );
            if (reposRes.ok) {
              state.repos = reposRes.data.repos;
            }
            await setStep(2);
          },
        })
      )
    );
  }

  function renderRepoStep(): HTMLElement {
    const firstRepo = state.repos?.[0];
    const repoSelect = el('select', {
      id: 'onboarding-repo-select',
      className: 'hs-select',
      value: firstRepo ? `${firstRepo.owner}/${firstRepo.name}` : '',
    });
    for (const r of state.repos ?? []) {
      const opt = el('option', {
        value: `${r.owner}/${r.name}`,
        text: `${r.fullName} (${r.private ? 'private' : 'public'})`,
      });
      repoSelect.appendChild(opt);
    }

    const newRepoInput = el('input', {
      id: 'onboarding-new-repo-name',
      className: 'hs-input',
      type: 'text',
      placeholder: 'hackerrank-solutions',
      value: 'hackerrank-solutions',
    });

    const isPrivateCheck = el('input', {
      id: 'onboarding-new-repo-private',
      type: 'checkbox',
      checked: true,
    });

    const publicAckCheck = el('input', {
      id: 'onboarding-public-ack',
      type: 'checkbox',
      checked: state.publicAck,
      onChange: (ev) => {
        state.publicAck = (ev.target as HTMLInputElement).checked;
        render();
      },
    });

    const selectedRepo = state.settings?.repo;

    return createCard(
      'Choose Target Repository',
      selectedRepo
        ? createBanner({
            tone: 'success',
            title: `Selected: ${selectedRepo.owner}/${selectedRepo.name}`,
            message: `Branch: ${selectedRepo.branch} · Visibility: ${selectedRepo.private ? 'Private' : 'Public'}`,
          })
        : null,
      el('label', {
        className: 'hs-label',
        htmlFor: 'onboarding-repo-select',
        text: 'Existing repositories',
      }),
      el(
        'div',
        { className: 'hs-row' },
        repoSelect,
        createButton({
          id: 'onboarding-select-repo',
          label: 'Use Selected Repo',
          onClick: async () => {
            const val = (repoSelect as HTMLSelectElement).value;
            const [owner, name] = val.split('/');
            if (!owner || !name) return;
            const found = (state.repos ?? []).find((r) => r.owner === owner && r.name === name);
            if (found && !found.private && !state.publicAck) {
              state.errorMsg =
                'Please confirm public repository warning below before selecting a public repo.';
              render();
              return;
            }
            const res = await sendBgRequest('SELECT_REPO', { owner, name }, messaging);
            if (!res.ok) {
              state.errorMsg = res.message;
            } else {
              await refreshData();
            }
            render();
          },
        })
      ),
      el('hr'),
      el('label', {
        className: 'hs-label',
        htmlFor: 'onboarding-new-repo-name',
        text: 'Or create a new repository',
      }),
      newRepoInput,
      el(
        'label',
        { className: 'hs-row', htmlFor: 'onboarding-new-repo-private' },
        isPrivateCheck,
        el('span', { text: 'Private repository (recommended)' })
      ),
      el(
        'label',
        { className: 'hs-row', htmlFor: 'onboarding-public-ack' },
        publicAckCheck,
        el('span', {
          className: 'hs-muted',
          text: 'I understand public repositories expose synced solutions publicly.',
        })
      ),
      createButton({
        id: 'onboarding-create-repo',
        label: 'Create & Select Repo',
        variant: 'primary',
        onClick: async () => {
          const name = (newRepoInput as HTMLInputElement).value.trim();
          const isPrivate = (isPrivateCheck as HTMLInputElement).checked;
          if (!isPrivate && !state.publicAck) {
            state.errorMsg = 'Confirm the public repository warning before creating a public repo.';
            render();
            return;
          }
          const createRes = await sendBgRequest<{
            ok: boolean;
            repo: { owner: string; name: string; defaultBranch: string };
          }>('CREATE_REPO', { name, private: isPrivate }, messaging);
          if (!createRes.ok) {
            state.errorMsg = createRes.message;
            render();
            return;
          }
          await sendBgRequest(
            'SELECT_REPO',
            {
              owner: createRes.data.repo.owner,
              name: createRes.data.repo.name,
              branch: createRes.data.repo.defaultBranch,
            },
            messaging
          );
          await refreshData();
          render();
        },
      }),
      el(
        'div',
        { className: 'hs-row-between' },
        createButton({
          id: 'onboarding-back-repo',
          label: 'Back',
          onClick: () => {
            void setStep(1);
          },
        }),
        createButton({
          id: 'onboarding-next-repo',
          label: 'Next',
          variant: 'primary',
          disabled: !state.settings?.repo,
          onClick: () => {
            void setStep(3);
          },
        })
      )
    );
  }

  function renderPreviewStep(): HTMLElement {
    const sampleFolderRes = normalizeSlug('two_sum');
    const folder = sampleFolderRes.ok ? sampleFolderRes.value : 'two-sum';
    const currentNameDir = state.settings?.nameDir ?? '';
    const prefix = currentNameDir ? `${currentNameDir}/` : '';

    const nameDirInput = el('input', {
      id: 'onboarding-namedir-input',
      className: 'hs-input',
      type: 'text',
      placeholder: 'Optional subfolder prefix (e.g. hackerrank)',
      value: currentNameDir,
    });

    const previewPath = `${prefix}${folder}/Solution.py & ${prefix}${folder}/README.md`;

    return createCard(
      'Folder & README Preview',
      el('label', {
        className: 'hs-label',
        htmlFor: 'onboarding-namedir-input',
        text: 'Optional folder prefix (nameDir)',
      }),
      nameDirInput,
      el('p', {
        id: 'onboarding-path-preview',
        className: 'hs-mono',
        text: `Example path: ${previewPath}`,
      }),
      el('p', {
        className: 'hs-muted',
        text: `Problem statement inclusion: ${state.settings?.includeStatement ?? 'auto'} (${state.settings?.repo?.private ? 'included on private repo' : 'omitted on public repo'})`,
      }),
      state.finished
        ? createBanner({
            tone: 'success',
            title: 'Setup complete!',
            message:
              'HackerSync is ready. Solve any HackerRank practice problem to sync automatically.',
          })
        : null,
      el(
        'div',
        { className: 'hs-row-between' },
        createButton({
          id: 'onboarding-back-preview',
          label: 'Back',
          onClick: () => {
            void setStep(2);
          },
        }),
        createButton({
          id: 'onboarding-finish',
          label: 'Save & Finish',
          variant: 'primary',
          onClick: async () => {
            const val = (nameDirInput as HTMLInputElement).value.trim();
            if (!isValidNameDir(val)) {
              state.errorMsg =
                'Invalid folder prefix. Use lowercase alphanumeric segments separated by /.';
              render();
              return;
            }
            const res = await sendBgRequest('UPDATE_SETTINGS', { nameDir: val }, messaging);
            if (!res.ok) {
              state.errorMsg = res.message;
              render();
              return;
            }
            state.finished = true;
            await refreshData();
            render();
          },
        })
      )
    );
  }

  function render(): void {
    clearChildren(root);
    const page = el(
      'main',
      { id: 'onboarding-container', className: 'hs-page-container hs-stack' },
      el('h1', { text: 'HackerSync Setup' }),
      createStepper(ONBOARDING_STEPS, state.step),
      state.errorMsg
        ? createBanner({
            id: 'onboarding-error',
            tone: 'error',
            title: 'Attention',
            message: state.errorMsg,
          })
        : null,
      state.step === 0
        ? renderWelcomeStep()
        : state.step === 1
          ? renderGitHubStep()
          : state.step === 2
            ? renderRepoStep()
            : renderPreviewStep()
    );
    root.appendChild(page);
  }

  await refreshData();
  if (state.authStatus?.authenticated && state.step === 1) {
    state.step = 2;
  }
  if (!state.authStatus?.authenticated && state.errorMsg) {
    root.appendChild(createErrorBanner(state.errorMsg as never));
  }
  render();
}

if (typeof document !== 'undefined') {
  const start = (): void => {
    const app = document.getElementById('app') ?? document.body;
    void initOnboarding(app);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
}
