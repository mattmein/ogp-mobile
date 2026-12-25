import type { T } from '../i18n';
import type { Snapshot } from '../store/session';
import { Sheet } from './Sheet';
import { statusDetail } from './status';

export function SyncSheet(props: {
  snapshot: Snapshot;
  t: T;
  onSync: () => void;
  onSignIn: () => void;
  onExport: () => void;
  onClose: () => void;
}) {
  const { snapshot, t } = props;
  const isDrive = snapshot.stored.source === 'drive';
  return (
    <Sheet title={snapshot.stored.name} closeLabel={t('close')} onClose={props.onClose}>
      <div class="attention">
        <p>{statusDetail(snapshot, t)}</p>
        {snapshot.changedBy && <p class="muted">{t('changedBy', { name: snapshot.changedBy })}</p>}
        <div class="actions">
          <button
            type="button"
            class={isDrive ? 'button quiet' : 'button'}
            onClick={props.onExport}
          >
            {t('export')}
          </button>
          {isDrive && (
            <button
              type="button"
              class="button"
              disabled={snapshot.status === 'syncing'}
              onClick={snapshot.status === 'auth' ? props.onSignIn : props.onSync}
            >
              {snapshot.status === 'auth' ? t('signIn') : t('syncNow')}
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}
