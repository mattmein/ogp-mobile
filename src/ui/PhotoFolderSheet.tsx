import type { Wanted } from '../cloud/photos';
import type { T } from '../i18n';
import { Sheet } from './Sheet';

/** Asks once for the folder in which photos go. */
export function PhotoFolderSheet(props: {
  wanted: Wanted;
  t: T;
  onPick: () => void;
  /** There is no such folder. */
  onNew: () => void;
  onClose: () => void;
}) {
  const { wanted, t } = props;
  const isGarden = wanted === 'garden';
  return (
    <Sheet title={t('photoFolder')} closeLabel={t('close')} onClose={props.onClose}>
      <div class="attention">
        <p>{isGarden ? t('photoFolderGarden') : t('photoFolderInside', { folder: wanted })}</p>
        <p class="muted">{t('photoFolderWhy')}</p>
        <div class="actions">
          {!isGarden && (
            <button type="button" class="button quiet" onClick={props.onNew}>
              {t('photoFolderNew')}
            </button>
          )}
          <button type="button" class="button" onClick={props.onPick}>
            {t('photoFolderPick')}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
