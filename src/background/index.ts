declare const browser: {
  alarms: {
    onAlarm: {
      addListener(callback: (alarm: { name: string }) => void): void;
    };
  };
};

// Top-level synchronous listener registered for MV2 event page alarms lifecycle
browser.alarms.onAlarm.addListener(() => {
  // no-op listener placeholder
});
