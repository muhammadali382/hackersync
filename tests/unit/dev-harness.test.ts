import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { mountDevHarness } from '../../src/ui/options/dev-harness.ts';
import { messagingPort } from '../../src/platform/messaging.ts';

interface MockNode {
  id: string;
  tagName: string;
  textContent: string;
  value: string;
  onclick?: (() => Promise<void> | void) | null;
  children: MockNode[];
  attributes: Map<string, string>;
  appendChild(child: MockNode): void;
  removeChild(child: MockNode): void;
  replaceChildren(...newChildren: MockNode[]): void;
  setAttribute(name: string, val: string): void;
  querySelector(selector: string): MockNode | null;
  querySelectorAll(selector: string): MockNode[];
  click(): void;
}

function createMockNode(tagName: string): MockNode {
  const node: MockNode = {
    id: '',
    tagName: tagName.toUpperCase(),
    textContent: '',
    value: '',
    onclick: null,
    children: [],
    attributes: new Map(),
    appendChild(child) {
      node.children.push(child);
    },
    removeChild(child) {
      const idx = node.children.indexOf(child);
      if (idx !== -1) node.children.splice(idx, 1);
    },
    replaceChildren(...newChildren) {
      node.children = [...newChildren];
    },
    setAttribute(name, val) {
      node.attributes.set(name, val);
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const matches: MockNode[] = [];
      function search(curr: MockNode) {
        if (selector.startsWith('#') && curr.id === selector.slice(1)) {
          matches.push(curr);
        } else if (selector.toUpperCase() === curr.tagName) {
          matches.push(curr);
        }
        for (const ch of curr.children) {
          search(ch);
        }
      }
      for (const ch of node.children) {
        search(ch);
      }
      return matches;
    },
    click() {
      if (node.onclick) {
        void node.onclick();
      }
    },
  };
  return node;
}

