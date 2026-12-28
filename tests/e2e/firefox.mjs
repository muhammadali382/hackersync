// Run with Node 22 --experimental-strip-types after npm run build.
// Only the disposable copy receives a loopback transport and test page.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { URL } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockGitHub } from '../mocks/github/index.ts';
import { createMockHackerRank } from '../mocks/hackerrank/index.ts';
import { assertProdDist } from '../../scripts/assert-prod-dist.mjs';

function installTransport(endpoint) {
  const { browser, Request } = globalThis;
  const send = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    return send(endpoint, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal: request.signal,
      body: JSON.stringify({
        url: request.url,
        method: request.method,
        headers: Object.fromEntries(request.headers),
        body: await request.text(),
      }),
    });
  };
  browser.tabs.create({ url: browser.runtime.getURL('scenario.html') });
}

async function scenario(endpoint) {
  const { browser, document, Event, setTimeout } = globalThis;
  const report = (step) =>
    globalThis.fetch(endpoint, { method: 'POST', body: JSON.stringify({ step }) });
  const frame = document.createElement('iframe');
  document.body.append(frame);
  async function wait(id, expected) {
    await report(id);
    for (let i = 0; i < 300; i++) {
      const el = frame.contentDocument?.getElementById(id);
      if (el && !el.disabled && (!expected || el.textContent === expected)) return el;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(id);
  }
  try {
    frame.width = '1100';
    frame.src = 'options.html#about';
    await wait('options-nav-about');
    const about = frame.contentDocument;
    const colors = {
      github: 'rgb(31, 35, 40)',
      linkedin: 'rgb(10, 102, 194)',
      email: 'rgb(196, 58, 47)',
      issue: 'rgb(26, 127, 55)',
    };
    for (const theme of ['lilac', 'mint', 'apricot', 'cobalt']) {
      about.documentElement.setAttribute('data-theme', theme);
      for (const [icon, expected] of Object.entries(colors)) {
        const mark = about.querySelector('.hs-project-icon--' + icon);
        if (!mark || frame.contentWindow.getComputedStyle(mark).backgroundColor !== expected)
          throw new Error(theme + ' ' + icon + ' icon');
      }
    }
    await report('contact-colors');
    const grid = about.querySelector('.hs-project-links--detailed');
    for (const [width, columns] of [
      [1100, 2],
      [380, 1],
    ]) {
      frame.width = String(width);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const tracks = frame.contentWindow.getComputedStyle(grid).gridTemplateColumns;
      if (tracks.split(' ').length !== columns || grid.scrollWidth > grid.clientWidth)
        throw new Error('Contact layout ' + width);
    }
    await report('contact-layout');
    frame.removeAttribute('width');
    frame.src = 'popup.html';
    await wait('popup-authenticate');
    frame.src = 'onboarding.html';
    (await wait('onboarding-start-login')).click();
    await wait('onboarding-user-code');
    const setup = await browser.tabs.getCurrent();
    const active = async () =>
      (await browser.tabs.query({ active: true, currentWindow: true }))[0]?.id;
    (await wait('onboarding-continue')).click();
    for (let i = 0; i < 40 && (await active()) === setup.id; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    if ((await active()) === setup.id) throw new Error('Device tab never opened');
    const mode = await wait('onboarding-repo-mode');
    for (let i = 0; i < 40 && (await active()) !== setup.id; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    if ((await active()) !== setup.id) throw new Error('Setup tab did not regain focus');
    await report('verified-return');
    mode.value = 'create';
    mode.dispatchEvent(new Event('change'));
    const name = await wait('onboarding-new-repo-name');
    name.value = 'practice';
    name.dispatchEvent(new Event('input'));
    if ((await wait('onboarding-visibility')).value !== 'private') throw new Error('visibility');
    (await wait('onboarding-create-repo')).click();
    for (let i = 0; i < 100; i++) {
      if ((await browser.storage.local.get('settings')).settings?.repo?.name === 'practice') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if ((await browser.storage.local.get('settings')).settings?.repo?.name !== 'practice')
      throw new Error('repository');
    await wait('onboarding-complete', "You're all set!");
    await wait('onboarding-sync-state', 'Enabled');
    (await wait('onboarding-import')).click();
    frame.width = '1040';
    frame.height = '720';
    const scan = await wait('import-scan-btn');
    const shellHeight = () =>
      frame.contentDocument.querySelector('.hs-settings-shell').offsetHeight;
    const initialHeight = shellHeight();
    scan.click();
    const page = await wait('import-page-check');
    const importDoc = page.ownerDocument;
    (await wait('import-filters')).click();
    if (!importDoc.querySelector('.hs-import-menu').open) throw new Error('filters closed');
    (await wait('import-filters')).click();
    (await wait('import-sort-Problem')).click();
    const row = importDoc.querySelector('[id^="import-row-"]');
    row.click();
    if (shellHeight() !== initialHeight) throw new Error('settings height changed');
    if (!importDoc.getElementById(row.id).checked) throw new Error('row selection');
    importDoc.getElementById(row.id).click();
    (await wait('import-page-check')).click();
    (await wait('import-start-btn')).click();
    (await wait('import-confirm-dialog-confirm')).click();
    await wait('import-summary', 'Import complete');
    await report('committed');
    (await wait('import-scan-btn')).click();
    await wait('import-summary', 'No new solutions found');
    if (importDoc.querySelector('.hs-import-table input, #import-start-btn, #import-method'))
      throw new Error('synced solutions selectable');
    await report('deduplicated');
    // Simulate persisted work after detection. Firefox delivers the real alarm.
    const now = Date.now();
    const { settings, auth } = await browser.storage.local.get(['settings', 'auth']);
    const repo = settings.repo;
    const keyBytes = new globalThis.TextEncoder().encode(
      JSON.stringify([auth.username, repo.owner, repo.name, repo.branch, repo.private])
    );
    const digest = await globalThis.crypto.subtle.digest('SHA-256', keyBytes);
    const destination = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
    const jobs = {};
    for (const [id, slug] of [
      ['600000001', 'py-if-else'],
      ['600000012', 'cpp-hello-world'],
    ]) {
      jobs[id] = {
        id,
        submissionId: id,
        destination,
        slug,
        contestSlug: 'master',
        state: 'DETECTED',
        createdAt: now,
        updatedAt: now,
        attempts: 0,
      };
    }
    await browser.storage.local.set({ jobs });
    browser.alarms.create('hackersync:sync-flush', { when: now + 2000 });
    for (let i = 0; i < 250; i++) {
      const stored = await browser.storage.local.get('jobs');
      if (Object.keys(jobs).every((id) => stored.jobs[id]?.state === 'COMPLETED')) {
        await report('done');
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('alarm');
  } catch {
    await report('failed');
  }
}

const gh = createMockGitHub();
gh.inject.scriptPoll(['success']);
const hr = createMockHackerRank();
hr.inject.seedBulkSubmissions(2, { status: 'Wrong Answer' });
hr.inject.seedBulkSubmissions(1);
const key = '/' + randomUUID();
const { promise, resolve, reject } = Promise.withResolvers();
let head;
let visitedDevicePage = false;
const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === key + '/device') visitedDevicePage = true;
  if (req.method !== 'POST' || req.url !== key) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { step, url, ...init } = JSON.parse(raw);
    if (step) {
      console.log('Firefox:', step);
      if (step === 'verified-return')
        assert.ok(visitedDevicePage, 'Expected the mock 404 device page');
      if (step === 'failed') throw new Error('Firefox scenario failed at the last reported step');
      if (step === 'committed' || step === 'deduplicated' || step === 'done') {
        const repo = gh.state.repos.get('octocat/practice');
        assert.ok(repo?.private);
        const solutions = [...repo.files.keys()].filter((path) => path.endsWith('/Solution.py'));
        assert.equal(solutions.length, 1);
        assert.match(repo.files.get(solutions[0]), /Neutral seeded solution 600000000/);
        assert.match(
          repo.files.get(solutions[0].replace('Solution.py', 'README.md')),
          /^<!-- generated by HackerSync -->/
        );
        const current = repo.branches.get('main');
        assert.ok(current);
        if (step === 'committed') head = current;
        else if (step === 'deduplicated') {
          assert.equal(current, head);
          hr.inject.seedBulkSubmissions(3, { startId: 600000010 });
        } else {
          assert.equal(repo.commits.get(current)?.parentSha, head);
          const cpp = [...repo.files.keys()].filter((path) => path.endsWith('/Solution.cpp'));
          assert.equal(cpp.length, 1);
          assert.match(repo.files.get(cpp[0]), /Neutral seeded solution 600000012/);
          assert.ok(
            ![...repo.files.values()].some((value) =>
              value.includes('Neutral seeded solution 600000001')
            )
          );
          resolve();
        }
      }
      res.end('ok');
      return;
    }
    const target = new URL(url);
    const mock = new Map([
      ['https://www.hackerrank.com', hr],
      ['https://github.com', gh],
      ['https://api.github.com', gh],
    ]).get(target.origin);
    assert.ok(mock, 'Unexpected service');
    const result = await mock.fetch(url, init);
    console.log(init.method, target.pathname, result.status);
    res.writeHead(result.status, Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch (error) {
    res.end();
    reject(error);
  }
});

assert.ok(assertProdDist().valid, 'Build a production dist first');
const dir = await mkdtemp(join(tmpdir(), 'hackersync-firefox-'));
let child, timer;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const endpoint = JSON.stringify('http://127.0.0.1:' + server.address().port + key);
  await cp('dist', dir, { recursive: true });
  // Replace only the standalone approval page in the disposable bundle.
  let replaced = false;
  for (const asset of await readdir(join(dir, 'assets'))) {
    if (!asset.endsWith('.js')) continue;
    const path = join(dir, 'assets', asset);
    const code = await readFile(path, 'utf8');
    const local = code.replaceAll(
      'https://github.com/login/device',
      JSON.parse(endpoint) + '/device'
    );
    if (local !== code) {
      await writeFile(path, local);
      replaced = true;
    }
  }
  assert.ok(replaced, 'Device login must stay on loopback in browser tests');
  const background = join(dir, 'background.js');
  const original = await readFile(background, 'utf8');
  await writeFile(join(dir, 'DEV_BUILD'), 'Firefox test only');
  assert.equal(assertProdDist(dir).valid, false, 'Test copy must fail the packaging guard');
  await writeFile(background, '(' + installTransport + ')(' + endpoint + ');\n' + original);
  await writeFile(join(dir, 'scenario.html'), '<body><script src="scenario.js"></script></body>');
  await writeFile(join(dir, 'scenario.js'), '(' + scenario + ')(' + endpoint + ');');
  child = spawn(
    process.execPath,
    [
      'node_modules/web-ext/bin/web-ext.js',
      'run',
      '--source-dir',
      dir,
      '--args=-headless',
      '--no-reload',
    ],
    { stdio: 'inherit' }
  );
  child.on('error', reject);
  child.on('exit', () => reject(new Error('Firefox runner exited early')));
  timer = setTimeout(() => reject(new Error('Firefox timed out')), 90000);
  await promise;
  assert.equal(
    await readFile('dist/background.js', 'utf8'),
    original,
    'Production background changed'
  );
  assert.ok(assertProdDist().valid);
  console.log(
    'PASS: Firefox private setup, accepted import, dedupe, alarm-driven queue and wrong answer exclusion'
  );
} finally {
  clearTimeout(timer);
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit');
    child.kill('SIGINT');
    const forceStop = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(forceStop);
  }
  server.close();
  server.closeAllConnections();
  await rm(dir, { recursive: true, force: true });
}
