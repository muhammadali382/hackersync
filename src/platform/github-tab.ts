// Keep tab IDs in the initiating page only. No tab URLs or browsing history are read.
export async function openGitHubDeviceTab(): Promise<() => Promise<void>> {
  const setup = await browser.tabs.getCurrent();
  const approval = await browser.tabs.create({
    url: 'https://github.com/login/device',
    active: true,
  });
  return async () => {
    if (setup?.id === undefined || approval.id === undefined) return;
    const [active] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    if (active?.id === approval.id) {
      await browser.tabs.update(setup.id, { active: true });
    }
  };
}
