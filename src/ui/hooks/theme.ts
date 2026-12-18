import type { Theme } from '../../shared/domain.ts';
import type { StoragePort } from '../../shared/ports.ts';
import { subscribeStorageKeys } from './client.ts';

export const schemes = [
  { key: 'lilac', label: 'Lilac Link', swatches: ['#F6F4FF', '#6040D8', '#C7F3E0'] },
  { key: 'mint', label: 'Mint Console', swatches: ['#F0FBF8', '#08756B', '#C4F1E5'] },
  { key: 'apricot', label: 'Apricot Timeline', swatches: ['#FFF6EE', '#A84028', '#FFD5BF'] },
  { key: 'cobalt', label: 'Cobalt Status', swatches: ['#F2F6FF', '#254CC8', '#FFE694'] },
] as const;

export function applyTheme(theme: Theme = 'lilac'): void {
  document.documentElement?.setAttribute('data-theme', theme);
}

export function watchTheme(
  storage: StoragePort,
  theme?: Theme,
  onChange?: (theme: Theme) => void
): void {
  applyTheme(theme);
  if (typeof window === 'undefined') return;
  const unsubscribe = subscribeStorageKeys(
    ['settings'],
    (changes) => {
      const update = changes['settings']?.newValue;
      const choice =
        update && typeof update === 'object' && 'theme' in update ? update.theme : undefined;
      const selected = schemes.find(({ key }) => key === choice)?.key ?? 'lilac';
      applyTheme(selected);
      onChange?.(selected);
    },
    storage
  );
  window.addEventListener('pagehide', unsubscribe, { once: true });
}
