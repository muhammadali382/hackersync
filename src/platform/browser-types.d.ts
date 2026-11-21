// Temporary ambient browser type declarations until P1-T4b (@types/firefox-webext-browser)
declare const browser: {
  alarms: {
    onAlarm: {
      addListener(callback: (alarm: { name: string }) => void): void;
    };
  };
};
