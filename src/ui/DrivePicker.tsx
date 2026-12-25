import type { DriveFile } from '../cloud/drive';
import type { T } from '../i18n';
import { Sheet } from './Sheet';

export type DriveChoice = Pick<DriveFile, 'id' | 'name' | 'lastModifiedBy'>;

/** Plans this app may already see; everything else goes through Google's own dialog. */
export function DrivePicker(props: {
  choices: DriveChoice[];
  t: T;
  onPick: (id: string) => void;
  onOther: () => void;
  onClose: () => void;
}) {
  const { choices, t } = props;
  return (
    <Sheet title={t('drivePlans')} closeLabel={t('close')} onClose={props.onClose}>
      {choices.map((file) => (
        <button key={file.id} type="button" class="choice" onClick={() => props.onPick(file.id)}>
          <span>{file.name}</span>
          <span class="muted">{file.lastModifiedBy}</span>
        </button>
      ))}
      <button type="button" class="text-button" onClick={props.onOther}>
        {t('pickOther')}
      </button>
    </Sheet>
  );
}
