/**
 * src/background/auth-flow.ts
 *
 * Background orchestration for GitHub OAuth Device Flow (RFC 8628).
 * Purely driven by injected AlarmsPort and StoragePort; zero setTimeout/setInterval.
 * Conforms to QUALITY.md §4.1: Ephemeral device_code deleted on all terminal states.
 */

import { type Result, ok, err } from '../shared/result.ts';
import { ErrorCode } from '../shared/errors.ts';
import type { AlarmsPort, ClockPort, StoragePort } from '../shared/ports.ts';
import { GITHUB_AUTH_ALARM_NAME, GITHUB_CLIENT_ID } from '../shared/constants.ts';
import { startDeviceFlow, pollDeviceFlow } from '../adapters/github/auth.ts';
import { createGitHubClient } from '../adapters/github/api.ts';
import { UserResponseSchema } from '../adapters/github/schemas.ts';

export interface AuthFlowState {
  status: 'idle' | 'pending' | 'slow_down' | 'success' | 'expired' | 'denied' | 'error';
  deviceCode?: string | undefined;
  userCode?: string | undefined;
  displayCode?: string | undefined;
  verificationUri?: string | undefined;
  intervalSeconds: number;
  expiresAt: number;
  error?: string | undefined;
}

export interface AuthState {
  token: string;
  username: string | null;
  name?: string | undefined;
  avatarUrl?: string | undefined;
  scope: string;
  tokenType?: string | undefined;
  expiresAt?: number | undefined;
  verified: boolean;
}

export interface AuthFlowContext {
  storage: StoragePort;
  alarms: AlarmsPort;
  clock: ClockPort;
  fetch?: typeof globalThis.fetch | undefined;
  clientId?: string | undefined;
  deviceCodeUrl?: string | undefined;
  tokenUrl?: string | undefined;
}

export async function getAuthFlowState(storage: StoragePort): Promise<AuthFlowState> {
  const data = await storage.get('authFlow');
  const flow = data['authFlow'] as AuthFlowState | undefined;
  if (!flow) {
    return {
      status: 'idle',
      intervalSeconds: 5,
      expiresAt: 0,
    };
  }
  return flow;
}

export async function getAuthState(storage: StoragePort): Promise<AuthState | null> {
  const data = await storage.get('auth');
  return (data['auth'] as AuthState | undefined) ?? null;
}

export async function startAuthFlow(
  ctx: AuthFlowContext,
  scope = 'repo'
): Promise<Result<AuthFlowState, { code: ErrorCode; message: string }>> {
  const initRes = await startDeviceFlow({
    fetch: ctx.fetch,
    clientId: ctx.clientId ?? GITHUB_CLIENT_ID,
    scope,
    ...(ctx.deviceCodeUrl ? { deviceCodeUrl: ctx.deviceCodeUrl } : {}),
  });

  if (!initRes.ok) {
    return err(initRes.error);
  }

  const { deviceCode, userCode, verificationUri, expiresIn, interval } = initRes.value;
  const now = ctx.clock.now();
  const expiresAt = now + expiresIn * 1000;

  const flowState: AuthFlowState = {
    status: 'pending',
    deviceCode,
    userCode,
    displayCode: userCode,
    verificationUri,
    intervalSeconds: interval,
    expiresAt,
  };

  await ctx.storage.set({ authFlow: flowState });

  await ctx.alarms.create(GITHUB_AUTH_ALARM_NAME, {
    when: now + interval * 1000,
  });

  return ok(flowState);
}

