import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  canRenew,
  cloudConfigured,
  currentToken,
  finishSignIn,
  forgetToken,
  isGoogleThere,
  isSignedIn,
  rememberEmail,
  signOut,
  startSignIn,
} from '../cloud/auth';
import { DriveClient, DriveError } from '../cloud/drive';
import type { Wanted } from '../cloud/photos';
import { pickFolder, pickPlan } from '../cloud/picker';
import { parsePlan } from '../core/plan';
import { initialLang, translator } from '../i18n';
import { PlanDb, type StoredPlan } from '../store/db';
import { PlanSession } from '../store/session';
import { recall, remember } from '../store/settings';
import { errorKey } from './errors';
import { DrivePicker, type DriveChoice } from './DrivePicker';
import { UiIcon } from './icons';
import { PlanScreen, type View } from './PlanScreen';
import { StartScreen } from './StartScreen';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What to go on with after the way over Google's sign-in page. */
const OPEN_DRIVE = 'open-drive';

const db = new PlanDb();
const drive = new DriveClient(currentToken);

/** Without a network the way to Google would end on the browser's error page. */
function signIn(returnTo: string, view: View | null = null): void {
  if (!navigator.onLine) throw new DriveError('offline');
  startSignIn({ returnTo, view });
}

/** What a phone needs to ask Google, and what somebody would wait for a plan at the start. */
const PATIENCE_MS = 4000;
const PATIENCE_AT_START_MS = 1000;
/** Google answers sooner. If not, the plan is there in the meantime. */
const LEAVING_MS = 3000;

/**
 * Has the access to Google renewed without a question. True: the page is about to leave, and
 * comes back within a moment. `isOver` is asked last, because the user may have begun something.
 */
async function renew(
  returnTo: string,
  patience: number,
  view: () => View | null = () => null,
  isOver = () => false,
): Promise<boolean> {
  if (!canRenew() || !(await isGoogleThere(patience))) return false;
  if (isOver() || !canRenew() || document.visibilityState !== 'visible') return false;
  startSignIn({ returnTo, view: view(), isSilent: true });
  return true;
}

