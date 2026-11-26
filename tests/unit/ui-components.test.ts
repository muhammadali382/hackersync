import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '../../src/shared/errors.js';
import { createErrorBanner, mapErrorCodeToUi } from '../../src/ui/components/error-banner.js';
import {
  createBanner,
  createButton,
  createCard,
  createDialog,
  createEmptyState,
  createSkeleton,
  createStepper,
  createToast,
} from '../../src/ui/components/primitives.js';
import { FakeDomElement, installFakeDocument } from './dom-shim.js';

describe('UI primitives and error taxonomy banners (P5-T1, P5-T7, P5-T8)', () => {
  let env: ReturnType<typeof installFakeDocument>;

  beforeEach(() => {
    env = installFakeDocument();
  });

  afterEach(() => {
    env.cleanup();
  });

  it('renders accessible Button states including loading aria-busy', () => {
    const onClick = vi.fn();
    const btn = createButton({
      id: 'btn-1',
      label: 'Save',
      variant: 'primary',
      loading: true,
      onClick,
    }) as unknown as FakeDomElement;

    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('Save...');
    btn.click();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('renders Stepper with aria-current="step" on active step only', () => {
    const nav = createStepper(
      [
        { id: 'welcome', label: 'Welcome' },
        { id: 'github', label: 'GitHub' },
        { id: 'repo', label: 'Repo' },
      ],
      1
    ) as unknown as FakeDomElement;

    expect(nav.getAttribute('aria-label')).toBe('Onboarding progress');
    const items = nav.findAll((n) => n.tagName === 'LI');
    expect(items).toHaveLength(3);
    expect(items[0]?.getAttribute('aria-current')).toBeNull();
    expect(items[1]?.getAttribute('aria-current')).toBe('step');
    expect(items[2]?.getAttribute('aria-current')).toBeNull();
  });

  it('renders Banner, Toast, Card, Skeleton, and EmptyState with ARIA semantics', () => {
    const alert = createBanner({
      tone: 'error',
      title: 'Failed',
      message: 'Oops',
      actionLabel: 'Retry',
      onAction: () => {},
    }) as unknown as FakeDomElement;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.getAttribute('aria-live')).toBe('assertive');

    const toast = createToast('Synced!') as unknown as FakeDomElement;
    expect(toast.getAttribute('role')).toBe('status');
    expect(toast.getAttribute('aria-live')).toBe('polite');

    const card = createCard(
      'Settings',
      createSkeleton(2),
      createEmptyState('None', 'Empty')
    ) as unknown as FakeDomElement;
    expect(card.findAll((n) => n.className === 'hs-skeleton')).toHaveLength(2);
    expect(card.findAll((n) => n.className.includes('hs-empty'))).toHaveLength(1);
  });

  it('renders Dialog with aria-modal, aria-labelledby, and closes on Escape', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const dialogBackdrop = createDialog({
      id: 'confirm-reset',
      title: 'Reset?',
      message: 'Confirm reset',
      confirmLabel: 'Reset',
      destructive: true,
      onConfirm,
      onCancel,
    }) as unknown as FakeDomElement;

    const dialog = dialogBackdrop.findAll((n) => n.getAttribute('role') === 'dialog')[0];
    expect(dialog).toBeDefined();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).toBe('confirm-reset-title');

    dialogBackdrop.dispatchEvent('keydown', { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);

    const confirmBtn = dialogBackdrop.findById('confirm-reset-confirm');
    confirmBtn?.click();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('maps every ErrorCode in QUALITY §5 to user-friendly banner & action', () => {
    const codes: ErrorCode[] = [
      ErrorCode.NEEDS_HR_LOGIN,
      ErrorCode.NEEDS_AUTH,
      ErrorCode.REPO_MISSING,
      ErrorCode.ADAPTER_SCHEMA_MISMATCH,
      ErrorCode.RATE_LIMITED,
      ErrorCode.NETWORK,
      ErrorCode.REF_CONFLICT,
      ErrorCode.SKIPPED_ASSESSMENT,
      ErrorCode.COLLISION_UNOWNED_PATH,
      ErrorCode.COLLISION_SLUG_NORMALIZATION,
      ErrorCode.PATH_REJECTED,
      ErrorCode.FORBIDDEN,
    ];

    for (const code of codes) {
      const info = mapErrorCodeToUi(code);
      expect(info.title.length).toBeGreaterThan(0);
      expect(info.message.length).toBeGreaterThan(0);
    }

    const onAction = vi.fn();
    const banner = createErrorBanner(ErrorCode.NEEDS_AUTH, onAction) as unknown as FakeDomElement;
    const actionBtn = banner.findAll((n) => n.tagName === 'BUTTON')[0];
    actionBtn?.click();
    expect(onAction).toHaveBeenCalledWith('reconnect_github');
  });
});
