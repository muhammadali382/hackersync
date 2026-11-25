/**
 * src/adapters/hackerrank/detect.ts
 *
 * Passive observe-and-pass-through submission detector using WebRequestPort + StreamFilter (P3-T3).
 * Follows ADR-001, QUALITY.md §2, §4.1:
 * - Synchronous top-level registration via WebRequestPort (zero browser.* globals in adapters).
 * - Mandatory byte-for-byte pass-through: filter.write(event.data) executes FIRST in ondata.
 * - Supports multi-chunk UTF-8 and gzip-compressed payloads (via DecompressionStream).
 * - On any stream error, decode error, or listener exception: calls filter.disconnect() immediately
 *   and emits a fallback hint for polling detection (P3-T4). Never blocks or mutates page traffic.
 * - Captures outgoing x-csrf-token ephemerally in memory only (never logged or persisted).
 */

import '../../shared/zod-config.ts';
import type { Logger } from '../../shared/logger.ts';
import type { ClockPort, WebRequestDetails, WebRequestPort } from '../../shared/ports.ts';
import {
  SubmitResponseSchema,
  parseHackerRankPayload,
  type HackerRankSubmissionModel,
} from './schema.ts';

export const HACKERRANK_SUBMISSION_URLS = [
  'https://www.hackerrank.com/rest/contests/*/challenges/*/submissions*',
];

export const HACKERRANK_REST_URLS = ['https://www.hackerrank.com/rest/*'];

const SUBMIT_PATH_REGEX = /^\/rest\/contests\/([^/]+)\/challenges\/([^/]+)\/submissions\/?$/;
const MAX_RESPONSE_BUFFER_BYTES = 5 * 1024 * 1024; // 5 MB guardrail

export interface DetectedSubmission {
  contestSlug: string;
  slug: string;
  detectedAtMs: number;
  submission: HackerRankSubmissionModel;
}

export interface FallbackSubmissionHint {
  contestSlug: string;
  slug: string;
  submittedAtMs: number;
  reason: string;
}

export interface SubmissionDetectorOptions {
  webRequestPort: WebRequestPort;
  clock: ClockPort;
  logger?: Logger | undefined;
  onSubmissionDetected: (detected: DetectedSubmission) => Promise<void> | void;
  onFallbackNeeded: (hint: FallbackSubmissionHint) => Promise<void> | void;
}

export interface SubmissionDetectorHandle {
  getEphemeralCsrfToken(): string | null;
  dispose(): void;
}

export function extractSubmissionTargetFromUrl(
  rawUrl: string
): { contestSlug: string; slug: string; endpoint: string } | null {
  let pathname: string;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.origin !== 'https://www.hackerrank.com') {
      return null;
    }
    pathname = parsed.pathname;
  } catch {
    return null;
  }

  const m = pathname.match(SUBMIT_PATH_REGEX);
  if (!m || !m[1] || !m[2]) {
    return null;
  }

  try {
    return {
      contestSlug: decodeURIComponent(m[1]),
      slug: decodeURIComponent(m[2]),
      endpoint: pathname,
    };
  } catch {
    return null;
  }
}

async function decodeStreamPayload(merged: Uint8Array): Promise<unknown> {
  if (merged.byteLength === 0) {
    throw new Error('Empty response body');
  }

  // Check for gzip magic header (0x1f 0x8b) first
  const isGzipMagic = merged.byteLength >= 2 && merged[0] === 0x1f && merged[1] === 0x8b;

  if (!isGzipMagic) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(merged);
      return JSON.parse(text) as unknown;
    } catch {
      // Fall through to gzip decompression attempt in case stream was compressed without magic check
    }
  }

  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable for compressed submission response');
  }

  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  await writer.write(new Uint8Array(merged));
  await writer.close();
  const decompressedText = await new Response(ds.readable).text();
  return JSON.parse(decompressedText) as unknown;
}

/**
 * Registers HackerRank submit stream pass-through detection and passive CSRF header capture.
 * Must be invoked synchronously at top level during background initialization (ADR-0001 / ADR-0003).
 */
