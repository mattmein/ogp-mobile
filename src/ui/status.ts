import type { TextKey, T } from '../i18n';
import type { Snapshot, SyncStatus } from '../store/session';

const texts: Record<SyncStatus, TextKey> = {
  idle: 'syncing',
  syncing: 'syncing',
  ok: 'synced',
  unverified: 'unverified',
  offline: 'offline',
  auth: 'needSignIn',
  'read-only': 'readOnlyDrive',
  gone: 'gone',
  busy: 'busy',
  failed: 'failed',
};

/** The one line that says whether everything is where it belongs. */
export function statusText(
  snapshot: Snapshot,
  t: T,
): { text: string; urgent: boolean; icon: 'sync' | 'alert' | 'file' | 'drive' } {
  const { stored, status, conflicts, missing } = snapshot;
  if (conflicts.length || missing.length) {
    return { text: t('needsAttention'), urgent: true, icon: 'alert' };
  }
  if (stored.source === 'local') {
    return { text: t(stored.unsaved ? 'unsaved' : 'localOnly'), urgent: stored.unsaved, icon: 'file' };
  }
  const waiting = stored.ops.length;
  if (waiting && status !== 'syncing') {
    return { text: t('pending', { n: waiting }), urgent: status !== 'offline', icon: 'sync' };
  }
  const urgent = status === 'read-only' || status === 'gone' || status === 'failed';
  return { text: t(texts[status]), urgent, icon: urgent ? 'alert' : 'drive' };
}

/** The same with the reason, for the sheet behind the line. */
export function statusDetail(snapshot: Snapshot, t: T): string {
  if (snapshot.stored.source === 'local') return t('localOnly');
  const waiting = snapshot.stored.ops.length;
  const status = t(texts[snapshot.status]);
  return waiting ? `${t('pending', { n: waiting })}. ${status}` : status;
}
