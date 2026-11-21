import type { BadgeColor, BadgePort } from '../shared/ports.ts';

export class WebExtBadge implements BadgePort {
  async setText(text: string | null): Promise<void> {
    await browser.browserAction.setBadgeText({ text });
  }

  async setColor(color: BadgeColor): Promise<void> {
    await browser.browserAction.setBadgeBackgroundColor({ color });
  }
}

export const badgePort: BadgePort = new WebExtBadge();
