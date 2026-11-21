import type { AlarmCreateInfo, AlarmInfo, AlarmListener, AlarmsPort } from '../shared/ports.ts';

export class WebExtAlarms implements AlarmsPort {
  async create(name: string, alarmInfo: AlarmCreateInfo): Promise<void> {
    await browser.alarms.create(name, alarmInfo);
  }

  async clear(name: string): Promise<boolean> {
    return await browser.alarms.clear(name);
  }

  async get(name: string): Promise<AlarmInfo | undefined> {
    const alarm = await browser.alarms.get(name);
    if (!alarm) {
      return undefined;
    }
    return {
      name: alarm.name,
      scheduledTime: alarm.scheduledTime,
      periodInMinutes: alarm.periodInMinutes,
    };
  }

  onAlarm(listener: AlarmListener): () => void {
    const wrappedListener = (alarm: browser.alarms.Alarm) => {
      listener({
        name: alarm.name,
        scheduledTime: alarm.scheduledTime,
        periodInMinutes: alarm.periodInMinutes,
      });
    };
    browser.alarms.onAlarm.addListener(wrappedListener);
    return () => {
      browser.alarms.onAlarm.removeListener(wrappedListener);
    };
  }
}

export const alarmsPort: AlarmsPort = new WebExtAlarms();

export function addAlarmListener(callback: AlarmListener): () => void {
  return alarmsPort.onAlarm(callback);
}
