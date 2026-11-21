import type { RandomPort } from '../shared/ports.ts';

export class SystemRandom implements RandomPort {
  randomId(): string {
    return crypto.randomUUID();
  }
}

export const systemRandom: RandomPort = new SystemRandom();
