import { describe, expect, it } from 'vitest';
import {
  DIAGNOSTICS_STORAGE_KEY,
  DiagnosticsStore,
} from '../../src/background/diagnostics-store.ts';
import { DiagnosticsRingBuffer } from '../../src/shared/diagnostics.ts';
import type { LogEntry } from '../../src/shared/logger.ts';
import { FakeStorage } from '../fakes/FakeStorage.ts';

describe('DiagnosticsRingBuffer and DiagnosticsStore', () => {
  const sampleEntry = (i: number, level: LogEntry['level'] = 'info'): LogEntry => ({
    t: 1700000000000 + i * 1000,
    level,
    code: `CODE_${i}`,
    msg: `Message ${i}`,
    data: { index: i, detail: `detail_${i}` },
  });

  // ==========================================================================
  // 1. Ring Buffer Mechanics
  // ==========================================================================

  describe('DiagnosticsRingBuffer', () => {
    it('initializes with default capacity 500 or custom capacity', () => {
      const defaultBuf = new DiagnosticsRingBuffer();
      expect(defaultBuf.getCapacity()).toBe(500);
      expect(defaultBuf.size()).toBe(0);

      const customBuf = new DiagnosticsRingBuffer(10);
      expect(customBuf.getCapacity()).toBe(10);
      expect(customBuf.size()).toBe(0);
    });

    it('pushes entries and maintains order before filling capacity', () => {
      const buf = new DiagnosticsRingBuffer(5);
      buf.push(sampleEntry(1));
      buf.push(sampleEntry(2));
      buf.push(sampleEntry(3));

      expect(buf.size()).toBe(3);
      const snap = buf.snapshot();
      expect(snap.length).toBe(3);
      expect(snap[0]!.msg).toBe('Message 1');
      expect(snap[2]!.msg).toBe('Message 3');
    });

    it('wraps around when capacity is exceeded, keeping the newest entries in chronological order', () => {
      const buf = new DiagnosticsRingBuffer(3);
      buf.push(sampleEntry(1));
      buf.push(sampleEntry(2));
      buf.push(sampleEntry(3));
      buf.push(sampleEntry(4)); // Overwrites 1
      buf.push(sampleEntry(5)); // Overwrites 2

      expect(buf.size()).toBe(3);
      const snap = buf.snapshot();
      expect(snap.length).toBe(3);
      expect(snap[0]!.msg).toBe('Message 3');
      expect(snap[1]!.msg).toBe('Message 4');
      expect(snap[2]!.msg).toBe('Message 5');
    });

    it('guarantees snapshot deep copy immutability', () => {
      const buf = new DiagnosticsRingBuffer(5);
      buf.push(sampleEntry(1));

      const snap1 = buf.snapshot();
      expect(snap1[0]!.data).toEqual({ index: 1, detail: 'detail_1' });

      // Mutate nested object in snapshot
      (snap1[0]!.data as Record<string, unknown>)['detail'] = 'MUTATED';
      (snap1[0]!.data as Record<string, unknown>)['extra'] = 'ADDED';

      // Ring buffer's internal state must remain unchanged
      const snap2 = buf.snapshot();
      expect(snap2[0]!.data).toEqual({ index: 1, detail: 'detail_1' });
    });

    it('clears all entries from the ring buffer', () => {
      const buf = new DiagnosticsRingBuffer(5);
      buf.push(sampleEntry(1));
      buf.push(sampleEntry(2));
      expect(buf.size()).toBe(2);

      buf.clear();
      expect(buf.size()).toBe(0);
      expect(buf.snapshot()).toEqual([]);
    });

    it('exports formatted report containing context headers and chronological log lines', () => {
      const buf = new DiagnosticsRingBuffer(5);
      buf.push({
        t: 1700000000000,
        level: 'info',
        code: 'INIT_OK',
        msg: 'Extension loaded',
        data: { active: true },
      });

      const report = buf.export({
        extensionVersion: '1.0.0',
        platform: 'Firefox 143.0',
      });

      expect(report).toContain('=== HackerSync Diagnostics Export ===');
      expect(report).toContain('extensionVersion: 1.0.0');
      expect(report).toContain('platform: Firefox 143.0');
      expect(report).toContain('entries: 1');
      expect(report).toContain('[INFO] [INIT_OK] Extension loaded {"active":true}');
    });

    it('guards invalid timestamps in export() and prints invalid-time instead of throwing', () => {
      const buf = new DiagnosticsRingBuffer(5);
      buf.push({
        t: NaN,
        level: 'warn',
        msg: 'Bad timestamp entry',
      });
      buf.push({
        t: 1e25, // Out of Range for ISO string
        level: 'error',
        msg: 'Extreme timestamp entry',
      });

      let report = '';
      expect(() => {
        report = buf.export();
      }).not.toThrow();

      expect(report).toContain('[invalid-time] [WARN] Bad timestamp entry');
      expect(report).toContain('[invalid-time] [ERROR] Extreme timestamp entry');
    });
  });

  // ==========================================================================
  // 2. DiagnosticsStore Persistence and Concurrency
  // ==========================================================================

  describe('DiagnosticsStore persistence', () => {
    it('persists 24 info entries then one error -> all 25 entries persisted immediately', async () => {
      const storage = new FakeStorage();
      const ringBuffer = new DiagnosticsRingBuffer(500);
      const store = new DiagnosticsStore(storage, ringBuffer, 25);

      // Record 24 info entries (below threshold 25)
      for (let i = 1; i <= 24; i++) {
        const persisted = await store.record(sampleEntry(i, 'info'));
        expect(persisted).toBe(false);
      }
      expect(store.getUnpersistedCount()).toBe(24);

      // Storage should still be empty
      const beforeError = await storage.get(DIAGNOSTICS_STORAGE_KEY);
      expect(beforeError[DIAGNOSTICS_STORAGE_KEY]).toBeUndefined();

      // Record 25th entry as 'error' (urgent -> immediate flush)
      const persisted = await store.record(sampleEntry(25, 'error'));
      expect(persisted).toBe(true);
      expect(store.getUnpersistedCount()).toBe(0);

      // Storage must now contain all 25 entries
      const afterError = await storage.get(DIAGNOSTICS_STORAGE_KEY);
      const saved = afterError[DIAGNOSTICS_STORAGE_KEY] as LogEntry[];
      expect(saved.length).toBe(25);
      expect(saved[0]!.msg).toBe('Message 1');
      expect(saved[24]!.msg).toBe('Message 25');
      expect(saved[24]!.level).toBe('error');
    });

    it('persists warn entries immediately even when below batch threshold', async () => {
      const storage = new FakeStorage();
      const ringBuffer = new DiagnosticsRingBuffer(500);
      const store = new DiagnosticsStore(storage, ringBuffer, 25);

      await store.record(sampleEntry(1, 'info'));
      expect(store.getUnpersistedCount()).toBe(1);

      // Single warn entry triggers immediate persist
      const persisted = await store.record(sampleEntry(2, 'warn'));
      expect(persisted).toBe(true);
      expect(store.getUnpersistedCount()).toBe(0);

      const data = await storage.get(DIAGNOSTICS_STORAGE_KEY);
      const saved = data[DIAGNOSTICS_STORAGE_KEY] as LogEntry[];
      expect(saved.length).toBe(2);
      expect(saved[1]!.level).toBe('warn');
    });

    it('serializes concurrent persist calls through promise chain, keeping every entry', async () => {
      const storage = new FakeStorage();
      const ringBuffer = new DiagnosticsRingBuffer(500);
      const store = new DiagnosticsStore(storage, ringBuffer, 25);

      // Launch two concurrent urgent records without waiting for the first to settle
      const p1 = store.record(sampleEntry(1, 'warn'));
      const p2 = store.record(sampleEntry(2, 'error'));

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toBe(true);
      expect(r2).toBe(true);

      const stored = await storage.get(DIAGNOSTICS_STORAGE_KEY);
      const list = stored[DIAGNOSTICS_STORAGE_KEY] as LogEntry[];
      expect(list.length).toBe(2);
      expect(list[0]!.msg).toBe('Message 1');
      expect(list[1]!.msg).toBe('Message 2');
    });

    it('forces immediate persistence with explicit flush()', async () => {
      const storage = new FakeStorage();
      const ringBuffer = new DiagnosticsRingBuffer(500);
      const store = new DiagnosticsStore(storage, ringBuffer, 25);

      await store.record(sampleEntry(1, 'info'));
      expect(store.getUnpersistedCount()).toBe(1);

      await store.flush();
      expect(store.getUnpersistedCount()).toBe(0);

      const data = await storage.get(DIAGNOSTICS_STORAGE_KEY);
      const saved = data[DIAGNOSTICS_STORAGE_KEY] as LogEntry[];
      expect(saved.length).toBe(1);
    });

    it('reads back persisted entries into ring buffer on startup load() after simulated restart', async () => {
      const storage = new FakeStorage();
      const ring1 = new DiagnosticsRingBuffer(500);
      const store1 = new DiagnosticsStore(storage, ring1, 5);

      await store1.record(sampleEntry(1, 'info'));
      await store1.record(sampleEntry(2, 'warn'));

      // Simulated browser/extension restart: fresh ring buffer and store instance
      const ring2 = new DiagnosticsRingBuffer(500);
      const store2 = new DiagnosticsStore(storage, ring2, 5);

      const loadedCount = await store2.load();
      expect(loadedCount).toBe(2);
      expect(ring2.size()).toBe(2);

      const snap = ring2.snapshot();
      expect(snap[0]!.msg).toBe('Message 1');
      expect(snap[1]!.msg).toBe('Message 2');
      expect(snap[1]!.level).toBe('warn');
    });

    it('handles empty or corrupted storage gracefully on load()', async () => {
      const storage = new FakeStorage();
      const ring = new DiagnosticsRingBuffer(500);
      const store = new DiagnosticsStore(storage, ring, 5);

      // Empty storage
      const loadedEmpty = await store.load();
      expect(loadedEmpty).toBe(0);
      expect(ring.size()).toBe(0);

      // Corrupted non-array data
      await storage.set({ [DIAGNOSTICS_STORAGE_KEY]: 'corrupted_string_not_array' });
      const loadedCorrupt = await store.load();
      expect(loadedCorrupt).toBe(0);
      expect(ring.size()).toBe(0);

      // Corrupted items inside array
      await storage.set({
        [DIAGNOSTICS_STORAGE_KEY]: [
          null,
          'not_an_entry',
          { t: 'invalid_type', level: 123 },
          sampleEntry(10),
        ],
      });
      const loadedPartial = await store.load();
      expect(loadedPartial).toBe(1);
      expect(ring.size()).toBe(1);
      expect(ring.snapshot()[0]!.msg).toBe('Message 10');
    });
  });
});