export async function handleAuthAlarm(ctx: AuthFlowContext): Promise<void> {
  const existingAuth = await getAuthState(ctx.storage);
  if (existingAuth && existingAuth.token) {
    await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);
    const flow = await getAuthFlowState(ctx.storage);
    if (flow.deviceCode) {
      await ctx.storage.set({
        authFlow: {
          status: 'idle',
          intervalSeconds: 5,
          expiresAt: 0,
        },
      });
    }
    return;
  }

  const flow = await getAuthFlowState(ctx.storage);

  if (!flow.deviceCode || (flow.status !== 'pending' && flow.status !== 'slow_down')) {
    await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);
    return;
  }

  const now = ctx.clock.now();
  if (now >= flow.expiresAt) {
    const expiredState: AuthFlowState = {
      status: 'expired',
      intervalSeconds: flow.intervalSeconds,
      expiresAt: flow.expiresAt,
      ...(flow.verificationUri ? { verificationUri: flow.verificationUri } : {}),
    };
    await ctx.storage.set({ authFlow: expiredState });
    await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);
    return;
  }

  const pollRes = await pollDeviceFlow({
    fetch: ctx.fetch,
    clientId: ctx.clientId ?? GITHUB_CLIENT_ID,
    deviceCode: flow.deviceCode,
    clock: ctx.clock,
    currentIntervalSeconds: flow.intervalSeconds,
    ...(ctx.tokenUrl ? { tokenUrl: ctx.tokenUrl } : {}),
  });

  if (pollRes.status === 'pending') {
    await ctx.alarms.create(GITHUB_AUTH_ALARM_NAME, {
      when: now + flow.intervalSeconds * 1000,
    });
    return;
  }

  if (pollRes.status === 'slow_down') {
    flow.status = 'slow_down';
    flow.intervalSeconds = pollRes.newIntervalSeconds;
    await ctx.storage.set({ authFlow: flow });
    await ctx.alarms.create(GITHUB_AUTH_ALARM_NAME, {
      when: now + flow.intervalSeconds * 1000,
    });
    return;
  }

  // Terminal states: deviceCode MUST be permanently deleted immediately
  if (pollRes.status === 'expired') {
    const termState: AuthFlowState = {
      status: 'expired',
      intervalSeconds: flow.intervalSeconds,
      expiresAt: flow.expiresAt,
    };
    await ctx.storage.set({ authFlow: termState });
    await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);
    return;
  }

  if (pollRes.status === 'denied') {
    const termState: AuthFlowState = {
      status: 'denied',
      intervalSeconds: flow.intervalSeconds,
      expiresAt: flow.expiresAt,
    };
    await ctx.storage.set({ authFlow: termState });
    await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);
    return;
  }

  if (pollRes.status === 'error') {
    if (pollRes.code === ErrorCode.NETWORK) {
      // Temporary network error during poll: reschedule next poll until expiry
      await ctx.alarms.create(GITHUB_AUTH_ALARM_NAME, {
        when: now + flow.intervalSeconds * 1000,
      });
      return;
    }

    const termState: AuthFlowState = {
      status: 'error',
      intervalSeconds: flow.intervalSeconds,
      expiresAt: flow.expiresAt,
      error: pollRes.message,
    };
    await ctx.storage.set({ authFlow: termState });
    await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);
    return;
  }

  if (pollRes.status === 'success') {
    // 1. Write initial auth key with verified: false and username: null FIRST (Item 7)
    const initialAuth: AuthState = {
      token: pollRes.token,
      username: null,
      scope: pollRes.scope,
      tokenType: pollRes.tokenType || 'bearer',
      verified: false,
      ...(pollRes.expiresAt !== undefined ? { expiresAt: pollRes.expiresAt } : {}),
    };
    await ctx.storage.set({ auth: initialAuth });

    // 2. Clear device-flow state and alarm (Item 7)
    const successState: AuthFlowState = {
      status: 'success',
      intervalSeconds: flow.intervalSeconds,
      expiresAt: flow.expiresAt,
    };
    await ctx.storage.set({ authFlow: successState });
    await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);

    // 3. Call /user: verify token and fetch user identity
    const client = createGitHubClient({
      fetch: ctx.fetch,
      clock: ctx.clock,
      tokenProvider: () => pollRes.token,
    });

    let userRes;
    try {
      userRes = await client.get('/user', {}, UserResponseSchema);
    } catch {
      // Network error: keep auth with verified: false (never 'user')
      return;
    }

    if (!userRes.ok) {
      if (userRes.error.status === 401 || userRes.error.code === ErrorCode.NEEDS_AUTH) {
        // If 401: remove auth and set error NEEDS_AUTH
        await ctx.storage.remove(['auth']);
        const errorState: AuthFlowState = {
          status: 'error',
          intervalSeconds: flow.intervalSeconds,
          expiresAt: flow.expiresAt,
          error: ErrorCode.NEEDS_AUTH,
        };
        await ctx.storage.set({ authFlow: errorState });
        return;
      }
      // Other error (network error or 5xx): keep auth with verified: false (never 'user')
      return;
    }

    // 200 OK: update auth with username and verified: true
    const updatedAuth: AuthState = {
      ...initialAuth,
      username: userRes.value.login,
      name: userRes.value.name ?? undefined,
      avatarUrl: userRes.value.avatar_url ?? undefined,
      verified: true,
    };
    await ctx.storage.set({ auth: updatedAuth });
  }
}

export async function cancelAuthFlow(ctx: AuthFlowContext): Promise<void> {
  const idleState: AuthFlowState = {
    status: 'idle',
    intervalSeconds: 5,
    expiresAt: 0,
  };
  await ctx.storage.set({ authFlow: idleState });
  await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);
}

export async function logout(ctx: AuthFlowContext): Promise<void> {
  // Clear settings.repo (keeping other settings) in addition to auth (Item 8)
  const settingsData = await ctx.storage.get(['settings']);
  if (settingsData['settings']) {
    const currentSettings = { ...(settingsData['settings'] as Record<string, unknown>) };
    delete currentSettings['repo'];
    await ctx.storage.set({ settings: currentSettings });
  }
  await ctx.storage.remove(['auth', 'authFlow', 'selectedRepo']);
  await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);
}
