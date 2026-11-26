/**
 * src/background/feedback.ts
 *
 * Single coalesced notification + badge state updates per sync outcome (P4-T7, PLAN §4.3).
 */

import type { BadgePort, NotificationsPort } from '../shared/ports.js';

export const SYNC_NOTIFICATION_ID = 'hackersync:sync';

export type SyncFeedbackState =
  | { readonly kind: 'syncing' }
  | { readonly kind: 'committed'; readonly title: string; readonly languageLabel: string }
  | { readonly kind: 'noop' }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'skipped' };

/**
 * Update toolbar badge and emit at most one coalesced notification for sync completion/failure.
 */
export async function applySyncFeedback(
  notifications: NotificationsPort,
  badge: BadgePort,
  state: SyncFeedbackState
): Promise<void> {
  switch (state.kind) {
    case 'syncing':
      await badge.setColor('#2563eb');
      await badge.setText('...');
      return;
    case 'committed':
      await badge.setColor('#16a34a');
      await badge.setText('✓');
      await notifications.show(
        SYNC_NOTIFICATION_ID,
        'HackerSync: Synced',
        `${state.title} [${state.languageLabel}]`
      );
      return;
    case 'noop':
      await badge.setColor('#16a34a');
      await badge.setText('✓');
      return;
    case 'failed':
      await badge.setColor('#dc2626');
      await badge.setText('!');
      await notifications.show(SYNC_NOTIFICATION_ID, 'HackerSync: Sync Failed', state.reason);
      return;
    case 'skipped':
      await badge.setText('');
      return;
  }
}