/** The share sheet where it takes files (iOS, Android), a download everywhere else. */
async function handOver(name: string, text: string): Promise<boolean> {
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
      // Refused by the system: the download is left.
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export function App() {
  const [lang, setLang] = useState(initialLang);
  const t = useMemo(() => translator(lang), [lang]);
  const [ready, setReady] = useState(false);
  const [plans, setPlans] = useState<StoredPlan[]>([]);
  const [session, setSession] = useState<PlanSession | null>(null);
  const [choices, setChoices] = useState<DriveChoice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** What the open plan shows at the moment; at its start what it begins with. */
  const view = useRef<View | null>(null);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = t('appName');
  }, [lang, t]);

  const fail = useCallback(
    (error: unknown) => {
      console.error(error);
      // Google has refused the token before its time: the next try must ask for a new one.
      if (error instanceof DriveError && error.kind === 'auth') forgetToken();
      setMessage(t(errorKey(error)));
    },
    [t],
  );
  /** Runs one action at a time and says so when it fails. */
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    action()
      .catch(fail)
      .finally(() => setBusy(false));
  };

  const showStart = async () => {
    remember('last', null);
    setSession(null);
    setPlans(await db.list());
  };
  const openPlan = async (key: string, from: View | null = null) => {
    const opened = await PlanSession.open(key, { db, drive });
    if (!opened) return showStart();
    view.current = from;
    remember('last', key);
    // The back gesture leads to the list of plans, not out of the app.
    if (history.state?.plan !== key) history.pushState({ plan: key }, '');
    setSession(opened);
    void opened.sync();
  };

  const addPlan = async (plan: Pick<StoredPlan, 'key' | 'name' | 'source' | 'baseText' | 'base'>) => {
    parsePlan(plan.baseText); // refuses anything that is not a plan
    // The example keeps what was entered in it.
    if (!(await db.get(plan.key))) {
      const openedAt = new Date().toISOString();
      await db.put({
        ...plan,
        ops: [],
        uploads: [],
        replacedSave: false,
        written: [],
        openedAt,
        unsaved: false,
      });
      void navigator.storage?.persist?.();
    }
    await openPlan(plan.key);
  };
  const addDrivePlan = async (id: string) => {
    const key = `drive:${id}`;
    if (!(await db.get(key))) {
      // In this order the text is never older than its metadata. If it is newer, because
      // somebody saved in between, the sync that follows sees the difference.
      const base = await drive.getMeta(id);
      const baseText = await drive.download(id);
      return addPlan({ key, name: base.name, source: 'drive', baseText, base });
    }
    return openPlan(key);
  };
  const pickOther = async () => {
    const token = currentToken();
    if (!token) return signIn(OPEN_DRIVE);
    setChoices(null);
    const picked = await pickPlan(token, lang);
    if (picked) await addDrivePlan(picked.id);
  };
  const openDrive = async () => {
    if (!currentToken()) return signIn(OPEN_DRIVE);
    const known = await drive.listPlans();
    if (known.length) setChoices(known);
    else await pickOther();
  };

  /** Shows Google's dialog for the folder of the photos; `isNew`: there is none to choose. */
  const chooseFolder = async (own: PlanSession, wanted: Wanted, isNew: boolean) => {
    const token = currentToken();
    if (!token) return signIn(own.get().stored.key, view.current);
    const folder = isNew ? null : await pickFolder(token, lang, wanted);
    if (!folder && !isNew) return;
    const result = await own.useFolder(wanted, folder);
    if (result !== 'ok') setMessage(t(result === 'wrong' ? 'photoFolderWrong' : 'photoFolderClosed'));
  };

  useEffect(() => {
    const start = async () => {
      const answer = finishSignIn(location, history);
      const { returnTo, view: shown } = answer.status === 'none' ? { returnTo: null, view: null } : answer;
      if (answer.status === 'error' && !answer.isSilent) setMessage(t(errorKey(answer.error)));
      if (answer.status === 'ok' && !answer.isSilent) {
        // Without it everything works, only Google asks for the account again.
        drive.accountEmail().then(rememberEmail, (error) => console.warn(error));
      }
      const key = returnTo && returnTo !== OPEN_DRIVE ? returnTo : recall('last');
      if (key && returnTo !== OPEN_DRIVE) {
        const isStale = answer.status === 'none' && key.startsWith('drive:');
        if (isStale && (await renew(key, PATIENCE_AT_START_MS))) await pause(LEAVING_MS);
        // A plan that does not open must not stand in the way of the others.
        await openPlan(key, shown as View | null).catch((error) => {
          fail(error);
          return showStart();
        });
      } else await showStart();
      if (answer.status === 'ok' && returnTo === OPEN_DRIVE) run(openDrive);
    };
    start()
      .catch(fail)
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const onBack = () => void showStart().catch(fail);
    addEventListener('popstate', onBack);
    return () => removeEventListener('popstate', onBack);
  }, [fail]);

  // The phone was in a pocket or without a network: catch up.
  useEffect(() => {
    if (!session) return;
    const wake = () => {
      if (document.visibilityState === 'visible') void session.sync();
    };
    document.addEventListener('visibilitychange', wake);
    addEventListener('online', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      removeEventListener('online', wake);
    };
  }, [session]);

  return (
    <>
      {session ? (
        <PlanScreen
          key={session.get().stored.key}
          session={session}
          lang={lang}
          t={t}
          onBack={() => (history.state?.plan ? history.back() : void showStart().catch(fail))}
          view={view}
          onSignIn={() => run(async () => signIn(session.get().stored.key, view.current))}
          onRenew={(isOver) =>
            renew(session.get().stored.key, PATIENCE_MS, () => view.current, isOver).catch(console.error)
          }
          onExport={() =>
            run(async () => {
              if (await handOver(session.get().stored.name, session.exportText())) {
                await session.markExported();
              }
            })
          }
          onFolder={(wanted, isNew) => run(() => chooseFolder(session, wanted, isNew))}
          onError={fail}
        />
      ) : (
        ready && (
          <StartScreen
            plans={plans}
            cloud={cloudConfigured()}
            signedIn={isSignedIn()}
            busy={busy}
            lang={lang}
            t={t}
            onOpen={(key) => run(() => openPlan(key))}
            onOpenDrive={() => run(openDrive)}
            onOpenFile={(file) =>
              run(async () =>
                addPlan({
                  key: `local:${crypto.randomUUID()}`,
                  name: file.name,
                  source: 'local',
                  baseText: await file.text(),
                  base: null,
                }),
              )
            }
            onExample={() =>
              run(async () => {
                const response = await fetch(lang === 'de' ? './example.de.ogp' : './example.ogp');
                await addPlan({
                  key: `local:example-${lang}`,
                  name: `${t('exampleName')}.ogp`,
                  source: 'local',
                  baseText: await response.text(),
                  base: null,
                });
              })
            }
            onRemove={(key) =>
              run(async () => {
                await db.delete(key);
                setPlans(await db.list());
              })
            }
            onLang={() => {
              const next = lang === 'de' ? 'en' : 'de';
              remember('lang', next);
              setLang(next);
            }}
            onSignOut={() =>
              run(async () => {
                signOut();
                setPlans(await db.list());
              })
            }
          />
        )
      )}
      {choices && (
        <DrivePicker
          choices={choices}
          t={t}
          onPick={(id) => {
            setChoices(null);
            run(() => addDrivePlan(id));
          }}
          onOther={() => run(pickOther)}
          onClose={() => setChoices(null)}
        />
      )}
      {message && (
        <div class="toast" role="alert">
          {message}
          <button type="button" class="icon-button" aria-label={t('close')} onClick={() => setMessage(null)}>
            <UiIcon name="close" size={20} />
          </button>
        </div>
      )}
    </>
  );
}
