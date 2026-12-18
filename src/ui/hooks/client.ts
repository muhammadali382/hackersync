/**
 * src/ui/hooks/client.ts
 *
 * Typed messaging & storage client helpers for UI surfaces (P5-T2).
 * Imports strictly from shared/ and platform/messaging|storage per D19.
 */

import { messagingPort } from '../../platform/messaging.ts';
import { storagePort } from '../../platform/storage.ts';
import { ErrorCode } from '../../shared/errors.ts';
import type { KnownRequestType, ResponseMessage } from '../../shared/messages.ts';
import type { MessagingPort, StorageChanges, StoragePort } from '../../shared/ports.ts';

export interface UiHistoryItem {
  readonly id: string;
  readonly submissionId: string;
  readonly slug: string;
  readonly title: string;
  readonly languageLabel: string;
  readonly status: 'synced' | 'noop' | 'failed' | 'skipped';
  readonly commitUrl?: string | undefined;
  readonly errorCode?: ErrorCode | undefined;
  readonly message?: string | undefined;
  readonly acceptedAt?: number | undefined;
  readonly at: number;
}

let requestSeq = 0;

export function nextRequestId(prefix = 'ui'): string {
  requestSeq += 1;
  return `${prefix}-${Date.now()}-${requestSeq}`;
}

export async function sendBgRequest<TData = unknown>(
  type: KnownRequestType,
  payload: Record<string, unknown> = {},
  messaging: MessagingPort = messagingPort
): Promise<
  | { readonly ok: true; readonly data: TData }
  | {
      readonly ok: false;
      readonly code: ErrorCode;
      readonly message: string;
      readonly thrown?: boolean;
    }
> {
  try {
    const res = await messaging.send<ResponseMessage>({
      v: 1,
      id: nextRequestId(type.toLowerCase()),
      type,
      payload,
    });
    if (!res || !res.ok) {
      const code = (res?.error?.code as ErrorCode | undefined) ?? ErrorCode.UNKNOWN;
      const message = res?.error?.message ?? 'Request failed';
      return { ok: false, code, message };
    }
    return { ok: true, data: res.data as TData };
  } catch (caught) {
    return {
      ok: false,
      code: ErrorCode.NETWORK,
      message: caught instanceof Error ? caught.message : String(caught),
      thrown: true,
    };
  }
}

export async function readRecentHistory(
  storage: StoragePort = storagePort,
  limit = 5
): Promise<UiHistoryItem[]> {
  if (
    storage === storagePort &&
    typeof (globalThis as Record<string, unknown>)['browser'] === 'undefined'
  ) {
    return [];
  }
  const raw = await storage.get(['history']);
  const list = raw['history'];
  if (!Array.isArray(list)) {
    return [];
  }
  const items: UiHistoryItem[] = [];
  for (const item of list) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      if (
        typeof rec['id'] === 'string' &&
        typeof rec['title'] === 'string' &&
        typeof rec['languageLabel'] === 'string' &&
        typeof rec['status'] === 'string'
      ) {
        items.push({
          id: rec['id'],
          submissionId: typeof rec['submissionId'] === 'string' ? rec['submissionId'] : '',
          slug: typeof rec['slug'] === 'string' ? rec['slug'] : '',
          title: rec['title'],
          languageLabel: rec['languageLabel'],
          status: rec['status'] as UiHistoryItem['status'],
          commitUrl: typeof rec['commitUrl'] === 'string' ? rec['commitUrl'] : undefined,
          errorCode:
            typeof rec['errorCode'] === 'string' ? (rec['errorCode'] as ErrorCode) : undefined,
          message: typeof rec['message'] === 'string' ? rec['message'] : undefined,
          acceptedAt: typeof rec['acceptedAt'] === 'number' ? rec['acceptedAt'] : undefined,
          at: typeof rec['at'] === 'number' ? rec['at'] : 0,
        });
      }
    }
    if (items.length >= limit) break;
  }
  return items;
}

export function subscribeStorageKeys(
  keys: readonly string[],
  onChange: (changes: StorageChanges) => void,
  storage: StoragePort = storagePort
): () => void {
  const keySet = new Set(keys);
  return storage.onChanged((changes) => {
    for (const k of Object.keys(changes)) {
      if (keySet.has(k)) {
        onChange(changes);
        return;
      }
    }
  });
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
