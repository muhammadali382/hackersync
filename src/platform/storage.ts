import type { StorageChangeListener, StoragePort } from '../shared/ports.ts';

export class WebExtStorage implements StoragePort {
  async get(
    keys?: string | string[] | Record<string, unknown> | null
  ): Promise<Record<string, unknown>> {
    const rawResult = await browser.storage.local.get(keys ?? null);
    return rawResult as Record<string, unknown>;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    await browser.storage.local.set(items);
  }

  async remove(keys: string | string[]): Promise<void> {
    await browser.storage.local.remove(keys);
  }

  async clear(): Promise<void> {
    await browser.storage.local.clear();
  }

  onChanged(listener: StorageChangeListener): () => void {
    const wrappedListener = (
      changes: Record<string, browser.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName === 'local') {
        listener(changes);
      }
    };
    browser.storage.onChanged.addListener(wrappedListener);
    return () => {
      browser.storage.onChanged.removeListener(wrappedListener);
    };
  }
}

export const storagePort: StoragePort = new WebExtStorage();
