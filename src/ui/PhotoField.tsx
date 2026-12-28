import { useEffect, useState } from 'preact/hooks';
import { type PhotoFolder, splitPath } from '../cloud/photos';
import type { IsoDate } from '../core/types';
import type { TextKey, T } from '../i18n';
import type { StoredPhoto } from '../store/db';
import { errorKey } from './errors';
import { UiIcon } from './icons';
import { shrink } from './photo';
import { Sheet } from './Sheet';

/** The photo of an entry that is being written. */
export interface PhotoDraft {
  path: string | null;
  /** Only for a new one: its picture. */
  fresh?: StoredPhoto;
}

type Picture = { url: string } | 'loading' | { problem: TextKey };

function usePicture({ path, fresh }: PhotoDraft, load: (path: string) => Promise<Blob | null>): Picture {
  const [picture, setPicture] = useState<Picture>('loading');
  useEffect(() => {
    if (!path) return;
    let url = '';
    let isGone = false;
    setPicture('loading');
    const loading = fresh ? Promise.resolve(new Blob([fresh.bytes])) : load(path);
    loading.then(
      (blob) => {
        if (isGone) return;
        if (blob) url = URL.createObjectURL(blob);
        setPicture(blob ? { url } : { problem: 'photoElsewhere' });
      },
      (error) => {
        console.error(error);
        if (!isGone) setPicture({ problem: errorKey(error) });
      },
    );
    return () => {
      isGone = true;
      URL.revokeObjectURL(url);
    };
  }, [path]);
  return picture;
}

/** One photo: from the camera or from the device, and a tap makes it large. */
export function PhotoField(props: {
  draft: PhotoDraft;
  /** Plans outside Google Drive have no place for photos. */
  hasPlace: boolean;
  load: (path: string) => Promise<Blob | null>;
  t: T;
  /** Missing where nothing can be changed. */
  edit?: {
    folder: PhotoFolder;
    today: IsoDate;
    onChange: (draft: PhotoDraft) => void;
    onBusy: (isBusy: boolean) => void;
    onError: (error: TextKey | null) => void;
  };
}) {
  const { draft, hasPlace, t, edit } = props;
  const [isBusy, setBusy] = useState(false);
  const [isLarge, setLarge] = useState(false);
  const [broken, setBroken] = useState<string | null>(null);
  const picture = usePicture(draft, props.load);

  const take = async (file: File | undefined) => {
    if (!file || !edit) return;
    const { folder, today, onChange, onBusy, onError } = edit;
    setBusy(true);
    onBusy(true);
    onError(null);
    try {
      const bytes = await shrink(file);
      // As the desktop names them, so that two never collide; the date instead of the old name.
      const path = `${folder}/${crypto.randomUUID().replaceAll('-', '')}_${today}.jpg`;
      onChange({ path, fresh: { path, bytes } });
    } catch (error) {
      console.error(error);
      onError(errorKey(error));
    }
    setBusy(false);
    onBusy(false);
  };
  const source = (key: 'takePhoto' | 'choosePhoto', icon: 'camera' | 'picture') => (
    <label class="button quiet">
      <UiIcon name={icon} size={20} />
      {t(key)}
      <input
        type="file"
        accept="image/*"
        capture={key === 'takePhoto' ? 'environment' : undefined}
        disabled={isBusy}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void take(file);
        }}
      />
    </label>
  );

  if (!draft.path && !hasPlace) return <p class="muted">{t('photoOnlyDrive')}</p>;
  return (
    <div class="photo-field" role="group" aria-label={t('photo')}>
      {draft.path && (
        <div class="photo">
          {broken === draft.path ? (
            <p class="muted">{t('errPhoto')}</p>
          ) : picture === 'loading' ? (
            <p class="muted">{t('photoLoading')}</p>
          ) : 'url' in picture ? (
            <button type="button" aria-label={t('photoLarge')} onClick={() => setLarge(true)}>
              <img src={picture.url} alt={t('photo')} onError={() => setBroken(draft.path)} />
            </button>
          ) : (
            <p class="muted">
              {t(hasPlace ? picture.problem : 'photoOnlyDrive', {
                folder: splitPath(draft.path)?.folder ?? draft.path,
              })}
            </p>
          )}
          {edit && (
            <button
              type="button"
              class="icon-button"
              aria-label={t('removePhoto')}
              onClick={() => edit.onChange({ path: null })}
            >
              <UiIcon name="trash" size={20} />
            </button>
          )}
        </div>
      )}
      {isBusy && <p class="muted">{t('photoLoading')}</p>}
      {edit && !draft.path && (
        <div class="photo-actions">
          {source('takePhoto', 'camera')}
          {source('choosePhoto', 'picture')}
        </div>
      )}
      {isLarge && typeof picture === 'object' && 'url' in picture && (
        <Sheet isPage title={t('photo')} closeLabel={t('back')} onClose={() => setLarge(false)}>
          <img class="photo-large" src={picture.url} alt={t('photo')} />
        </Sheet>
      )}
    </div>
  );
}
