import type { DiagnosticsRingBuffer } from '../shared/diagnostics.ts';
import type { LogEntry } from '../shared/logger.ts';
import type { StoragePort } from '../shared/ports.ts';

export const DIAGNOSTICS_STORAGE_KEY = 'diagnostics';
export const DEFAULT_FLUSH_THRESHOLD = 25;

export class DiagnosticsStore {
  private readonly storage: StoragePort;
  private readonly ringBuffer: DiagnosticsRingBuffer;
  private readonly flushThreshold: number;
  private unpersistedCount = 0;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    storage: StoragePort,
    ringBuffer: DiagnosticsRingBuffer,
    flushThreshold = DEFAULT_FLUSH_THRESHOLD
  ) {
    this.storage = storage;
    this.ringBuffer = ringBuffer;
    this.flushThreshold = flushThreshold;
  }

  async load(): Promise<number> {
    const data = await this.storage.get(DIAGNOSTICS_STORAGE_KEY);
    const raw = data[DIAGNOSTICS_STORAGE_KEY];

    if (!Array.isArray(raw)) {
      return 0;
    }

    let loadedCount = 0;
    for (const item of raw) {
      if (isValidLogEntry(item)) {
        this.ringBuffer.push(item);
        loadedCount++;
      }
    }

    this.unpersistedCount = 0;
    return loadedCount;
  }

  async record(entry: LogEntry): Promise<boolean> {
    this.ringBuffer.push(entry);
    this.unpersistedCount++;

    const isUrgent = entry.level === 'warn' || entry.level === 'error';
    if (isUrgent || this.unpersistedCount >= this.flushThreshold) {
      await this.flush();
      return true;
    }
    return false;
  }

  async flush(): Promise<void> {
    // Serialize writes through a promise chain so concurrent persists cannot overwrite each other
    const executeFlush = async (): Promise<void> => {
      const snapshot = this.ringBuffer.snapshot();
      await this.storage.set({
        [DIAGNOSTICS_STORAGE_KEY]: snapshot,
      });
      this.unpersistedCount = 0;
    };

    this.writeQueue = this.writeQueue.then(executeFlush, executeFlush);
    return this.writeQueue;
  }

  getUnpersistedCount(): number {
    return this.unpersistedCount;
  }
}

function isValidLogEntry(obj: unknown): obj is LogEntry {
  if (typeof obj !== 'object' || obj === null) return false;
  const entry = obj as Record<string, unknown>;
  return (
    typeof entry.t === 'number' && typeof entry.level === 'string' && typeof entry.msg === 'string'
  );
}
