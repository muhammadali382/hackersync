import { el } from './dom.ts';

export const HACKERRANK_PRACTICE = 'https://www.hackerrank.com/dashboard';

export function hackerSyncWordmark(): HTMLElement {
  return el(
    'div',
    { className: 'hs-wordmark' },
    el('img', {
      className: 'hs-wordmark__icon',
      attrs: { src: 'brand/hackersync-mark.png', alt: '', width: '42', height: '42' },
    }),
    el('span', {}, 'Hacker', el('span', { className: 'hs-wordmark__accent', text: 'Sync' }))
  );
}

export function repositoryUrl(owner: string, name: string): string {
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}
