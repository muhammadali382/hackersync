/**
 * src/content/toast.ts
 *
 * Passive Shadow DOM in-page toast notification (P5-T6, PLAN §4.4, QUALITY §4.1 & §4.6).
 * - Imports strictly from shared/ (no core, adapters, platform, background, ui, browser, fetch).
 * - Renders strictly via textContent inside Shadow DOM.
 * - Uses aria-live="polite" and tabindex="-1"; never steals focus or alters HackerRank DOM.
 */

export const TOAST_HOST_ID = 'hackersync-toast-host';

export type ToastTone = 'info' | 'success' | 'warn' | 'error';

export interface ToastPayload {
  readonly title: string;
  readonly detail?: string | undefined;
  readonly tone?: ToastTone | undefined;
}

const TONE_ACCENTS: Readonly<Record<ToastTone, string>> = {
  info: '#2563eb',
  success: '#16a34a',
  warn: '#ca8a04',
  error: '#dc2626',
};

let activeHost: HTMLElement | null = null;
let dismissTimer: number | null = null;

function ensureToastShadowRoot(): ShadowRoot | null {
  if (typeof document === 'undefined') {
    return null;
  }

  let host = document.getElementById(TOAST_HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = TOAST_HOST_ID;
    host.setAttribute('tabindex', '-1');
    host.style.position = 'fixed';
    host.style.bottom = '16px';
    host.style.right = '16px';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'none';
    document.body.appendChild(host);
  }
  activeHost = host;

  if (host.shadowRoot) {
    return host.shadowRoot;
  }

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = [
    ':host { all: initial; }',
    '.hs-toast {',
    '  pointer-events: auto;',
    '  min-width: 240px;',
    '  max-width: 340px;',
    '  padding: 12px 14px;',
    '  border-radius: 10px;',
    '  background: #0f172a;',
    '  color: #f8fafc;',
    '  border-left: 4px solid #16a34a;',
    '  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);',
    '  font-family: system-ui, -apple-system, sans-serif;',
    '  font-size: 13px;',
    '  line-height: 1.4;',
    '}',
    '.hs-toast-title { font-weight: 700; display: block; margin-bottom: 2px; }',
    '.hs-toast-detail { color: #cbd5e1; font-size: 12px; display: block; }',
    '@media (prefers-reduced-motion: reduce) { .hs-toast { transition: none; } }',
  ].join('\n');
  shadow.appendChild(style);

  const region = document.createElement('div');
  region.id = 'hs-toast-region';
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  region.setAttribute('aria-atomic', 'true');
  shadow.appendChild(region);

  return shadow;
}

/**
 * Show an accessible Shadow DOM toast without stealing focus.
 */
export function showInPageToast(payload: ToastPayload, autoDismissMs = 5000): boolean {
  const shadow = ensureToastShadowRoot();
  if (!shadow) {
    return false;
  }

  const region = shadow.getElementById('hs-toast-region');
  if (!region) {
    return false;
  }

  while (region.firstChild) {
    region.removeChild(region.firstChild);
  }

  const tone: ToastTone = payload.tone ?? 'info';
  const card = document.createElement('div');
  card.className = 'hs-toast';
  card.setAttribute('tabindex', '-1');
  card.style.borderLeftColor = TONE_ACCENTS[tone];

  const titleEl = document.createElement('span');
  titleEl.className = 'hs-toast-title';
  titleEl.textContent = payload.title;
  card.appendChild(titleEl);

  if (payload.detail) {
    const detailEl = document.createElement('span');
    detailEl.className = 'hs-toast-detail';
    detailEl.textContent = payload.detail;
    card.appendChild(detailEl);
  }

  region.appendChild(card);

  if (dismissTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(dismissTimer);
    dismissTimer = null;
  }

  if (autoDismissMs > 0 && typeof window !== 'undefined') {
    dismissTimer = window.setTimeout(() => {
      dismissInPageToast();
    }, autoDismissMs);
  }

  return true;
}

export function dismissInPageToast(): void {
  if (dismissTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  const shadow = activeHost?.shadowRoot;
  const region = shadow?.getElementById('hs-toast-region');
  if (region) {
    while (region.firstChild) {
      region.removeChild(region.firstChild);
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const rec = data as Record<string, unknown>;
    if (rec['type'] !== 'hackersync:toast' || typeof rec['title'] !== 'string') return;
    const tone = rec['tone'];
    const validTone: ToastTone =
      tone === 'info' || tone === 'success' || tone === 'warn' || tone === 'error' ? tone : 'info';
    showInPageToast({
      title: rec['title'],
      detail: typeof rec['detail'] === 'string' ? rec['detail'] : undefined,
      tone: validTone,
    });
  });
}
