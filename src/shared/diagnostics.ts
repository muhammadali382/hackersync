import type { LogEntry } from './logger.ts';

// ============================================================================
// Types
// ============================================================================

export interface DiagnosticsExportContext {
  extensionVersion?: string | undefined;
  platform?: string | undefined;
  [key: string]: string | undefined;
}

// ============================================================================
// Diagnostics Ring Buffer
// ============================================================================

export class DiagnosticsRingBuffer {
  private readonly capacity: number;
  private buffer: LogEntry[];
  private head = 0; // Next insertion index
  private isFull = false;

  constructor(capacity = 500) {
    if (capacity <= 0) {
      throw new Error('Ring buffer capacity must be a positive integer.');
    }
    this.capacity = capacity;
    this.buffer = new Array<LogEntry>(capacity);
  }

  push(entry: LogEntry): void {
    this.buffer[this.head] = entry;
    this.head = (this.head + 1) % this.capacity;
    if (this.head === 0 && !this.isFull) {
      this.isFull = true;
    }
  }

  snapshot(): LogEntry[] {
    const count = this.isFull ? this.capacity : this.head;
    const result: LogEntry[] = new Array<LogEntry>(count);
    const start = this.isFull ? this.head : 0;

    for (let i = 0; i < count; i++) {
      const idx = (start + i) % this.capacity;
      // Deep copy snapshot so mutations to returned entries never modify the ring buffer
      result[i] = structuredClone(this.buffer[idx]!);
    }

    return result;
  }

  clear(): void {
    this.buffer = new Array<LogEntry>(this.capacity);
    this.head = 0;
    this.isFull = false;
  }

  size(): number {
    return this.isFull ? this.capacity : this.head;
  }

  getCapacity(): number {
    return this.capacity;
  }

  export(context?: DiagnosticsExportContext): string {
    const lines: string[] = [];
    lines.push('=== HackerSync Diagnostics Export ===');
    if (context) {
      for (const [k, v] of Object.entries(context)) {
        if (v !== undefined) {
          lines.push(`${k}: ${v}`);
        }
      }
    }
    lines.push(`entries: ${this.size()}`);
    lines.push('----------------------------------------');

    const entries = this.snapshot();
    for (const e of entries) {
      const codeStr = e.code ? ` [${e.code}]` : '';
      const dataStr = e.data ? ` ${JSON.stringify(e.data)}` : '';

      let timeStr = 'invalid-time';
      try {
        if (typeof e.t === 'number' && Number.isFinite(e.t)) {
          const d = new Date(e.t);
          if (!Number.isNaN(d.getTime())) {
            timeStr = d.toISOString();
          }
        }
      } catch {
        timeStr = 'invalid-time';
      }

      lines.push(`[${timeStr}] [${e.level.toUpperCase()}]${codeStr} ${e.msg}${dataStr}`);
    }

    return lines.join('\n');
  }
}
