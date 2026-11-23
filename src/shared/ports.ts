// ============================================================================
// Core / Platform Port Interfaces
// ============================================================================
// Ports define pure abstract boundaries for WebExtension platform capabilities.
// Implementations live in src/platform/ and test fakes live in tests/fakes/.
//
// Rules:
// - Type declarations and interfaces ONLY (zero runtime code, zero dependencies).
// - No imports from other src/ layers.
// ============================================================================

import type { Result } from './result.ts';
import type { ErrorCode } from './errors.ts';

// ----------------------------------------------------------------------------
// Storage Port
// ----------------------------------------------------------------------------

export interface StorageChange<T = unknown> {
  oldValue?: T | undefined;
  newValue?: T | undefined;
}

export type StorageChanges = Record<string, StorageChange>;

export type StorageChangeListener = (changes: StorageChanges) => void;

export interface StoragePort {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
  onChanged(listener: StorageChangeListener): () => void;
}

// ----------------------------------------------------------------------------
// Alarms Port
// ----------------------------------------------------------------------------

export interface AlarmCreateInfo {
  when?: number | undefined;
  delayInMinutes?: number | undefined;
  periodInMinutes?: number | undefined;
}

export interface AlarmInfo {
  name: string;
  scheduledTime: number;
  periodInMinutes?: number | undefined;
}

export type AlarmListener = (alarm: AlarmInfo) => void;

export interface AlarmsPort {
  create(name: string, alarmInfo: AlarmCreateInfo): Promise<void>;
  clear(name: string): Promise<boolean>;
  get(name: string): Promise<AlarmInfo | undefined>;
  onAlarm(listener: AlarmListener): () => void;
}

// ----------------------------------------------------------------------------
// Notifications Port
// ----------------------------------------------------------------------------

export interface NotificationsPort {
  show(id: string, title: string, message: string): Promise<string>;
  clear(id: string): Promise<boolean>;
}

// ----------------------------------------------------------------------------
// Messaging Port
// ----------------------------------------------------------------------------

// TODO (P1-T6): Replace unknown payload and response types with typed message contracts validated with zod schemas.
export type MessageHandler = (message: unknown, sender?: unknown) => Promise<unknown> | unknown;

export interface MessagingPort {
  send<TResponse = unknown>(message: unknown): Promise<TResponse>;
  onMessage(handler: MessageHandler): () => void;
}

// ----------------------------------------------------------------------------
// Badge Port
// ----------------------------------------------------------------------------

export type BadgeColor = string | [number, number, number, number];

export interface BadgePort {
  setText(text: string | null): Promise<void>;
  setColor(color: BadgeColor): Promise<void>;
}

// ----------------------------------------------------------------------------
// Clock Port
// ----------------------------------------------------------------------------

export interface ClockPort {
  now(): number;
}

// ----------------------------------------------------------------------------
// Random Port
// ----------------------------------------------------------------------------

export interface RandomPort {
  randomId(): string;
}

// ----------------------------------------------------------------------------
// Committer Port (Git Data / GitHub Commit Engine)
// ----------------------------------------------------------------------------

export interface CommitParams {
  owner: string;
  repo: string;
  branch?: string | undefined;
  files: Array<{ path: string; content: string }>;
  message: string;
  nameDir?: string | undefined;
  ownedFolders?: Set<string> | undefined;
}

export interface CommitResult {
  status: 'committed' | 'noop';
  commitSha?: string | undefined;
  treeSha?: string | undefined;
  url?: string | undefined;
}

export interface Committer {
  commit(params: CommitParams): Promise<Result<CommitResult, ErrorCode>>;
  bootstrapEmptyRepo(repo: {
    owner: string;
    name: string;
    defaultBranch?: string | undefined;
  }): Promise<Result<void, ErrorCode>>;
}
