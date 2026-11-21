import type { RandomPort } from '../../src/shared/ports.ts';

export class FakeRandom implements RandomPort {
  private sequence: string[];
  private counter = 0;

  constructor(sequence: string[] = []) {
    this.sequence = [...sequence];
  }

  randomId(): string {
    if (this.counter < this.sequence.length) {
      const id = this.sequence[this.counter];
      this.counter++;
      if (id !== undefined) {
        return id;
      }
    }
    this.counter++;
    return `fake-uuid-${this.counter}`;
  }

  // Test helpers
  setSequence(sequence: string[]): void {
    this.sequence = [...sequence];
    this.counter = 0;
  }

  reset(): void {
    this.counter = 0;
  }
}
