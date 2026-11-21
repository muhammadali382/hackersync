import type { NotificationsPort } from '../../src/shared/ports.ts';

export interface ShownNotification {
  id: string;
  title: string;
  message: string;
}

export class FakeNotifications implements NotificationsPort {
  private shown = new Map<string, ShownNotification>();
  private cleared: string[] = [];

  async show(id: string, title: string, message: string): Promise<string> {
    this.shown.set(id, { id, title, message });
    return id;
  }

  async clear(id: string): Promise<boolean> {
    this.cleared.push(id);
    return this.shown.delete(id);
  }

  // Test helpers
  getShown(): ShownNotification[] {
    return Array.from(this.shown.values());
  }

  getCleared(): string[] {
    return [...this.cleared];
  }

  reset(): void {
    this.shown.clear();
    this.cleared = [];
  }
}
