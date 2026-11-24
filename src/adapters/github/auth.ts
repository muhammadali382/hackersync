/**
 * src/adapters/github/auth.ts
 *
 * GitHub OAuth Device Flow (RFC 8628) client implementation.
 * Grounded in empirical Spike 2 evidence (ADR-0002).
 * Validates responses using strict Zod schemas (D8).
 */

import '../../shared/zod-config.ts';
import { type Result, ok, err } from '../../shared/result.ts';
import { ErrorCode } from '../../shared/errors.ts';
import type { ClockPort } from '../../shared/ports.ts';
import { GITHUB_CLIENT_ID } from '../../shared/constants.ts';
import { redactString } from '../../shared/logger.ts';
import { DeviceCodeResponseSchema, TokenPollResponseSchema } from './schemas.ts';

export interface DeviceCodeInit {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export type DevicePollResult =
  | { status: 'pending' }
  | { status: 'slow_down'; newIntervalSeconds: number }
  | { status: 'expired' }
  | { status: 'denied' }
  | {
      status: 'success';
      token: string;
      tokenType: string;
      scope: string;
      expiresAt?: number | undefined;
    }
  | { status: 'error'; code: ErrorCode; message: string };

export interface StartDeviceFlowOptions {
  fetch?: typeof globalThis.fetch | undefined;
  clientId?: string | undefined;
  scope?: string | undefined;
  deviceCodeUrl?: string | undefined;
}

export interface PollDeviceFlowOptions {
  fetch?: typeof globalThis.fetch | undefined;
  clientId?: string | undefined;
  deviceCode: string;
  clock: ClockPort;
  currentIntervalSeconds?: number | undefined;
  tokenUrl?: string | undefined;
}

const DEFAULT_DEVICE_CODE_URL = 'https://github.com/login/device/code';
const DEFAULT_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';

export async function startDeviceFlow(
  options?: StartDeviceFlowOptions
): Promise<Result<DeviceCodeInit, { code: ErrorCode; message: string }>> {
  const fetchFn = options?.fetch ?? globalThis.fetch;
  const clientId = options?.clientId ?? GITHUB_CLIENT_ID;
  const scope = options?.scope ?? 'repo';
  const url = options?.deviceCodeUrl ?? DEFAULT_DEVICE_CODE_URL;

  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        scope,
      }),
      cache: 'no-store',
    });

    if (!res.ok) {
      return err({
        code: res.status >= 500 ? ErrorCode.NETWORK : ErrorCode.UNKNOWN,
        message: `Failed to initiate device flow (HTTP ${res.status})`,
      });
    }

    let rawJson: unknown;
    try {
      rawJson = await res.json();
    } catch {
      return err({
        code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
        message: 'Invalid JSON response from device code endpoint',
      });
    }

    const parsed = DeviceCodeResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      const fieldPaths = parsed.error.issues
        .map((i) => (i.path.length > 0 ? i.path.join('.') : 'root'))
        .join(', ');
      return err({
        code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
        message: `Invalid response from GitHub device code endpoint at: ${fieldPaths}`,
      });
    }

    const data = parsed.data;
    return ok({
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUri: data.verification_uri,
      expiresIn: data.expires_in ?? 900,
      interval: data.interval ?? 5,
    });
  } catch (netErr) {
    return err({
      code: ErrorCode.NETWORK,
      message: redactString(netErr instanceof Error ? netErr.message : 'Network error'),
    });
  }
}

export async function pollDeviceFlow(options: PollDeviceFlowOptions): Promise<DevicePollResult> {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const clientId = options.clientId ?? GITHUB_CLIENT_ID;
  const url = options.tokenUrl ?? DEFAULT_ACCESS_TOKEN_URL;
  const clock = options.clock;
  const currentInterval = options.currentIntervalSeconds ?? 5;

  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        device_code: options.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
      cache: 'no-store',
    });

    let rawJson: unknown;
    try {
      rawJson = await res.json();
    } catch {
      return {
        status: 'error',
        code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
        message: 'Invalid JSON response from token endpoint',
      };
    }

    const parsed = TokenPollResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      const fieldPaths = parsed.error.issues
        .map((i) => (i.path.length > 0 ? i.path.join('.') : 'root'))
        .join(', ');
      return {
        status: 'error',
        code: ErrorCode.ADAPTER_SCHEMA_MISMATCH,
        message: `Invalid response from token endpoint at: ${fieldPaths}`,
      };
    }

    const data = parsed.data;

    if (data.access_token) {
      const expiresAt = data.expires_in ? clock.now() + data.expires_in * 1000 : undefined;

      return {
        status: 'success',
        token: data.access_token,
        tokenType: data.token_type ?? 'bearer',
        scope: data.scope ?? '',
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      };
    }

    switch (data.error) {
      case 'authorization_pending':
        return { status: 'pending' };
      case 'slow_down': {
        const addedInterval = data.interval ? data.interval : currentInterval + 5;
        return { status: 'slow_down', newIntervalSeconds: addedInterval };
      }
      case 'expired_token':
        return { status: 'expired' };
      case 'access_denied':
        return { status: 'denied' };
      default:
        return {
          status: 'error',
          code: ErrorCode.UNKNOWN,
          message: redactString(data.error ?? 'Unknown OAuth error'),
        };
    }
  } catch (netErr) {
    return {
      status: 'error',
      code: ErrorCode.NETWORK,
      message: redactString(netErr instanceof Error ? netErr.message : 'Network error'),
    };
  }
}
