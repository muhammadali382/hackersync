/**
 * src/shared/messages.ts
 *
 * Versioned, strictly-validated IPC message contracts for communication
 * between extension components (UI -> Background) via platform messaging port.
 */

import { z } from 'zod';
import { ErrorCode } from './errors.ts';
import { SettingsSchema, type Settings } from './domain.ts';
import { err, ok, type Result } from './result.ts';

// Enforce jitless mode so Zod never attempts `new Function` under strict WebExtension CSP
z.config({ jitless: true });

// ============================================================================
// Request Envelopes & Schemas
// ============================================================================

export const KNOWN_REQUEST_TYPES = [
  'PING',
  'GET_STATUS',
  'GET_SETTINGS',
  'UPDATE_SETTINGS',
  'GET_DIAGNOSTICS',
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

export const UpdateSettingsPayloadSchema = SettingsSchema.partial().strict();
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

export const RequestMessageSchema = z.discriminatedUnion('type', [
  PingRequestSchema,
  GetStatusRequestSchema,
  GetSettingsRequestSchema,
  UpdateSettingsRequestSchema,
  GetDiagnosticsRequestSchema,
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
