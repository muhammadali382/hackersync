/**
 * tests/unit/dom-shim.ts
 *
 * Lightweight DOM & Shadow DOM test shim for zero-dependency Vitest UI tests.
 */

export class FakeDomElement {
  id = '';
  tagName: string;
  className = '';
  textContent = '';
  type = '';
  value = '';
  placeholder = '';
  checked = false;
  disabled = false;
  htmlFor = '';
  href = '';
  target = '';
  rel = '';
  style: Record<string, string> = {};
  children: FakeDomElement[] = [];
  shadowRoot: FakeShadowRoot | null = null;
  private attrs = new Map<string, string>();
  private listeners = new Map<string, Array<(ev: unknown) => void>>();

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get firstChild(): FakeDomElement | null {
    return this.children[0] ?? null;
  }

  setAttribute(name: string, val: string): void {
    this.attrs.set(name, val);
    if (name === 'id') this.id = val;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  appendChild(child: FakeDomElement): FakeDomElement {
    this.children.push(child);
    return child;
  }

  removeChild(child: FakeDomElement): FakeDomElement {
    this.children = this.children.filter((c) => c !== child);
    return child;
  }

  replaceChildren(...nodes: FakeDomElement[]): void {
    this.children = [...nodes];
  }

  replaceChild(next: FakeDomElement, prev: FakeDomElement): FakeDomElement {
    const idx = this.children.indexOf(prev);
    if (idx >= 0) {
      this.children[idx] = next;
    } else {
      this.children.push(next);
    }
    return prev;
  }

  addEventListener(type: string, listener: (ev: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatchEvent(type: string, ev: Record<string, unknown> = {}): void {
    const list = this.listeners.get(type) ?? [];
    for (const fn of list) {
      fn({ target: this, currentTarget: this, ...ev });
    }
  }

  click(): void {
    if (this.disabled) return;
    this.dispatchEvent('click');
  }

  attachShadow(_init: { mode: 'open' | 'closed' }): FakeShadowRoot {
    this.shadowRoot = new FakeShadowRoot();
    return this.shadowRoot;
  }

  findById(targetId: string): FakeDomElement | null {
    if (this.id === targetId) return this;
    for (const child of this.children) {
      const found = child.findById(targetId);
      if (found) return found;
    }
    return null;
  }

  findAll(predicate: (node: FakeDomElement) => boolean): FakeDomElement[] {
    const results: FakeDomElement[] = [];
    if (predicate(this)) results.push(this);
    for (const child of this.children) {
      results.push(...child.findAll(predicate));
    }
    return results;
  }
}

export class FakeShadowRoot extends FakeDomElement {
  constructor() {
    super('#shadow-root');
  }

  getElementById(id: string): FakeDomElement | null {
    return this.findById(id);
  }
}

export function installFakeDocument(): {
  body: FakeDomElement;
  focusCalls: number;
  cleanup: () => void;
} {
  const originalDocument = (globalThis as Record<string, unknown>)['document'];
  const body = new FakeDomElement('body');
  let focusCalls = 0;

  const fakeDoc = {
    body,
    readyState: 'complete',
    activeElement: {
      focus: () => {
        focusCalls += 1;
      },
    },
    createElement: (tag: string) => new FakeDomElement(tag),
    getElementById: (id: string) => body.findById(id),
    addEventListener: () => {},
  };

  (globalThis as Record<string, unknown>)['document'] = fakeDoc;

  return {
    body,
    get focusCalls() {
      return focusCalls;
    },
    cleanup: () => {
      (globalThis as Record<string, unknown>)['document'] = originalDocument;
    },
  };
}
