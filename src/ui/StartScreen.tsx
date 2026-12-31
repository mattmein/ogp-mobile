import { useRef, useState } from 'preact/hooks';
import type { Lang } from '../core/types';
import { formatDate, type T } from '../i18n';
import type { StoredPlan } from '../store/db';
import { UiIcon } from './icons';
import { Sheet } from './Sheet';
import { waitingCount } from './status';

export function StartScreen(props: {
  plans: StoredPlan[];
  cloud: boolean;
  signedIn: boolean;
  busy: boolean;
  lang: Lang;
  t: T;
  onOpen: (key: string) => void;
  onOpenDrive: () => void;
  onOpenFile: (file: File) => void;
  onExample: () => void;
  onRemove: (key: string) => void;
  onLang: () => void;
  onSignOut: () => void;
}) {
  const { plans, cloud, busy, lang, t } = props;
  const input = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState<StoredPlan | null>(null);

  return (
    <main class="start">
      <header class="start-head">
        <img src="./icon.svg" alt="" width={56} height={56} />
        <div>
          <h1>{t('appName')}</h1>
          <p class="muted">{t('tagline')}</p>
        </div>
      </header>

      {plans.length > 0 && (
        <section>
          <h2>{t('yourPlans')}</h2>
          <ul class="plans">
            {plans.map((plan) => (
              <li key={plan.key}>
                <button type="button" class="row" onClick={() => props.onOpen(plan.key)}>
                  <span class="row-main">
                    <span class="row-title">{plan.name.replace(/\.ogp$/i, '')}</span>
                    <span class="row-sub">
                      {plan.source === 'drive' ? 'Google Drive' : t('localOnly')}
                      {waitingCount(plan) > 0 && ` · ${t('pending', { n: waitingCount(plan) })}`}
                      {plan.source === 'local' &&
                        ` · ${formatDate(plan.openedAt.slice(0, 10), lang, true)}`}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  class="icon-button"
                  aria-label={`${t('removeFromDevice')}: ${plan.name}`}
                  onClick={() => setRemoving(plan)}
                >
                  <UiIcon name="trash" size={20} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section class="open">
        {cloud && (
          <button type="button" class="button" disabled={busy} onClick={props.onOpenDrive}>
            <UiIcon name="drive" />
            {t('openDrive')}
          </button>
        )}
        <button
          type="button"
          class={cloud ? 'button quiet' : 'button'}
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <UiIcon name="file" />
          {t('openFile')}
        </button>
        {/* No `accept`: iOS greys out every file type it does not know, .ogp included. */}
        <input
          ref={input}
          type="file"
          hidden
          aria-label={t('openFile')}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) props.onOpenFile(file);
          }}
        />
        {!cloud && <p class="muted">{t('driveMissing')}</p>}
      </section>

      <footer>
        <button type="button" class="text-button" disabled={busy} onClick={props.onExample}>
          {t('example')}
        </button>
        {props.signedIn && (
          <button type="button" class="text-button" onClick={props.onSignOut}>
            {t('signOut')}
          </button>
        )}
        <button type="button" class="text-button" lang={lang === 'de' ? 'en' : 'de'} onClick={props.onLang}>
          {t('language')}
        </button>
        <a class="text-button" href={lang === 'de' ? './privacy.html' : './privacy.html#en'} target="_blank" rel="noopener">
          {t('privacy')}
        </a>
        <a class="text-button" href="./third-party-licenses.txt" target="_blank" rel="noopener">
          {t('licenses')}
        </a>
      </footer>

      {removing && (
        <Sheet title={t('removeFromDevice')} closeLabel={t('close')} onClose={() => setRemoving(null)}>
          <div class="attention">
            <p>
              <strong>{removing.name}</strong>
            </p>
            <p>{t(removing.source === 'drive' ? 'removeAsk' : 'removeAskLocal')}</p>
            {waitingCount(removing) > 0 && <p class="error">{t('removeAskPending')}</p>}
            <div class="actions">
              <button type="button" class="button quiet" onClick={() => setRemoving(null)}>
                {t('cancel')}
              </button>
              <button
                type="button"
                class="button danger"
                onClick={() => {
                  props.onRemove(removing.key);
                  setRemoving(null);
                }}
              >
                {t('removeFromDevice')}
              </button>
            </div>
          </div>
        </Sheet>
      )}
    </main>
  );
}
