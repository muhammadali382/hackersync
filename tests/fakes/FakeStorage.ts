import type { StorageChangeListener, StorageChanges, StoragePort } from '../../src/shared/ports.ts';

export class FakeStorage implements StoragePort {
  private store = new Map<string, unknown>();
  private listeners = new Set<StorageChangeListener>();

  async get(
    keys?: string | string[] | Record<string, unknown> | null
  ): Promise<Record<string, unknown>> {
    const result: Record<string, unknown> = {};

    if (keys === undefined || keys === null) {
      for (const [key, value] of this.store.entries()) {
        result[key] = value;
      }
      return result;
    }

    if (typeof keys === 'string') {
      if (this.store.has(keys)) {
        result[keys] = this.store.get(keys);
      }
      return result;
    }

    if (Array.isArray(keys)) {
      for (const key of keys) {
        if (this.store.has(key)) {
          result[key] = this.store.get(key);
        }
      }
      return result;
    }

    if (typeof keys === 'object') {
      for (const [key, defaultValue] of Object.entries(keys)) {
        if (this.store.has(key)) {
          result[key] = this.store.get(key);
        } else {
          result[key] = defaultValue;
        }
      }
      return result;
    }

    return result;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    const changes: StorageChanges = {};

    for (const [key, newValue] of Object.entries(items)) {
      const oldValue = this.store.get(key);
      this.store.set(key, newValue);
      changes[key] = { oldValue, newValue };
    }

    if (Object.keys(changes).length > 0) {
      this.notifyListeners(changes);
    }
  }

  async remove(keys: string | string[]): Promise<void> {
    const keyList = Array.isArray(keys) ? keys : [keys];
    const changes: StorageChanges = {};

    for (const key of keyList) {
      if (this.store.has(key)) {
        const oldValue = this.store.get(key);
        this.store.delete(key);
        changes[key] = { oldValue };
      }
    }

    if (Object.keys(changes).length > 0) {
      this.notifyListeners(changes);
    }
  }

  async clear(): Promise<void> {
    if (this.store.size === 0) {
      return;
    }

    const changes: StorageChanges = {};
    for (const [key, oldValue] of this.store.entries()) {
      changes[key] = { oldValue };
    }

    this.store.clear();
    this.notifyListeners(changes);
  }

  onChanged(listener: StorageChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // Test helpers
  dump(): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of this.store.entries()) {
      result[key] = value;
    }
    return result;
  }

  listenerCount(): number {
    return this.listeners.size;
  }

  private notifyListeners(changes: StorageChanges): void {
    for (const listener of this.listeners) {
      listener(changes);
    }
  }
}
