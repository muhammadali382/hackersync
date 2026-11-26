/**
 * src/ui/components/primitives.ts
 *
 * Accessible, zero-dependency UI primitives:
 * Button, Card, Stepper, Toast, Banner, Skeleton, EmptyState, Dialog.
 */

import { el, type DomChild } from './dom.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface ButtonProps {
  readonly id?: string | undefined;
  readonly label: string;
  readonly variant?: ButtonVariant | undefined;
  readonly type?: 'button' | 'submit' | 'reset' | undefined;
  readonly disabled?: boolean | undefined;
  readonly loading?: boolean | undefined;
  readonly ariaLabel?: string | undefined;
  readonly onClick?: ((ev: Event) => void) | undefined;
}

export function createButton(props: ButtonProps): HTMLButtonElement {
  const variant = props.variant ?? 'secondary';
  const variantClass = variant === 'secondary' ? '' : ` hs-btn--${variant}`;
  const attrs: Record<string, string> = {};
  if (props.ariaLabel) attrs['aria-label'] = props.ariaLabel;
  if (props.loading) attrs['aria-busy'] = 'true';

  return el('button', {
    id: props.id,
    type: props.type ?? 'button',
    className: `hs-btn${variantClass}`,
    text: props.loading ? `${props.label}...` : props.label,
    disabled: props.disabled === true || props.loading === true,
    attrs,
    onClick: props.onClick,
  });
}

export function createCard(title?: string, ...children: DomChild[]): HTMLElement {
  return el(
    'section',
    { className: 'hs-card hs-stack' },
    title ? el('h2', { text: title }) : null,
    ...children
  );
}

export interface StepItem {
  readonly id: string;
  readonly label: string;
}

export function createStepper(steps: readonly StepItem[], activeIndex: number): HTMLElement {
  const items = steps.map((step, index) => {
    const attrs: Record<string, string> = {};
    if (index === activeIndex) {
      attrs['aria-current'] = 'step';
    }
    return el('li', {
      id: `step-${step.id}`,
      className: 'hs-stepper__item',
      text: `${index + 1}. ${step.label}`,
      attrs,
    });
  });

  return el(
    'nav',
    { attrs: { 'aria-label': 'Onboarding progress' } },
    el('ol', { className: 'hs-stepper' }, ...items)
  );
}

export type BannerTone = 'info' | 'warn' | 'error' | 'success';

export interface BannerProps {
  readonly id?: string | undefined;
  readonly tone: BannerTone;
  readonly title: string;
  readonly message: string;
  readonly actionLabel?: string | undefined;
  readonly onAction?: (() => void) | undefined;
}

export function createBanner(props: BannerProps): HTMLElement {
  const role = props.tone === 'error' || props.tone === 'warn' ? 'alert' : 'status';
  const live = props.tone === 'error' ? 'assertive' : 'polite';

  return el(
    'div',
    {
      id: props.id,
      className: `hs-banner hs-banner--${props.tone} hs-stack`,
      role,
      attrs: { 'aria-live': live },
    },
    el('strong', { text: props.title }),
    el('p', { text: props.message }),
    props.actionLabel && props.onAction
      ? el(
          'div',
          { className: 'hs-row' },
          createButton({
            label: props.actionLabel,
            variant: props.tone === 'error' ? 'danger' : 'primary',
            onClick: props.onAction,
          })
        )
      : null
  );
}

export function createToast(message: string, tone: BannerTone = 'info'): HTMLElement {
  return el('div', {
    className: `hs-banner hs-banner--${tone}`,
    role: 'status',
    attrs: { 'aria-live': 'polite' },
    text: message,
  });
}

export function createSkeleton(lines = 3): HTMLElement {
  const bars = Array.from({ length: lines }, () =>
    el('div', { className: 'hs-skeleton', attrs: { 'aria-hidden': 'true' } })
  );
  return el(
    'div',
    { className: 'hs-stack', attrs: { 'aria-busy': 'true', 'aria-label': 'Loading' } },
    ...bars
  );
}

export function createEmptyState(
  title: string,
  description: string,
  action?: HTMLElement
): HTMLElement {
  return el(
    'div',
    { className: 'hs-empty hs-stack' },
    el('strong', { text: title }),
    el('p', { className: 'hs-muted', text: description }),
    action ?? null
  );
}

export interface DialogProps {
  readonly id?: string | undefined;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string | undefined;
  readonly destructive?: boolean | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function createDialog(props: DialogProps): HTMLElement {
  const titleId = `${props.id ?? 'hs-dialog'}-title`;
  const descId = `${props.id ?? 'hs-dialog'}-desc`;

  const confirmBtn = createButton({
    id: `${props.id ?? 'hs-dialog'}-confirm`,
    label: props.confirmLabel,
    variant: props.destructive ? 'danger' : 'primary',
    onClick: props.onConfirm,
  });

  const cancelBtn = createButton({
    id: `${props.id ?? 'hs-dialog'}-cancel`,
    label: props.cancelLabel ?? 'Cancel',
    variant: 'secondary',
    onClick: props.onCancel,
  });

  const dialog = el(
    'div',
    {
      id: props.id,
      className: 'hs-dialog-backdrop',
      onKeyDown: (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          props.onCancel();
        }
      },
    },
    el(
      'div',
      {
        className: 'hs-dialog hs-stack',
        role: 'dialog',
        attrs: {
          'aria-modal': 'true',
          'aria-labelledby': titleId,
          'aria-describedby': descId,
        },
      },
      el('h3', { id: titleId, text: props.title }),
      el('p', { id: descId, text: props.message }),
      el('div', { className: 'hs-row' }, confirmBtn, cancelBtn)
    )
  );

  return dialog;
}
