/**
 * src/ui/options/dev-harness.ts
 *
 * Developer smoke harness rendered in Options UI only when HACKERSYNC_DEV=1.
 * Bound by QUALITY §4.3: Enforces sandbox repo check before allowing smoke push.
 */

import { messagingPort } from '../../platform/messaging.ts';
import { normalizeSlug } from '../../shared/domain.ts';

export function mountDevHarness(container: HTMLElement): void {
  const root = document.createElement('div');
  root.id = 'dev-smoke-harness';
  root.setAttribute(
    'style',
    'margin-top: 2rem; padding: 1rem; border: 2px dashed #f59e0b; background: #fffbeb; border-radius: 8px; font-family: monospace;'
  );

  const title = document.createElement('h2');
  title.textContent = 'HackerSync GitHub Smoke Harness (DEV BUILD)';
  title.setAttribute('style', 'margin-top: 0; color: #b45309;');
  root.appendChild(title);

  const statusBox = document.createElement('pre');
  statusBox.id = 'dev-harness-status';
  statusBox.setAttribute(
    'style',
    'padding: 0.5rem; background: #fef3c7; border: 1px solid #fcd34d; border-radius: 4px; min-height: 48px; max-height: 200px; overflow: auto;'
  );
  statusBox.textContent = 'Ready. Click a dev action below.';
  root.appendChild(statusBox);

  const controls = document.createElement('div');
  controls.setAttribute('style', 'display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 1rem;');

  function log(msg: string) {
    statusBox.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  }

  // 1. Connect GitHub
  const btnConnect = document.createElement('button');
  btnConnect.textContent = 'Connect GitHub';
  btnConnect.onclick = async () => {
    log('Initiating GitHub Device Flow...');
    const res = (await messagingPort.send({
      v: 1,
      id: `dev-${Date.now()}`,
      type: 'GITHUB_LOGIN_START',
      payload: { scope: 'repo' },
    })) as {
      ok: boolean;
      data?: { verificationUri?: string; displayCode?: string };
      error?: { message: string };
    };
    if (res.ok && res.data) {
      log(
        `Device code issued! Open ${res.data.verificationUri} and enter code: ${res.data.displayCode}`
      );
    } else {
      log(`Error: ${res.error?.message ?? 'unknown'}`);
    }
  };
  controls.appendChild(btnConnect);

  // 2. Check Login Status
  const btnStatus = document.createElement('button');
  btnStatus.textContent = 'Check Login Status';

  const btnRetryVerify = document.createElement('button');
  btnRetryVerify.id = 'dev-retry-verify';
  btnRetryVerify.textContent = 'Retry Identity Verification';
  btnRetryVerify.setAttribute('style', 'display: none;');

  async function checkAuthStatus() {
    log('Checking auth status...');
    const authRes = (await messagingPort.send({
      v: 1,
      id: `dev-${Date.now()}`,
      type: 'GET_AUTH_STATUS',
      payload: {},
    })) as {
      ok: boolean;
      data?: {
        authenticated: boolean;
        verified?: boolean;
        username?: string | null;
        user?: { username: string | null; scope: string };
      };
    };
    if (authRes.ok && authRes.data?.authenticated) {
      if (authRes.data.verified === false) {
        log('connected, verifying identity...');
        btnRetryVerify.setAttribute('style', 'display: inline-block;');
      } else if (authRes.data.user) {
        btnRetryVerify.setAttribute('style', 'display: none;');
        log(`Authenticated as @${authRes.data.user.username} (scope: ${authRes.data.user.scope})`);
      }
    } else {
      btnRetryVerify.setAttribute('style', 'display: none;');
      const flowRes = (await messagingPort.send({
        v: 1,
        id: `dev-${Date.now()}`,
        type: 'GITHUB_LOGIN_STATUS',
        payload: {},
      })) as { ok: boolean; data?: { status: string } };
      log(`Flow status: ${flowRes.data?.status || 'idle'}`);
    }
  }

  btnStatus.onclick = checkAuthStatus;
  btnRetryVerify.onclick = async () => {
    log('Retrying identity verification via GITHUB_VERIFY...');
    const verifyRes = (await messagingPort.send({
      v: 1,
      id: `dev-${Date.now()}`,
      type: 'GITHUB_VERIFY',
      payload: {},
    })) as {
      ok: boolean;
      data?: { verified: boolean; username: string };
      error?: { message: string };
    };

    if (verifyRes.ok && verifyRes.data?.verified) {
      log(`Identity verified as @${verifyRes.data.username}`);
    } else {
      log(`Identity verification failed: ${verifyRes.error?.message ?? 'unknown'}`);
    }
    await checkAuthStatus();
  };
  controls.appendChild(btnStatus);
  controls.appendChild(btnRetryVerify);

  // 3. List Repos
  const repoSelect = document.createElement('select');
  repoSelect.id = 'dev-repo-select';
  repoSelect.setAttribute('style', 'max-width: 200px;');
  const defaultOption = document.createElement('option');
  defaultOption.textContent = '-- Select Repo --';
  defaultOption.value = '';
  repoSelect.appendChild(defaultOption);

  const btnList = document.createElement('button');
  btnList.textContent = 'List Repos';
  btnList.onclick = async () => {
    log('Fetching repositories...');
    const res = (await messagingPort.send({
      v: 1,
      id: `dev-${Date.now()}`,
      type: 'LIST_REPOS',
      payload: {},
    })) as {
      ok: boolean;
      data?: { repos: Array<{ name: string; owner: string; fullName: string; private: boolean }> };
      error?: { message: string };
    };
    if (res.ok && res.data) {
      repoSelect.replaceChildren(defaultOption);
      for (const r of res.data.repos) {
        const opt = document.createElement('option');
        opt.value = `${r.owner}/${r.name}`;
        opt.textContent = `${r.fullName} (${r.private ? 'private' : 'public'})`;
        repoSelect.appendChild(opt);
      }
      log(`Loaded ${res.data.repos.length} repositories.`);
    } else {
      log(`Error: ${res.error?.message ?? 'unknown'}`);
    }
  };
  controls.appendChild(btnList);
  controls.appendChild(repoSelect);

  // 4. Select Repo
  const btnSelect = document.createElement('button');
  btnSelect.textContent = 'Select Repo';
  btnSelect.onclick = async () => {
    const val = repoSelect.value;
    if (!val) {
      log('Please select a repository from the list first.');
      return;
    }
    const [owner, name] = val.split('/');
    if (!owner || !name) return;
    log(`Selecting repo ${val}...`);
    const res = (await messagingPort.send({
      v: 1,
      id: `dev-${Date.now()}`,
      type: 'SELECT_REPO',
      payload: { owner, name },
    })) as {
      ok: boolean;
      data?: { repo: { isEmpty: boolean; canPush: boolean } };
      error?: { message: string };
    };
    if (res.ok && res.data) {
      log(
        `Selected repo: ${val} (empty: ${res.data.repo.isEmpty}, push: ${res.data.repo.canPush})`
      );
    } else {
      log(`Error: ${res.error?.message ?? 'unknown'}`);
    }
  };
  controls.appendChild(btnSelect);

  // 5. Push Smoke Files (Sandbox Only) with configurable problem slug (Item 10)
  const slugInput = document.createElement('input');
  slugInput.id = 'dev-slug-input';
  slugInput.type = 'text';
  slugInput.value = 'p2-smoke';
  slugInput.placeholder = 'problem-slug';
  slugInput.setAttribute('style', 'max-width: 140px; padding: 2px 4px;');

  const btnPushSmoke = document.createElement('button');
  btnPushSmoke.textContent = 'Push Smoke Files (Sandbox)';
  btnPushSmoke.setAttribute('style', 'font-weight: bold; background: #d97706; color: white;');
  btnPushSmoke.onclick = async () => {
    const val = repoSelect.value;
    if (!val) {
      log('Select a sandbox repository first.');
      return;
    }
    const parts = val.split('/');
    const owner = parts[0];
    const name = parts[1];
    if (!name || !name.toLowerCase().includes('sandbox')) {
      log(
        `ABORTED: Repository '${val}' does not contain 'sandbox' in its name. Safety guardrail enforced.`
      );
      return;
    }

    const rawSlug = slugInput.value.trim() || 'p2-smoke';
    const norm = normalizeSlug(rawSlug);
    if (!norm.ok) {
      log(`ABORTED: Invalid slug '${rawSlug}'. Must match slug rules (^[a-z0-9][a-z0-9-]*$).`);
      return;
    }
    const slug = norm.value;

    log(`Pushing smoke files for slug '${slug}' to ${val}...`);
    const res = (await messagingPort.send({
      v: 1,
      id: `dev-${Date.now()}`,
      type: 'DEV_PUSH_SMOKE',
      payload: { owner, repo: name, slug },
    })) as {
      ok: boolean;
      data?: { result: { status: string; commitSha?: string } };
      error?: { message: string };
    };
    if (res.ok && res.data) {
      log(
        `Smoke files pushed successfully! Status: ${res.data.result.status}, commitSha: ${res.data.result.commitSha || 'noop'}`
      );
    } else {
      log(`Push error: ${res.error?.message ?? 'unknown'}`);
    }
  };
  controls.appendChild(slugInput);
  controls.appendChild(btnPushSmoke);

  // 6. Logout
  const btnLogout = document.createElement('button');
  btnLogout.textContent = 'Logout';
  btnLogout.onclick = async () => {
    log('Logging out...');
    await messagingPort.send({
      v: 1,
      id: `dev-${Date.now()}`,
      type: 'GITHUB_LOGOUT',
      payload: {},
    });
    log('Logged out. Credentials cleared.');
  };
  controls.appendChild(btnLogout);

  root.appendChild(controls);
  container.appendChild(root);
}
