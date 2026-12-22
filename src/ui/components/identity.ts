import type { SyncSummary } from '../hooks/sync-summary.ts';
import { el } from './dom.ts';

export const HACKERRANK_PRACTICE = 'https://www.hackerrank.com/dashboard';

export function hackerSyncWordmark(dashboard = false, newTab = false): HTMLElement {
  return el(
    dashboard ? 'a' : 'div',
    {
      className: 'hs-wordmark',
      href: dashboard ? 'onboarding.html' : undefined,
      target: newTab ? '_blank' : undefined,
      rel: newTab ? 'noopener noreferrer' : undefined,
      attrs: dashboard ? { 'aria-label': 'Open HackerSync dashboard' } : undefined,
    },
    el('span', { className: 'hs-wordmark__icon', attrs: { 'aria-hidden': 'true' } }),
    el(
      'span',
      {},
      el('span', { className: 'hs-wordmark__purple', text: 'Hac' }),
      el('span', { className: 'hs-wordmark__green', text: 'ker' }),
      el('span', { className: 'hs-wordmark__orange', text: 'Sy' }),
      el('span', { className: 'hs-wordmark__accent', text: 'nc' })
    )
  );
}

export function repositoryUrl(owner: string, name: string): string {
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

export function settingsLink(newTab = false): HTMLElement {
  return el(
    'a',
    {
      className: 'hs-settings-link',
      href: 'options.html',
      target: newTab ? '_blank' : undefined,
      rel: newTab ? 'noopener noreferrer' : undefined,
      attrs: { 'aria-label': 'Settings', title: 'Settings' },
    },
    el('span', { className: 'hs-settings-icon', attrs: { 'aria-hidden': 'true' } })
  );
}

const projectDestinations = [
  {
    label: 'GitHub',
    accessibleName: 'HackerSync source on GitHub',
    detail: 'Source code and documentation',
    icon: 'github',
    href: 'https://github.com/muhammadali382/hackersync',
  },
  {
    label: 'LinkedIn',
    accessibleName: 'Muhammad Ali on LinkedIn',
    detail: 'Connect with Muhammad Ali',
    icon: 'linkedin',
    href: 'https://www.linkedin.com/in/muhammadali38/',
  },
  {
    label: 'Email',
    accessibleName: 'Email Muhammad Ali',
    detail: 'Contact the developer',
    icon: 'email',
    href: 'mailto:muhammadali.aiml92@gmail.com',
  },
  {
    label: 'Report an issue',
    accessibleName: 'Report a HackerSync issue on GitHub',
    detail: 'Bugs and feature requests',
    icon: 'issue',
    href: 'https://github.com/muhammadali382/hackersync/issues',
  },
] as const;

export function projectLinks(detailed = false): HTMLElement {
  const destinations = detailed ? projectDestinations : projectDestinations.slice(0, 3);
  return el(
    detailed ? 'div' : 'footer',
    {
      className: detailed ? 'hs-project-links hs-project-links--detailed' : 'hs-project-links',
      attrs: { 'aria-label': 'HackerSync project and contact' },
    },
    ...destinations.map(({ label, accessibleName, detail, icon, href }) => {
      const iconElement = el('span', {
        className: 'hs-project-icon hs-project-icon--' + icon,
        attrs: { 'aria-hidden': 'true' },
      });
      return el(
        'a',
        {
          href,
          target: icon === 'email' ? undefined : '_blank',
          rel: icon === 'email' ? undefined : 'noopener noreferrer',
          text: detailed ? undefined : label,
          attrs: { 'aria-label': accessibleName },
        },
        iconElement,
        detailed
          ? el(
              'span',
              { className: 'hs-project-link-copy' },
              el('strong', { text: label }),
              el('span', { className: 'hs-muted', text: detail })
            )
          : null
      );
    })
  );
}

export function syncStats(summary: SyncSummary, totalId: string): HTMLElement {
  const counts = [
    { label: 'Easy', value: summary.easy, tone: 'easy' },
    { label: 'Medium', value: summary.medium, tone: 'medium' },
    { label: 'Hard', value: summary.hard, tone: 'hard' },
  ];
  if (summary.unrated) counts.push({ label: 'Unrated', value: summary.unrated, tone: 'unrated' });
  return el(
    'dl',
    { className: 'hs-sync-stats', attrs: { 'aria-label': 'Sync statistics' } },
    el(
      'div',
      { className: 'hs-sync-stat hs-sync-stat--total' },
      el('dt', { text: 'Problems synced' }),
      el('dd', { id: totalId, text: String(summary.total) })
    ),
    ...counts.map(({ label, value, tone }) =>
      el(
        'div',
        { className: 'hs-sync-stat hs-sync-stat--' + tone },
        el('dt', { text: label }),
        el('dd', { text: String(value) })
      )
    )
  );
}
