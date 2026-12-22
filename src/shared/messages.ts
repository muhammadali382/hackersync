/**
 * src/shared/messages.ts
 *
 * Versioned, strictly-validated IPC message contracts for communication
 * between extension components (UI -> Background) via platform messaging port.
 */

import './zod-config.ts';
import { z } from 'zod';
import { ErrorCode } from './errors.ts';
import { SettingsSchema, type Settings } from './domain.ts';
import { err, ok, type Result } from './result.ts';

// ============================================================================
// Request Envelopes & Schemas
// ============================================================================

export const KNOWN_REQUEST_TYPES = [
  'PING',
  'GET_STATUS',
  'GET_SETTINGS',
  'UPDATE_SETTINGS',
  'GET_DIAGNOSTICS',
  'GET_AUTH_STATUS',
  'GITHUB_LOGIN_START',
  'GITHUB_LOGIN_STATUS',
  'GITHUB_LOGIN_CANCEL',
  'GITHUB_LOGOUT',
  'GITHUB_VERIFY',
  'LIST_REPOS',
  'SELECT_REPO',
  'UNLINK_REPO',
  'CREATE_REPO',
  'GET_IMPORT_STATUS',
  'IMPORT_SCAN',
  'IMPORT_START',
  'IMPORT_PAUSE',
  'IMPORT_CANCEL',
  'IMPORT_RETRY_FAILED',
] as const;

export type KnownRequestType = (typeof KNOWN_REQUEST_TYPES)[number];

export const RawEnvelopeSchema = z.object({
  v: z.literal(1),
  id: z.string().min(1).max(64),
  type: z.string().min(1).max(64),
});

const BaseEnvelopeSchema = z.object({
  v: z.literal(1),
  id: z.string().min(1).max(64),
});

export const PingRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('PING'),
  payload: z.object({}).strict(),
}).strict();

export type PingRequest = z.infer<typeof PingRequestSchema>;

export const GetStatusRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GET_STATUS'),
  payload: z.object({}).strict(),
}).strict();

export type GetStatusRequest = z.infer<typeof GetStatusRequestSchema>;

export const GetSettingsRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GET_SETTINGS'),
  payload: z.object({}).strict(),
}).strict();

export type GetSettingsRequest = z.infer<typeof GetSettingsRequestSchema>;

export const UpdateSettingsPayloadSchema = SettingsSchema.omit({ repo: true }).partial().strict();
export type UpdateSettingsPayload = z.infer<typeof UpdateSettingsPayloadSchema>;

export const UpdateSettingsRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('UPDATE_SETTINGS'),
  payload: UpdateSettingsPayloadSchema,
}).strict();

export type UpdateSettingsRequest = z.infer<typeof UpdateSettingsRequestSchema>;

export const GetDiagnosticsRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GET_DIAGNOSTICS'),
  payload: z.object({}).strict(),
}).strict();

export type GetDiagnosticsRequest = z.infer<typeof GetDiagnosticsRequestSchema>;

export const GetAuthStatusRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GET_AUTH_STATUS'),
  payload: z.object({}).strict(),
}).strict();

export type GetAuthStatusRequest = z.infer<typeof GetAuthStatusRequestSchema>;

export const GitHubLoginStartRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GITHUB_LOGIN_START'),
  payload: z
    .object({
      scope: z.string().optional(),
    })
    .strict(),
}).strict();

export type GitHubLoginStartRequest = z.infer<typeof GitHubLoginStartRequestSchema>;

export const GitHubLoginStatusRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GITHUB_LOGIN_STATUS'),
  payload: z.object({}).strict(),
}).strict();

export type GitHubLoginStatusRequest = z.infer<typeof GitHubLoginStatusRequestSchema>;

export const GitHubLoginCancelRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GITHUB_LOGIN_CANCEL'),
  payload: z.object({}).strict(),
}).strict();

export type GitHubLoginCancelRequest = z.infer<typeof GitHubLoginCancelRequestSchema>;

export const GitHubLogoutRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GITHUB_LOGOUT'),
  payload: z.object({}).strict(),
}).strict();

export type GitHubLogoutRequest = z.infer<typeof GitHubLogoutRequestSchema>;

export const GitHubVerifyRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GITHUB_VERIFY'),
  payload: z.object({}).strict(),
}).strict();

export type GitHubVerifyRequest = z.infer<typeof GitHubVerifyRequestSchema>;

export const ListReposRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('LIST_REPOS'),
  payload: z
    .object({
      page: z.number().int().min(1).optional(),
      perPage: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
}).strict();

export type ListReposRequest = z.infer<typeof ListReposRequestSchema>;

export const SelectRepoRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('SELECT_REPO'),
  payload: z
    .object({
      owner: z.string().min(1),
      name: z.string().min(1),
      branch: z.string().min(1).optional(),
      expectedPrivate: z.boolean().optional(),
    })
    .strict(),
}).strict();

export type SelectRepoRequest = z.infer<typeof SelectRepoRequestSchema>;

export const UnlinkRepoRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('UNLINK_REPO'),
  payload: z.object({}).strict(),
}).strict();

