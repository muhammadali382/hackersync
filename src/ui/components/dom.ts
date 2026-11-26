/**
 * src/ui/components/dom.ts
 *
 * Strictly textContent-safe DOM element builder (zero innerHTML, zero XSS).
 */

export type DomChild = HTMLElement | string | null | undefined | false;

export interface ElementProps {
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  readonly text?: string | undefined;
  readonly type?: string | undefined;
  readonly value?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly checked?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly htmlFor?: string | undefined;
  readonly href?: string | undefined;
  readonly target?: string | undefined;
  readonly rel?: string | undefined;
  readonly role?: string | undefined;
  readonly tabIndex?: number | undefined;
  readonly attrs?: Readonly<Record<string, string>> | undefined;
  readonly onClick?: ((ev: Event) => void) | undefined;
  readonly onChange?: ((ev: Event) => void) | undefined;
  readonly onInput?: ((ev: Event) => void) | undefined;
  readonly onSubmit?: ((ev: Event) => void) | undefined;
  readonly onKeyDown?: ((ev: KeyboardEvent) => void) | undefined;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps = {},
  ...children: DomChild[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  if (props.id !== undefined) node.id = props.id;
  if (props.className !== undefined) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;

  if (props.attrs && typeof node.setAttribute === 'function') {
    for (const [k, v] of Object.entries(props.attrs)) {
      node.setAttribute(k, v);
    }
  }

  if (props.role !== undefined && typeof node.setAttribute === 'function') {
    node.setAttribute('role', props.role);
  }
  if (props.tabIndex !== undefined && typeof node.setAttribute === 'function') {
    node.setAttribute('tabindex', String(props.tabIndex));
  }

  const asRec = node as unknown as Record<string, unknown>;
  if (props.type !== undefined) asRec['type'] = props.type;
  if (props.value !== undefined) asRec['value'] = props.value;
  if (props.placeholder !== undefined) asRec['placeholder'] = props.placeholder;
  if (props.checked !== undefined) asRec['checked'] = props.checked;
  if (props.disabled !== undefined) asRec['disabled'] = props.disabled;
  if (props.htmlFor !== undefined) {
    asRec['htmlFor'] = props.htmlFor;
    if (typeof node.setAttribute === 'function') {
      node.setAttribute('for', props.htmlFor);
    }
  }
  if (props.href !== undefined) asRec['href'] = props.href;
  if (props.target !== undefined) asRec['target'] = props.target;
  if (props.rel !== undefined) asRec['rel'] = props.rel;

  if (props.onClick && typeof node.addEventListener === 'function') {
    node.addEventListener('click', props.onClick);
  }
  if (props.onChange && typeof node.addEventListener === 'function') {
    node.addEventListener('change', props.onChange);
  }
  if (props.onInput && typeof node.addEventListener === 'function') {
    node.addEventListener('input', props.onInput);
  }
  if (props.onSubmit && typeof node.addEventListener === 'function') {
    node.addEventListener('submit', props.onSubmit);
  }
  if (props.onKeyDown && typeof node.addEventListener === 'function') {
    node.addEventListener('keydown', props.onKeyDown as EventListener);
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string') {
      const span = document.createElement('span');
      span.textContent = child;
      node.appendChild(span);
    } else {
      node.appendChild(child);
    }
  }

  return node;
}

export function clearChildren(node: HTMLElement): void {
  const list = (node as unknown as { children?: unknown[] }).children;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  if (Array.isArray(list)) {
    list.length = 0;
  }
}
