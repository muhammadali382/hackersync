import type { ClockPort } from '../shared/ports.ts';

export class SystemClock implements ClockPort {
  now(): number {
    return Date.now();
  }
}

export const systemClock: ClockPort = new SystemClock();