export const CreateRepoRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('CREATE_REPO'),
  payload: z
    .object({
      name: z.string().min(1),
      private: z.boolean().optional(),
    })
    .strict(),
}).strict();

export type CreateRepoRequest = z.infer<typeof CreateRepoRequestSchema>;

export const GetImportStatusRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('GET_IMPORT_STATUS'),
  payload: z.object({}).strict(),
}).strict();

export const ImportScanRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('IMPORT_SCAN'),
  payload: z.object({}).strict(),
}).strict();

export const ImportStartRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('IMPORT_START'),
  payload: z
    .object({
      ids: z.array(z.number().int().positive()).min(1).optional(),
      mode: z.enum(['single', 'bulk', 'sequential']).optional(),
      message: z
        .string()
        .trim()
        .min(1)
        .max(72)
        .regex(/^[^\r\n]+$/)
        .optional(),
      scanId: z.number().optional(),
    })
    .strict(),
}).strict();

export const ImportPauseRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('IMPORT_PAUSE'),
  payload: z.object({}).strict(),
}).strict();

export const ImportCancelRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('IMPORT_CANCEL'),
  payload: z.object({}).strict(),
}).strict();

export const ImportRetryFailedRequestSchema = BaseEnvelopeSchema.extend({
  type: z.literal('IMPORT_RETRY_FAILED'),
  payload: z.object({ submissionId: z.number().int().positive() }).strict(),
}).strict();

export const RequestMessageSchema = z.discriminatedUnion('type', [
  PingRequestSchema,
  GetStatusRequestSchema,
  GetSettingsRequestSchema,
  UpdateSettingsRequestSchema,
  GetDiagnosticsRequestSchema,
  GetAuthStatusRequestSchema,
  GitHubLoginStartRequestSchema,
  GitHubLoginStatusRequestSchema,
  GitHubLoginCancelRequestSchema,
  GitHubLogoutRequestSchema,
  GitHubVerifyRequestSchema,
  ListReposRequestSchema,
  SelectRepoRequestSchema,
  UnlinkRepoRequestSchema,
  CreateRepoRequestSchema,
  GetImportStatusRequestSchema,
  ImportScanRequestSchema,
  ImportStartRequestSchema,
  ImportPauseRequestSchema,
  ImportCancelRequestSchema,
  ImportRetryFailedRequestSchema,
]);

export type RequestMessage = z.infer<typeof RequestMessageSchema>;

// ============================================================================
// Safe Parser
// ============================================================================

export function parseRequest(input: unknown): Result<RequestMessage, Error> {
  try {
    const result = RequestMessageSchema.safeParse(input);
    if (result.success) {
      return ok(result.data);
    }
    return err(
      new Error(result.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join('; '))
    );
  } catch (caught) {
    return err(caught instanceof Error ? caught : new Error(String(caught)));
  }
}

// ============================================================================
// Response Shapes & Constructors
// ============================================================================

export interface SuccessResponse<T> {
  ok: true;
  data: T;
}

export interface ErrorResponse {
  ok: false;
  error: {
    code: ErrorCode;
    message: string;
  };
}

export type ResponseMessage<T = unknown> = SuccessResponse<T> | ErrorResponse;

export const responseOk = <T>(data: T): SuccessResponse<T> => ({
  ok: true,
  data,
});

export const responseErr = (code: ErrorCode, message: string): ErrorResponse => ({
  ok: false,
  error: {
    code,
    message,
  },
});

export interface PingResponseData {
  pong: true;
  time: number;
  version: string;
}

export interface StatusResponseData {
  state: 'idle' | 'syncing' | 'paused' | 'error';
  activeJobCount: number;
  paused: boolean;
  version: string;
}

export type SettingsResponseData = Settings;

export interface DiagnosticsResponseData {
  entries: unknown[];
}

export interface AuthStatusResponseData {
  authenticated: boolean;
  verified?: boolean | undefined;
  username?: string | null | undefined;
  user?:
    | {
        username: string | null;
        name?: string | undefined;
        avatarUrl?: string | undefined;
        scope: string;
        expiresAt?: number | undefined;
      }
    | undefined;
}

export interface GitHubLoginStartResponseData {
  status: string;
  displayCode?: string | undefined;
  verificationUri?: string | undefined;
  expiresIn: number;
  interval: number;
}

export interface GitHubLoginStatusResponseData {
  status: string;
  displayCode?: string | undefined;
  verificationUri?: string | undefined;
  error?: string | undefined;
}

export interface SimpleOkResponseData {
  ok: true;
}

export interface GitHubVerifyResponseData {
  verified: boolean;
  username: string;
}

export interface ListReposResponseData {
  repos: Array<{
    id: number;
    name: string;
    fullName: string;
    owner: string;
    private: boolean;
    defaultBranch: string;
    canPush: boolean;
  }>;
}

export interface SelectRepoResponseData {
  ok: true;
  repo: {
    exists: boolean;
    private: boolean;
    defaultBranch: string;
    canPush: boolean;
    isEmpty: boolean;
  };
}

export interface CreateRepoResponseData {
  ok: true;
  repo: {
    id: number;
    name: string;
    fullName: string;
    owner: string;
    private: boolean;
    defaultBranch: string;
    canPush: boolean;
  };
}
