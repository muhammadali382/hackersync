import type { NotificationsPort } from '../shared/ports.ts';

export class WebExtNotifications implements NotificationsPort {
  async show(id: string, title: string, message: string): Promise<string> {
    return await browser.notifications.create(id, {
      type: 'basic',
      title,
      message,
    });
  }

  async clear(id: string): Promise<boolean> {
    return await browser.notifications.clear(id);
  }
}

export const notificationsPort: NotificationsPort = new WebExtNotifications();
