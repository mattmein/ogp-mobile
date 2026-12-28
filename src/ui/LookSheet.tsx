import type { T } from '../i18n';
import { PhotoField } from './PhotoField';
import { Sheet } from './Sheet';

/** An entry for somebody who may look at the plan, but not change it. */
export function LookSheet(props: {
  title: string;
  about: string;
  photo: string | null;
  hasPlace: boolean;
  loadPhoto: (path: string) => Promise<Blob | null>;
  t: T;
  onClose: () => void;
}) {
  const { title, about, photo, t } = props;
  return (
    <Sheet title={title} closeLabel={t('close')} onClose={props.onClose}>
      <div class="entry-form">
        <p class="own-words">{about}</p>
        {photo && <PhotoField draft={{ path: photo }} hasPlace={props.hasPlace} load={props.loadPhoto} t={t} />}
      </div>
    </Sheet>
  );
}