describe('src/ui/options/dev-harness.ts (Dev Smoke Harness UI)', () => {
  let originalDocument: unknown;

  beforeEach(() => {
    originalDocument = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = {
      createElement: (tag: string) => createMockNode(tag),
      body: createMockNode('body'),
    };
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).document = originalDocument;
    vi.restoreAllMocks();
  });

  it('renders all smoke harness controls and logs to status box', () => {
    const container = createMockNode('div');
    mountDevHarness(container as unknown as HTMLElement);

    const harness = container.querySelector('#dev-smoke-harness');
    expect(harness).not.toBeNull();

    const statusBox = container.querySelector('#dev-harness-status');
    expect(statusBox).not.toBeNull();
    expect(statusBox?.textContent).toContain('Ready');

    const buttons = container.querySelectorAll('button').map((b) => b.textContent);
    expect(buttons).toContain('Connect GitHub');
    expect(buttons).toContain('Check Login Status');
    expect(buttons).toContain('Retry Identity Verification');
    expect(buttons).toContain('List Repos');
    expect(buttons).toContain('Select Repo');
    expect(buttons).toContain('Push Smoke Files (Sandbox)');
    expect(buttons).toContain('Logout');

    const slugInput = container.querySelector('#dev-slug-input');
    expect(slugInput).not.toBeNull();
    expect(slugInput?.value).toBe('p2-smoke');
  });

  it('shows verifying identity status and retry button when verified is false', async () => {
    const container = createMockNode('div');
    mountDevHarness(container as unknown as HTMLElement);

    vi.spyOn(messagingPort, 'send').mockResolvedValueOnce({
      ok: true,
      data: { authenticated: true, verified: false, username: null },
    } as any);

    const btnStatus = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Check Login Status'));
    btnStatus?.click();

    await new Promise((r) => setTimeout(r, 0));

    const statusBox = container.querySelector('#dev-harness-status');
    expect(statusBox?.textContent).toContain('connected, verifying identity...');

    const retryBtn = container.querySelector('#dev-retry-verify');
    expect(retryBtn).not.toBeNull();
  });

  it('validates slug and passes normalized slug to DEV_PUSH_SMOKE', async () => {
    const container = createMockNode('div');
    mountDevHarness(container as unknown as HTMLElement);

    const repoSelect = container.querySelector('#dev-repo-select');
    if (!repoSelect) return;
    const opt = createMockNode('option');
    opt.value = 'octocat/my-sandbox';
    repoSelect.appendChild(opt);
    repoSelect.value = 'octocat/my-sandbox';

    const slugInput = container.querySelector('#dev-slug-input');
    if (!slugInput) return;
    slugInput.value = 'custom-problem-slug';

    const sendSpy = vi.spyOn(messagingPort, 'send').mockResolvedValueOnce({
      ok: true,
      data: { result: { status: 'committed', commitSha: 'sha999' } },
    } as any);

    const pushBtn = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Push Smoke Files'));
    pushBtn?.click();

    await new Promise((r) => setTimeout(r, 0));

    const pushCall = sendSpy.mock.calls.find(
      (c) => (c[0] as { type?: string })?.type === 'DEV_PUSH_SMOKE'
    );
    expect(pushCall).toBeDefined();
    expect((pushCall?.[0] as { payload?: { slug?: string } })?.payload?.slug).toBe(
      'custom-problem-slug'
    );
  });

  it('aborts push before sending if slug is invalid', async () => {
    const container = createMockNode('div');
    mountDevHarness(container as unknown as HTMLElement);

    const repoSelect = container.querySelector('#dev-repo-select');
    if (!repoSelect) return;
    const opt = createMockNode('option');
    opt.value = 'octocat/my-sandbox';
    repoSelect.appendChild(opt);
    repoSelect.value = 'octocat/my-sandbox';

    const slugInput = container.querySelector('#dev-slug-input');
    if (!slugInput) return;
    slugInput.value = 'invalid/slug/with/slashes';

    const sendSpy = vi.spyOn(messagingPort, 'send');

    const pushBtn = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Push Smoke Files'));
    pushBtn?.click();

    await new Promise((r) => setTimeout(r, 0));

    const statusBox = container.querySelector('#dev-harness-status');
    expect(statusBox?.textContent).toContain('ABORTED: Invalid slug');

    const devPushCalls = sendSpy.mock.calls.filter(
      (c) => (c[0] as { type?: string })?.type === 'DEV_PUSH_SMOKE'
    );
    expect(devPushCalls.length).toBe(0);
  });

  it('enforces sandbox safety check and refuses push to non-sandbox repository', async () => {
    const container = createMockNode('div');
    mountDevHarness(container as unknown as HTMLElement);

    const repoSelect = container.querySelector('#dev-repo-select');
    expect(repoSelect).not.toBeNull();
    if (!repoSelect) return;

    const opt = createMockNode('option');
    opt.value = 'octocat/production-code';
    opt.textContent = 'octocat/production-code';
    repoSelect.appendChild(opt);
    repoSelect.value = 'octocat/production-code';

    const sendSpy = vi.spyOn(messagingPort, 'send');

    const pushBtn = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Push Smoke Files'));
    expect(pushBtn).toBeDefined();

    pushBtn?.click();

    const statusBox = container.querySelector('#dev-harness-status');
    expect(statusBox?.textContent).toContain('ABORTED');
    expect(statusBox?.textContent).toContain("does not contain 'sandbox'");

    // Assert that DEV_PUSH_SMOKE was never sent to background
    const devPushCalls = sendSpy.mock.calls.filter(
      (c) => (c[0] as { type?: string })?.type === 'DEV_PUSH_SMOKE'
    );
    expect(devPushCalls.length).toBe(0);
  });

  it('allows smoke push when repository contains sandbox in its name', async () => {
    const container = createMockNode('div');
    mountDevHarness(container as unknown as HTMLElement);

    const repoSelect = container.querySelector('#dev-repo-select');
    expect(repoSelect).not.toBeNull();
    if (!repoSelect) return;

    const opt = createMockNode('option');
    opt.value = 'octocat/hackersync-sandbox';
    opt.textContent = 'octocat/hackersync-sandbox';
    repoSelect.appendChild(opt);
    repoSelect.value = 'octocat/hackersync-sandbox';

    vi.spyOn(messagingPort, 'send').mockResolvedValueOnce({
      ok: true,
      data: { result: { status: 'committed', commitSha: 'sha123' } },
    } as any);

    const pushBtn = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Push Smoke Files'));

    pushBtn?.click();

    // Allow promise microtasks to run
    await new Promise((r) => setTimeout(r, 0));

    const statusBox = container.querySelector('#dev-harness-status');
    expect(statusBox?.textContent).toContain('Smoke files pushed successfully');
  });
});
