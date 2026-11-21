import type {
  AlarmCreateInfo,
  AlarmInfo,
  AlarmListener,
  AlarmsPort,
} from '../../src/shared/ports.ts';

export class FakeAlarms implements AlarmsPort {
  private alarms = new Map<string, AlarmInfo>();
  private listeners = new Set<AlarmListener>();
  private createdAlarmsHistory: AlarmInfo[] = [];

  async create(name: string, alarmInfo: AlarmCreateInfo): Promise<void> {
    let scheduledTime: number;

    if (alarmInfo.when !== undefined) {
      scheduledTime = alarmInfo.when;
    } else if (alarmInfo.delayInMinutes !== undefined) {
      scheduledTime = Date.now() + alarmInfo.delayInMinutes * 60_000;
    } else if (alarmInfo.periodInMinutes !== undefined) {
      scheduledTime = Date.now() + alarmInfo.periodInMinutes * 60_000;
    } else {
      scheduledTime = Date.now();
    }

    const alarm: AlarmInfo = {
      name,
      scheduledTime,
      periodInMinutes: alarmInfo.periodInMinutes,
    };

    this.alarms.set(name, alarm);
    this.createdAlarmsHistory.push(alarm);
  }

  async clear(name: string): Promise<boolean> {
    return this.alarms.delete(name);
  }

  async get(name: string): Promise<AlarmInfo | undefined> {
    return this.alarms.get(name);
  }

  onAlarm(listener: AlarmListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // Test helpers
  fire(name: string): void {
    const alarm = this.alarms.get(name) ?? {
      name,
      scheduledTime: Date.now(),
    };

    for (const listener of this.listeners) {
      listener(alarm);
    }
  }

  getCreatedAlarms(): AlarmInfo[] {
    return Array.from(this.alarms.values());
  }

  getCreatedAlarmsHistory(): AlarmInfo[] {
    return [...this.createdAlarmsHistory];
  }

  clearAll(): void {
    this.alarms.clear();
    this.createdAlarmsHistory = [];
  }
}
