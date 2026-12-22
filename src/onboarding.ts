import { openGitHubDeviceTab } from './platform/github-tab.ts';
import { messagingPort } from './platform/messaging.ts';
import { storagePort } from './platform/storage.ts';
import { initOnboarding } from './ui/onboarding/index.ts';

const query = new URLSearchParams(window.location.search);
void initOnboarding(document.getElementById('app') ?? document.body, messagingPort, storagePort, {
  openDeviceTab: openGitHubDeviceTab,
  authenticate: query.get('authenticate') === '1',
  repository: query.get('repository') === '1',
});