export function attachSubmissionDetector(
  options: SubmissionDetectorOptions
): SubmissionDetectorHandle {
  const { webRequestPort, clock, logger, onSubmissionDetected, onFallbackNeeded } = options;
  let ephemeralCsrfToken: string | null = null;

  const safeFallback = (hint: FallbackSubmissionHint): void => {
    try {
      const maybePromise = onFallbackNeeded(hint);
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        void (maybePromise as Promise<void>).catch(() => {
          // Swallow downstream fallback errors so webRequest handler never rejects
        });
      }
    } catch {
      // Never throw into webRequest listener
    }
  };

  const unsubHeaders = webRequestPort.onBeforeSendHeaders(
    HACKERRANK_REST_URLS,
    (details: WebRequestDetails) => {
      try {
        const csrfHeader = details.requestHeaders?.find(
          (h) => h.name.toLowerCase() === 'x-csrf-token'
        );
        if (csrfHeader?.value && csrfHeader.value.trim().length > 0) {
          ephemeralCsrfToken = csrfHeader.value;
        }
      } catch {
        // Ignore header observation errors cleanly
      }
    },
    ['requestHeaders']
  );

  const unsubRequest = webRequestPort.onBeforeRequest(
    HACKERRANK_SUBMISSION_URLS,
    (details: WebRequestDetails) => {
      if (details.method.toUpperCase() !== 'POST') {
        return;
      }

      const target = extractSubmissionTargetFromUrl(details.url);
      if (!target) {
        return;
      }

      const submittedAtMs = clock.now();
      let fallbackEmitted = false;
      const emitFallbackOnce = (reason: string): void => {
        if (fallbackEmitted) return;
        fallbackEmitted = true;
        safeFallback({
          contestSlug: target.contestSlug,
          slug: target.slug,
          submittedAtMs,
          reason,
        });
      };

      try {
        const filter = webRequestPort.filterResponseData(details.requestId);
        if (!filter) {
          emitFallbackOnce('filterResponseData returned null');
          return;
        }

        const chunks: Uint8Array[] = [];
        let totalBytes = 0;
        let overflowed = false;

        // MANDATORY GUARDRAIL (ADR-001 / QUALITY §4.1):
        // Write incoming bytes back to page stream FIRST and unchanged.
        filter.ondata = (event) => {
          try {
            filter.write(event.data);
          } catch {
            try {
              filter.disconnect();
            } catch {
              // Ignore secondary disconnect error
            }
            overflowed = true;
            emitFallbackOnce('StreamFilter.write failed');
            return;
          }

          try {
            if (!overflowed && totalBytes + event.data.byteLength <= MAX_RESPONSE_BUFFER_BYTES) {
              chunks.push(new Uint8Array(event.data).slice());
              totalBytes += event.data.byteLength;
            } else {
              overflowed = true;
            }
          } catch {
            overflowed = true;
          }
        };

        filter.onerror = () => {
          try {
            filter.disconnect();
          } catch {
            // Ignore disconnect failure
          }
          logger?.warn('HackerRank submission stream filter error', { slug: target.slug });
          emitFallbackOnce('StreamFilter.onerror');
        };

        filter.onstop = async () => {
          // Immediately complete/close page stream before adapter parsing runs
          try {
            filter.close();
          } catch {
            try {
              filter.disconnect();
            } catch {
              // Ignore
            }
          }

          try {
            if (overflowed) {
              emitFallbackOnce('Submission stream exceeded buffer limit or write errored');
              return;
            }

            const merged = new Uint8Array(totalBytes);
            let offset = 0;
            for (const c of chunks) {
              merged.set(c, offset);
              offset += c.byteLength;
            }

            const rawJson = await decodeStreamPayload(merged);
            const validated = parseHackerRankPayload(
              target.endpoint,
              SubmitResponseSchema,
              rawJson
            );

            if (!validated.ok) {
              logger?.warn('HackerRank submit stream schema mismatch', {
                code: validated.error.code,
                slug: target.slug,
              });
              emitFallbackOnce(validated.error.code);
              return;
            }

            await onSubmissionDetected({
              contestSlug: target.contestSlug,
              slug: target.slug,
              detectedAtMs: submittedAtMs,
              submission: validated.value.model,
            });
          } catch {
            try {
              filter.disconnect();
            } catch {
              // Ignore disconnect error
            }
            logger?.warn('Failed to process intercepted submit stream; scheduling fallback', {
              slug: target.slug,
            });
            emitFallbackOnce('Stream decode or handler error');
          }
        };
      } catch {
        logger?.warn('Unable to attach filterResponseData; scheduling fallback', {
          slug: target.slug,
        });
        emitFallbackOnce('filterResponseData attachment threw');
      }
    },
    true
  );

  return {
    getEphemeralCsrfToken(): string | null {
      return ephemeralCsrfToken;
    },
    dispose(): void {
      ephemeralCsrfToken = null;
      unsubRequest();
      unsubHeaders();
    },
  };
}
