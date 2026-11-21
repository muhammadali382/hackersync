import type { ClockPort } from '../../src/shared/ports.ts';

export class FakeClock implements ClockPort {
  private currentTime: number;

  constructor(initialTime = 0) {
    this.currentTime = initialTime;
  }

  now(): number {
    return this.currentTime;
  }

  // Test helpers
  set(epochMs: number): void {
    this.currentTime = epochMs;
  }

  advance(ms: number): void {
    this.currentTime += ms;
  }
}
