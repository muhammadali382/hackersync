/**
 * src/background/router.ts
 *
 * Request router for extension IPC messages.
 * Validates request schemas, dispatches to handlers, logs securely, and returns typed responses.
 */

import { defaultSettings, parseSettings, type Settings } from '../shared/domain.ts';
import { ErrorCode } from '../shared/errors.ts';
import type { Logger } from '../shared/logger.ts';
import type { DiagnosticsRingBuffer } from '../shared/diagnostics.ts';
import {
  KNOWN_REQUEST_TYPES,
  RawEnvelopeSchema,
  parseRequest,
  responseErr,
  responseOk,
  type DiagnosticsResponseData,
  type KnownRequestType,
  type PingResponseData,
  type ResponseMessage,
  type SettingsResponseData,
  type StatusResponseData,
} from '../shared/messages.ts';
import type { ClockPort, StoragePort } from '../shared/ports.ts';

export interface RouterDependencies {
  storage: StoragePort;
  clock: ClockPort;
  logger: Logger;
  diagnostics: DiagnosticsRingBuffer;
  version: string;
}

export async function getSettingsFromStorage(storage: StoragePort): Promise<Settings> {
  const result = await storage.get(['settings']);
  if (result.settings !== undefined) {
    const parsed = parseSettings(result.settings);
    if (parsed.ok) {
      return parsed.value;
    }
  }
  return defaultSettings();
}

export function createRouter(
  deps: RouterDependencies
): (message: unknown) => Promise<ResponseMessage> {
  const { storage, clock, logger, diagnostics, version } = deps;

  return async (message: unknown): Promise<ResponseMessage> => {
    // 1. Validate envelope shape (v, id, type)
    const envelopeResult = RawEnvelopeSchema.safeParse(message);
    if (!envelopeResult.success) {
      logger.warn('IPC request failed envelope validation', {
        error: envelopeResult.error.message,
      });
      return responseErr(
        ErrorCode.BAD_REQUEST,
        envelopeResult.error.issues.map((e) => e.message).join('; ')
      );
    }

    // 2. Validate known type
    if (!KNOWN_REQUEST_TYPES.includes(envelopeResult.data.type as KnownRequestType)) {
      logger.warn('IPC request unknown type', {
        type: envelopeResult.data.type,
      });
      return responseErr(
        ErrorCode.BAD_REQUEST,
        `Unknown request type: ${envelopeResult.data.type}`
      );
    }

    // 3. Validate specific request and payload schema
    const parseResult = parseRequest(message);
    if (!parseResult.ok) {
      logger.warn('IPC request failed payload validation', {
        error: parseResult.error.message,
      });
      return responseErr(ErrorCode.INVALID_PAYLOAD, parseResult.error.message);
    }

    const req = parseResult.value;
    logger.debug('Handled IPC request', {
      type: req.type,
      id: req.id,
    });

    switch (req.type) {
      case 'PING': {
        const data: PingResponseData = {
          pong: true,
          time: clock.now(),
          version,
        };
        return responseOk(data);
      }

      case 'GET_STATUS': {
        const settings = await getSettingsFromStorage(storage);
        const data: StatusResponseData = {
          state: settings.paused ? 'paused' : 'idle',
          activeJobCount: 0,
          paused: settings.paused,
          version,
        };
        return responseOk(data);
      }

      case 'GET_SETTINGS': {
        const settings = await getSettingsFromStorage(storage);
        const data: SettingsResponseData = settings;
        return responseOk(data);
      }

      case 'UPDATE_SETTINGS': {
        const current = await getSettingsFromStorage(storage);
        const merged = { ...current, ...req.payload };
        const validation = parseSettings(merged);
        if (!validation.ok) {
          logger.warn('Invalid settings update payload', {
            error: validation.error.message,
          });
          return responseErr(ErrorCode.INVALID_PAYLOAD, validation.error.message);
        }

        await storage.set({ settings: validation.value });
        logger.info('Updated settings successfully');
        const data: SettingsResponseData = validation.value;
        return responseOk(data);
      }

      case 'GET_DIAGNOSTICS': {
        const data: DiagnosticsResponseData = {
          entries: diagnostics.snapshot(),
        };
        return responseOk(data);
      }

      default: {
        return responseErr(ErrorCode.BAD_REQUEST, 'Unsupported request type');
      }
    }
  };
}
