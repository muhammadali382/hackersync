import type { BadgeColor, BadgePort } from '../../src/shared/ports.ts';

export class FakeBadge implements BadgePort {
  private currentText: string | null = null;
  private currentColor: BadgeColor | null = null;
  private textHistory: (string | null)[] = [];
  private colorHistory: BadgeColor[] = [];

  async setText(text: string | null): Promise<void> {
    this.currentText = text;
    this.textHistory.push(text);
  }

  async setColor(color: BadgeColor): Promise<void> {
    this.currentColor = color;
    this.colorHistory.push(color);
  }

  // Test helpers
  getText(): string | null {
    return this.currentText;
  }

  getColor(): BadgeColor | null {
    return this.currentColor;
  }

  getTextHistory(): (string | null)[] {
    return [...this.textHistory];
  }

  getColorHistory(): BadgeColor[] {
    return [...this.colorHistory];
  }

  clear(): void {
    this.currentText = null;
    this.currentColor = null;
    this.textHistory = [];
    this.colorHistory = [];
  }
}
