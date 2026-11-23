import { mountDevHarness } from './dev-harness.ts';

const app = document.getElementById('app') ?? document.body;
const heading = document.createElement('h1');
heading.textContent = 'HackerSync Options';
app.appendChild(heading);

if (typeof __HACKERSYNC_DEV__ !== 'undefined' && __HACKERSYNC_DEV__) {
  mountDevHarness(app);
}
