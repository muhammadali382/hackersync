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
  username: string;
  name?: string | undefined;
  avatarUrl?: string | undefined;
  scope: string;
  expiresAt?: number | undefined;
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
    const successState: AuthFlowState = {
      status: 'success',
      intervalSeconds: flow.intervalSeconds,
      expiresAt: flow.expiresAt,
    };
    await ctx.storage.set({ authFlow: successState });
    await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);

    // Verify token and fetch user identity
    const client = createGitHubClient({
      fetch: ctx.fetch,
      clock: ctx.clock,
      tokenProvider: () => pollRes.token,
    });

    const userRes = await client.get<{
      login: string;
      name?: string | null;
      avatar_url?: string | null;
    }>('/user');

    const authData: AuthState = {
      token: pollRes.token,
      username: userRes.ok ? userRes.value.login : 'user',
      ...(userRes.ok && userRes.value.name ? { name: userRes.value.name } : {}),
      ...(userRes.ok && userRes.value.avatar_url ? { avatarUrl: userRes.value.avatar_url } : {}),
      scope: pollRes.scope,
      ...(pollRes.expiresAt !== undefined ? { expiresAt: pollRes.expiresAt } : {}),
    };

    await ctx.storage.set({ auth: authData });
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
  await ctx.storage.remove(['auth', 'authFlow', 'selectedRepo']);
  await ctx.alarms.clear(GITHUB_AUTH_ALARM_NAME);
}
