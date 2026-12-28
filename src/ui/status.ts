import type { TextKey, T } from '../i18n';
import type { StoredPlan } from '../store/db';
import type { Snapshot, SyncStatus } from '../store/session';

const texts: Record<SyncStatus, TextKey> = {
  idle: 'syncing',
  syncing: 'syncing',
  ok: 'synced',
  unverified: 'unverified',
  offline: 'offline',
  auth: 'needSignIn',
  'read-only': 'readOnlyDrive',
  newer: 'newerStatus',
  full: 'driveFull',
  'device-full': 'errFull',
  gone: 'gone',
  busy: 'busy',
  failed: 'failed',
};

/** There is something only the user can decide. */
export const needsAttention = ({ conflicts, undone, stored }: Snapshot): boolean =>
  conflicts.length + undone.length > 0 || stored.replacedSave;

/** Entries and photos that the cloud does not have yet. */
export const waitingCount = ({ ops, photos }: Pick<StoredPlan, 'ops' | 'photos'>): number =>
  ops.length + (photos?.length ?? 0);

/** The one line that says whether everything is where it belongs. */
export function statusText(
  snapshot: Snapshot,
  t: T,
): { text: string; urgent: boolean; icon: 'sync' | 'alert' | 'file' | 'drive' | 'camera' } {
  const { stored, status } = snapshot;
  if (needsAttention(snapshot)) {
    return { text: t('needsAttention'), urgent: true, icon: 'alert' };
  }
  if (stored.source === 'local') {
    return { text: t(stored.unsaved ? 'unsaved' : 'localOnly'), urgent: stored.unsaved, icon: 'file' };
  }
  if (snapshot.wanted && status === 'ok') {
    return { text: t('photoFolder'), urgent: true, icon: 'camera' };
  }
  const waiting = waitingCount(stored);
  if (waiting && status !== 'syncing') {
    return { text: t('pending', { n: waiting }), urgent: status !== 'offline', icon: 'sync' };
  }
  const urgent = ['gone', 'full', 'device-full', 'failed'].includes(status);
  return { text: t(texts[status]), urgent, icon: urgent ? 'alert' : 'drive' };
}

/** The same with the reason, for the sheet behind the line. */
export function statusDetail(snapshot: Snapshot, t: T): string {
  if (snapshot.stored.source === 'local') return t('localOnly');
  const waiting = waitingCount(snapshot.stored);
  const status = t(texts[snapshot.status]);
  return waiting ? `${t('pending', { n: waiting })}. ${status}` : status;
}
