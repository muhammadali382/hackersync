// Thin typed platform wrapper for browser.alarms API
export interface Alarm {
  name: string;
}

export type AlarmListener = (alarm: Alarm) => void;

export function addAlarmListener(callback: AlarmListener): void {
  browser.alarms.onAlarm.addListener(callback);
}
