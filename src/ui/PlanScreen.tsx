import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Wanted } from '../cloud/photos';
import type View3D from '../view3d/PlanView3D';
import { type Area, isIn, membersOf, ORCHARD } from '../core/areas';
import { ACTIVITY_KINDS, datesBetween, kindsByPlant, tasksInMonth } from '../core/calendar';
import { monthEnd, monthStart, todayIso } from '../core/dates';
import type { Point } from '../core/geometry';
import { desktopSpeciesFor, entriesOf, harvestNoteText } from '../core/harvest';
import { bedLabel, plantLabel, targetLabel } from '../core/names';
import type { PlacedNote } from '../core/notes';
import { placeOf, plantPresent, strictIsoDate } from '../core/plan';
import { ownTasksOf, tickId } from '../core/tasks';
import { troublesOf } from '../core/troubles';
import type { HarvestEntry, IsoDate, Lang, NoteEntry, OwnTask, PlanModel, Task, TroubleEntry } from '../core/types';
import { activityNames, formatDate, formatMonth, type T } from '../i18n';
import type { StoredPhoto } from '../store/db';
import type { PlanSession, Snapshot } from '../store/session';
import { recall, remember } from '../store/settings';
import type { SunMap } from '../sun/map';
import { AreaPicker, areaLabel } from './AreaPicker';
import { AttentionSheet } from './AttentionSheet';
import { CalendarView } from './CalendarView';
import { troubleText } from './details';
import { HarvestSheet, type HarvestDraft } from './HarvestSheet';
import { HarvestView, totalsText } from './HarvestView';
import { UiIcon } from './icons';
import { InfoCard } from './InfoCard';
import { noteRows, placeOn, troubleRows } from './journal';
import { JournalView } from './JournalView';
import { LookSheet } from './LookSheet';
import { type NoteDraft, NoteSheet } from './NoteSheet';
import { PhotoFolderSheet } from './PhotoFolderSheet';
import { PlantPage } from './PlantPage';
import { MOST_SUN, PlanView, sunColor } from './PlanView';
import { calendarRow, harvestGroups } from './rows';
import { SyncSheet } from './SyncSheet';
import { needsAttention, statusText, waitingCount } from './status';
import { TaskSheet, type TaskDraft, canHaveTask } from './TaskSheet';
import { ownTaskAbout, readTicks, type Ticks } from './tasks';
import { Switch } from './Switch';
import { MonthStrip } from './TimeAxis';
import { isInView, type Month, monthIndex, timelineYears } from './timeline';
import { type TroubleDraft, TroubleSheet } from './TroubleSheet';
import { YearView } from './YearView';

type Tab = 'plan' | 'calendar' | 'harvest' | 'journal';
type Dimension = '2d' | '3d';
type Span = 'month' | 'year';
/** What somebody looks at. It outlasts the way to Google and back. */
export interface View {
  tab: Tab;
  shown: Month;
  area: Area;
  selectedId: string | null;
  sought: Task | null;
  /** How far the list is scrolled down, in pixels. */
  scrolled: number;
}
/** Who ticks off one thing after the other is not interrupted. */
const PAUSE_MS = 1500;

type Open =
  | { sheet: 'areas' | 'sync' | 'attention' }
  | { sheet: 'folder'; wanted: Wanted }
  | { sheet: 'trouble'; targetId: string; entry: TroubleEntry | null }
  | { sheet: 'note'; place: string; at: Point; entry: PlacedNote | null }
  | { sheet: 'task'; entry: OwnTask | null; date: IsoDate; bedId: string | null }
  /** For somebody who may not change the plan. */
  | { sheet: 'look'; title: string; about: string; photo: string | null }
  | {
      sheet: 'harvest';
      title: string;
      place: string;
      targetId: string;
      entry: HarvestEntry | null;
      unit: string;
    };

type Removal =
  | { targetId: string; base: HarvestEntry }
  | { kind: 'trouble'; targetId: string; base: TroubleEntry }
  | { kind: 'note'; targetId: string; base: NoteEntry }
  | { kind: 'task'; targetId: string; base: OwnTask };

/** Which colour stands for how many hours; only those that occur. */
function SunLegend({ map, hasPlace, lang, t }: { map: SunMap | null; hasPlace: boolean; lang: Lang; t: T }) {
  if (!map) return <span role="status">{t(hasPlace ? 'sunWait' : 'sunNoPlace')}</span>;
  const steps = map.bands.filter((from) => from <= MOST_SUN).map((from) => (from < MOST_SUN ? `${from}–${from + 2}` : `${from}+`));
  return (
    <>
      <strong>{formatDate(map.day, lang)}</strong>
      <span class="sun-key" role="img" aria-label={`${t('sunHours')}: ${steps.join(', ')}`}>
        {steps.map((text, i) => (
          <i key={text} style={`background: ${sunColor(map.bands[i] ?? 0)}`}>
            {text}
          </i>
        ))}
        h
      </span>
    </>
  );
}

/** The day changes while the app sleeps in the background. */
function useToday(): IsoDate {
  const [today, setToday] = useState(todayIso);
  useEffect(() => {
    const check = () => setToday(todayIso());
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  return today;
}

function useSnapshot(session: PlanSession): Snapshot {
  const [, redraw] = useState(0);
  useEffect(() => session.subscribe(() => redraw((n) => n + 1)), [session]);
  return session.get();
}

/** The 3D view with three.js is as big as the rest of the app: it waits until it is asked for. */
function useView3D(isWanted: boolean, onError: (error: unknown) => void) {
  const [view, setView] = useState<{ View: typeof View3D } | null>(null);
  useEffect(() => {
    if (!isWanted || view) return;
    import('../view3d/PlanView3D').then((module) => setView({ View: module.default }), onError);
  }, [isWanted]);
  return isWanted ? view?.View : undefined;
}

/**
 * The hours of sun on a day, or null until the first ones are known. While the next ones are worked out
 * the last ones stay: they carry their own day.
 */
function useSunMap(plan: PlanModel, day: IsoDate, isWanted: boolean, onError: (error: unknown) => void): SunMap | null {
  const [map, setMap] = useState<SunMap | null>(null);
  useEffect(() => {
    const place = placeOf(plan);
    if (!isWanted || !place) return setMap(null);
    let isStale = false;
    import('../sun/map')
      .then(({ sunMapOf }) => sunMapOf(plan, place, day, () => isStale))
      .then((found) => isStale || setMap(found), onError);
    return () => {
      isStale = true;
    };
  }, [plan, day, isWanted]);
  return map;
}

const NOTHING_DUE = new Map();

export function PlanScreen(props: {
  session: PlanSession;
  lang: Lang;
  t: T;
  /** Read at the start, then kept up to date. */
  view: RefObject<View | null>;
  onBack: () => void;
  onSignIn: () => void;
  /** The access to Google has ended while nothing is being entered. `isOver`: something is by now. */
  onRenew: (isOver: () => boolean) => void;
  onExport: () => void;
  /** `isNew`: there is no such folder yet. */
  onFolder: (wanted: Wanted, isNew: boolean) => void;
  onError: (error: unknown) => void;
}) {
  const { session, lang, t, onError } = props;
  const snapshot = useSnapshot(session);
  const { plan, stored } = snapshot;
  const today = useToday();
  const thisMonth = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };

  const { view } = props;
  const [tab, setTab] = useState<Tab>(() => view.current?.tab ?? 'plan');
  const [shown, setShown] = useState<Month>(() => view.current?.shown ?? thisMonth);
  const { year, month } = shown;
  // Only the choice at a switch is kept for the next start, not where a tap in the chart leads.
  const [span, setSpan] = useState<Span>(() => (recall('calendar') === 'year' ? 'year' : 'month'));
  const showsChart = tab === 'calendar' && span === 'year';
  /** Where the months stand, for the strip and the chart: changing between them moves nothing. */
  const place = useRef<number | null>(null);
  const [chosen, setArea] = useState<Area>(() => view.current?.area ?? null);
  const [selectedId, select] = useState<string | null>(() => view.current?.selectedId ?? null);
  const [isDetailed, setDetailed] = useState(false);
  const setSelected = (id: string | null) => {
    select(id);
    setDetailed(false);
  };
  const [dimension, setDimension] = useState<Dimension>(() => (recall('plan') === '3d' ? '3d' : '2d'));
  const PlanView3D = useView3D(dimension === '3d', (error) => {
    setDimension('2d');
    onError(error);
  });
  const [isSunny, setSunny] = useState(() => recall('sun') === 'on');
  const showsSun = isSunny && dimension === '2d';
  const middleOfMonth = `${monthStart(year, month).slice(0, 8)}15`;
  const sun = useSunMap(plan, middleOfMonth, showsSun && tab === 'plan', (error) => {
    setSunny(false);
    onError(error);
  });
  /** The plan shows where the plants of this date are. */
  const [sought, setSought] = useState<Task | null>(() => view.current?.sought ?? null);
  const [open, setOpen] = useState<Open | null>(null);
  /** What the next tap in the plan is for. */
  const [placing, setPlacing] = useState<'trouble' | 'note' | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const scrolled = view.current?.scrolled ?? 0;
  view.current = { tab, shown, area: chosen, selectedId, sought, scrolled };
  useLayoutEffect(() => pane.current?.scrollTo(0, scrolled), []);

  const isIdle = !open && !placing && !isDetailed;
  useEffect(() => {
    if (snapshot.status !== 'auth' || !isIdle) return;
    let isOver = false;
    const timer = setTimeout(() => props.onRenew(() => isOver), waitingCount(stored) ? PAUSE_MS : 0);
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  }, [snapshot, isIdle]); // the snapshot, not its status: every sync that fails is a new chance

  // A sync can bring a plan without the bed that is on the screen.
  const isThere = plan.bedById.has(chosen ?? '') || (chosen === ORCHARD && membersOf(plan, ORCHARD).length > 0);
  const area = isThere ? chosen : null;

  const gardenTasks = useMemo(() => datesBetween(plan, monthStart(year, 1), monthEnd(year, 12)), [plan, year]);
  const years = useMemo(() => timelineYears(plan, today), [plan, today]);
  const tasks = useMemo(
    () => datesBetween(plan, monthStart(years[0] ?? year, 1), monthEnd(years.at(-1) ?? year, 12), area),
    [plan, years, area],
  );
  const monthTasks = useMemo(() => tasksInMonth(tasks, year, month), [tasks, year, month]);

  const known = useMemo(() => readTicks(plan, today), [plan, today]);

  const { highlights, absent } = useMemo(() => {
    const from = monthStart(year, month);
    const to = monthEnd(year, month);
    // What is done is not waiting any more, unless somebody asks where the plants are.
    const shown = monthTasks.filter((task) => {
      if (!sought) return known.statusOf(task.id) === 'open';
      return sought.period ? task.id === sought.id : task.speciesKey === sought.speciesKey;
    });
    const marks = kindsByPlant(plan, shown);
    const away = new Set<string>();
    for (const plant of plan.plants) {
      if (!plantPresent(plant, from) && !plantPresent(plant, to)) away.add(plant.id);
      // Not planted yet still has to be sown; removed or in another bed has nothing to do.
      const removed = plant.removed !== null && plant.removed <= from;
      if (removed || !isIn(area, plant)) marks.delete(plant.id);
    }
    return { highlights: marks, absent: away };
  }, [plan, monthTasks, sought, area, year, month, known]);
  const kinds = ACTIVITY_KINDS.filter((kind) =>
    [...highlights.values()].some((own) => own.includes(kind)),
  );

  const showMonth = (next: Month) => {
    // The view that opens next starts at this month, one that is open moves there.
    if (place.current !== null && !isInView(monthIndex(next), place.current)) place.current = null;
    setShown({ ...next }); // a new object even for the same month: it may have been swiped away
    setSought(null);
  };
  const showPlants = (task: Task) => {
    setSought(task);
    setSelected(null);
    setTab('plan');
  };
  const showArea = (next: Area) => {
    setArea(next);
    setSelected(null);
    setSought(null);
    setOpen(null);
  };

  const enterHarvest = (targetId: string, title: string, place: string, targetIds: string[]) => {
    const last = entriesOf(plan.harvestLogs, targetIds)[0];
    setOpen({
      sheet: 'harvest',
      title,
      place,
      targetId,
      entry: null,
      unit: last?.entry.unit ?? recall('unit') ?? 'kg',
    });
  };

  const selectedPlant = plan.plantById.get(selectedId ?? '');
  const selectedBed = plan.bedById.get(selectedPlant?.bedId ?? selectedId ?? '');
  /** Its line in the harvest list, where the carrots of one bed are counted together. */
  const selectedRow = useMemo(
    () =>
      harvestGroups(plan, lang, null, today)
        .flatMap((group) => group.rows)
        .find((row) => selectedId && row.targetIds.includes(selectedId)),
    [plan, lang, today, selectedId],
  );
  const selectedTitle = selectedPlant ? plantLabel(selectedPlant, lang) : selectedBed ? bedLabel(selectedBed, lang) : '';
  const selectedPlace = selectedPlant ? (selectedBed ? bedLabel(selectedBed, lang) : '') : t('wholeBed');
  const harvestSelected = () =>
    selectedId && enterHarvest(selectedId, selectedTitle, selectedPlace, selectedRow?.targetIds ?? [selectedId]);

  const nameAndPlace = (targetId: string) => {
    const plant = plan.plantById.get(targetId);
    const own = plan.bedById.get(plant?.bedId ?? targetId);
    const bedName = own ? bedLabel(own, lang) : '';
    return plant
      ? { target: plantLabel(plant, lang), place: bedName }
      : { target: bedName || t('removedPlant'), place: own ? t('wholeBed') : '' };
  };

  const hasPlace = stored.source === 'drive';
  const loadPhoto = (path: string) => session.photo(path);
  const canEnter = !plan.readOnly && stored.base?.canEdit !== false;
  const save = async (targetId: string, base: HarvestEntry | null, draft: HarvestDraft) => {
    const { speciesKey, speciesName } = desktopSpeciesFor(plan, targetId, lang);
    const noteText = harvestNoteText(draft, speciesName, lang);
    const opId = crypto.randomUUID();
    const entry: HarvestEntry = {
      id: base?.id ?? crypto.randomUUID(),
      journalNoteId: base ? base.journalNoteId : crypto.randomUUID(),
      ...draft,
    };
    remember('unit', draft.unit);
    await session.record(
      base
        ? { type: 'edit', opId, targetId, entry, noteText, base }
        : { type: 'add', opId, targetId, speciesKey, speciesName, entry, noteText },
    );
    setOpen(null);
  };
  const saveTrouble = async (targetId: string, base: TroubleEntry | null, draft: TroubleDraft, photo?: StoredPhoto) => {
    const entry = { id: base?.id ?? crypto.randomUUID(), ...draft };
    const op = { kind: 'trouble', opId: crypto.randomUUID(), targetId } as const;
    await session.record(base ? { ...op, type: 'edit', entry, base } : { ...op, type: 'add', entry }, photo);
    setOpen(null);
  };
  const saveNote = async (base: NoteEntry | null, at: Point, draft: NoteDraft, photo?: StoredPhoto) => {
    const entry: NoteEntry = {
      id: base?.id ?? crypto.randomUUID(),
      ...draft,
      x: at.x,
      y: at.y,
      pinId: base ? base.pinId : crypto.randomUUID(),
    };
    const op = { kind: 'note', opId: crypto.randomUUID(), targetId: entry.id } as const;
    await session.record(base ? { ...op, type: 'edit', entry, base } : { ...op, type: 'add', entry }, photo);
    setOpen(null);
  };
  const saveTask = async (base: OwnTask | null, draft: TaskDraft) => {
    const entry: OwnTask = { id: base?.id ?? crypto.randomUUID(), ...draft };
    const op = { kind: 'task', opId: crypto.randomUUID(), targetId: entry.id } as const;
    await session.record(base ? { ...op, type: 'edit', entry, base } : { ...op, type: 'add', entry });
    setOpen(null);
  };
  const setTick = async (targetId: string, isDone: boolean) => {
    const base = known.get(targetId);
    const op = { kind: 'tick', opId: crypto.randomUUID(), targetId } as const;
    const entry = { id: tickId(targetId), status: 'done', doneDate: today, snoozeUntil: null } as const;
    if (isDone) await session.record({ ...op, type: 'add', entry });
    else if (base) await session.record({ ...op, type: 'delete', base });
  };
  const remover = (what: Removal) => async () => {
    await session.record({ ...what, type: 'delete', opId: crypto.randomUUID() });
    setOpen(null);
  };

  const ticks = useMemo<Ticks>(
    () => ({ ...known, set: canEnter ? (id, isDone) => settle(setTick(id, isDone)) : null }),
    [known, canEnter],
  );
  const ownDays = useMemo(
    () => ownTasksOf(plan, area).flatMap((task) => strictIsoDate(task.date) ?? []),
    [plan, area],
  );
  const openTask = (entry: OwnTask) => {
    if (canEnter) return setOpen({ sheet: 'task', entry, date: '', bedId: null });
    const date = strictIsoDate(entry.date);
    const about = [date && formatDate(date, lang, true), ownTaskAbout(plan, entry, lang, null)];
    setOpen({ sheet: 'look', title: entry.title, about: about.filter(Boolean).join(' · '), photo: null });
  };
  const addTask = (date: IsoDate, where: Area) =>
    setOpen({ sheet: 'task', entry: null, date, bedId: where && canHaveTask(plan, where) ? where : null });

  const notes = useMemo(() => noteRows(plan, lang, area), [plan, lang, area]);
  const pins = useMemo(
    () => notes.flatMap(({ note }) => (note.pinId && !note.isHidden ? [{ id: note.id, x: note.x, y: note.y }] : [])),
    [notes],
  );
  const usedNames = useMemo(
    () => [
      ...new Set(troublesOf(plan.pestLogs, Object.keys(plan.pestLogs)).map(({ entry }) => entry.name.trim())),
    ].filter(Boolean),
    [plan],
  );
  const openTrouble = (targetId: string, entry: TroubleEntry | null) => {
    if (!entry || (canEnter && entry.id)) return setOpen({ sheet: 'trouble', targetId, entry });
    setOpen({ sheet: 'look', ...troubleText(entry, lang, t), photo: entry.photo });
  };
  const openNote = (id: string) => {
    const row = notes.find(({ note }) => note.id === id);
    if (!row) return;
    const { note, place } = row;
    if (canEnter) setOpen({ sheet: 'note', place, at: note, entry: note });
    else {
      const title = note.date ? formatDate(note.date, lang, true) : t('notes');
      setOpen({ sheet: 'look', title, about: note.text, photo: note.photo });
    }
  };
  const addNoteAt = (at: Point, id: string | null) =>
    setOpen({ sheet: 'note', place: id ? targetLabel(plan, id, lang) : '', at, entry: null });
  const noteOnSelected = () => {
    const at = selectedId && placeOn(plan, selectedId);
    if (at) addNoteAt(at, selectedId);
  };
  const startPlacing = (what: 'trouble' | 'note') => {
    setSelected(null);
    setPlacing(what);
    setTab('plan');
  };
  const takePlace = (at: Point, id: string | null) => {
    if (placing === 'note') addNoteAt(at, id);
    else if (id) {
      // Its card then shows what has been entered.
      setSelected(id);
      openTrouble(id, null);
    } else return;
    setPlacing(null);
  };

  /** The message about a failure would be hidden behind an open sheet. */
  const settle = (action: Promise<void>) =>
    void action.catch((error) => {
      setOpen(null);
      onError(error);
    });

  const attention = needsAttention(snapshot);
  useEffect(() => {
    if (!attention && open?.sheet === 'attention') setOpen(null);
  }, [attention, open]);

  const status = statusText(snapshot, t);
  const pressStatus = () => {
    if (attention) setOpen({ sheet: 'attention' });
    else if (snapshot.wanted && snapshot.status === 'ok') setOpen({ sheet: 'folder', wanted: snapshot.wanted });
    else if (snapshot.status === 'auth') props.onSignIn();
    else setOpen({ sheet: 'sync' });
  };
  /** Both views of the plan show the same things. */
  const picture = {
    plan,
    lang,
    area,
    highlights,
    absent,
    selectedId,
    onSelect: setSelected,
  };
  const spanSwitch = (
    <Switch
      label={t('calendarView')}
      value={span}
      onChange={(next) => {
        setSpan(next);
        remember('calendar', next);
      }}
      options={[
        { key: 'month', text: t('byMonth') },
        { key: 'year', text: t('byYear') },
      ]}
    />
  );
  const tabButton = (name: Tab) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === name}
      onClick={() => {
        setTab(name);
        setPlacing(null);
      }}
    >
      <UiIcon name={name} />
      {t(name)}
    </button>
  );

  return (
    <div class="app">
      <header class="bar">
        <button type="button" class="icon-button" aria-label={t('back')} onClick={props.onBack}>
          <UiIcon name="back" />
        </button>
        <h1>
          <span>{stored.name.replace(/\.ogp$/i, '')}</span>
        </h1>
        <button
          type="button"
          class={`status ${status.urgent ? 'act' : ''} ${snapshot.status === 'syncing' ? 'running' : ''}`}
          onClick={pressStatus}
        >
          <span role="status">{status.text}</span>
          <UiIcon name={status.icon} size={20} />
        </button>
      </header>

      <div class="scope">
        <button type="button" class="area" onClick={() => setOpen({ sheet: 'areas' })}>
          <span>{areaLabel(plan, area, lang)}</span>
          <UiIcon name="down" size={18} />
        </button>
        <div class="scope-side">
          <button type="button" class="now-button" onClick={() => showMonth(thisMonth)}>
            {t('today')}
          </button>
          {tab === 'calendar' && spanSwitch}
        </div>
        {/* The chart brings its own months. */}
        {!showsChart && (
          <MonthStrip
            years={years}
            shown={shown}
            thisMonth={thisMonth}
            place={place}
            tasks={tasks}
            ownDays={ownDays}
            lang={lang}
            onPick={showMonth}
          />
        )}
      </div>

      <div class="stage">
        <main class="pane map" hidden={tab !== 'plan'}>
          <div class={placing ? 'legend placing' : 'legend'} role={placing ? 'status' : undefined}>
            {placing ? (
              <>
                <span>{t(placing === 'note' ? 'tapPlace' : 'tapThing')}</span>
                <button type="button" onClick={() => setPlacing(null)}>
                  {t('cancel')}
                  <UiIcon name="close" size={16} />
                </button>
              </>
            ) : showsSun ? (
              <SunLegend map={sun} hasPlace={placeOf(plan) !== null} lang={lang} t={t} />
            ) : (
              <>
                <strong>{formatMonth(year, month, lang)}</strong>
                {sought && (
                  <button type="button" onClick={() => setSought(null)}>
                    {calendarRow(plan, sought, lang, area).label}
                    <UiIcon name="close" size={16} />
                  </button>
                )}
                {kinds.map((kind) => (
                  <span key={kind}>
                    <i class={`act-${kind}`} />
                    {activityNames[lang][kind]}
                  </span>
                ))}
              </>
            )}
          </div>
          {dimension === '2d' || placing ? (
            <PlanView
              {...picture}
              // The colours of the work and those of the sun could not be told apart.
              highlights={sun ? NOTHING_DUE : highlights}
              sun={sun}
              pins={pins} onPin={openNote} onPlace={placing && takePlace} />
          ) : PlanView3D ? (
            <PlanView3D {...picture} day={middleOfMonth} onError={onError} />
          ) : (
            <p class="map-wait muted" role="status">
              {t('loading3d')}
            </p>
          )}
          {!placing && (
            <div class="dimension">
              {dimension === '2d' && (
                <button
                  type="button"
                  class="layer"
                  aria-label={t('sunHours')}
                  aria-pressed={isSunny}
                  onClick={() => {
                    setSunny(!isSunny);
                    remember('sun', isSunny ? null : 'on');
                  }}
                >
                  <UiIcon name="sun" />
                </button>
              )}
              <Switch
                label={t('view')}
                value={dimension}
                onChange={(next) => {
                  setDimension(next);
                  remember('plan', next);
                }}
                options={[
                  { key: '2d', text: '2D', label: t('view2d') },
                  { key: '3d', text: '3D', label: t('view3d') },
                ]}
              />
            </div>
          )}
          {selectedId && (
            <InfoCard
              plan={plan}
              selectedId={selectedId}
              tasks={gardenTasks}
              year={year}
              harvested={totalsText(selectedRow ?? { entries: [] }, year, lang)}
              area={area}
              troubles={troubleRows(plan, lang, selectedId).filter(({ entry }) => !entry.resolved)}
              ownTasks={
                selectedPlant ? [] : ownTasksOf(plan, selectedId).filter(({ id }) => known.statusOf(id) === 'open')
              }
              ticks={ticks}
              canEnter={canEnter}
              lang={lang}
              t={t}
              onHarvest={harvestSelected}
              onAddTrouble={() => openTrouble(selectedId, null)}
              onAddNote={noteOnSelected}
              onAddTask={canHaveTask(plan, selectedId) ? () => addTask(today, selectedId) : null}
              onOwnTask={openTask}
              onTrouble={({ targetId, entry }) => openTrouble(targetId, entry)}
              onOpenArea={showArea}
              onDetails={() => setDetailed(true)}
              onClose={() => setSelected(null)}
            />
          )}
        </main>
        <div
          ref={pane}
          class={`pane ${showsChart ? 'chart-pane' : 'scroll'}`}
          hidden={tab === 'plan'}
          onScroll={({ currentTarget }) => view.current && (view.current.scrolled = currentTarget.scrollTop)}
        >
          {!canEnter && (
            <p class="note newer">{t(plan.readOnly ? 'newerFile' : 'viewerFile')}</p>
          )}
          {tab === 'harvest' ? (
            <HarvestView
              plan={plan}
              area={area}
              year={year}
              today={today}
              canEnter={canEnter}
              lang={lang}
              t={t}
              onAdd={(row, place) =>
                enterHarvest(row.targetId, row.isBed ? t('wholeBed') : row.label, place, row.targetIds)
              }
              onEdit={(row, place, targetId, entry) =>
                setOpen({
                  sheet: 'harvest',
                  title: row.isBed ? t('wholeBed') : row.label,
                  place,
                  targetId,
                  entry,
                  unit: entry.unit,
                })
              }
            />
          ) : tab === 'journal' ? (
            <JournalView
              plan={plan}
              notes={notes}
              area={area}
              canEnter={canEnter}
              lang={lang}
              t={t}
              onAdd={startPlacing}
              onTrouble={({ targetId, entry }) => openTrouble(targetId, entry)}
              onNote={({ note }) => openNote(note.id)}
            />
          ) : showsChart ? (
            <YearView
              plan={plan}
              tasks={tasks}
              years={years}
              shown={shown}
              thisMonth={thisMonth}
              today={today}
              place={place}
              area={area}
              ticks={ticks}
              lang={lang}
              t={t}
              onPickMonth={(picked) => {
                showMonth(picked);
                setSpan('month');
              }}
              onShowTask={(task) => {
                showMonth({ year: Number(task.start.slice(0, 4)), month: Number(task.start.slice(5, 7)) });
                showPlants(task);
              }}
            />
          ) : (
            <CalendarView
              plan={plan}
              tasks={tasks}
              shown={shown}
              today={today}
              area={area}
              ticks={ticks}
              lang={lang}
              t={t}
              onShow={showPlants}
              onAdd={() => {
                const isNow = year === thisMonth.year && month === thisMonth.month;
                addTask(isNow ? today : monthStart(year, month), area);
              }}
              onOwnTask={openTask}
            />
          )}
        </div>
      </div>

      <nav class="tabs" role="tablist">
        {tabButton('plan')}
        {tabButton('calendar')}
        {tabButton('harvest')}
        {tabButton('journal')}
      </nav>

      {selectedPlant && isDetailed && (
        <PlantPage
          plan={plan}
          plant={selectedPlant}
          tasks={gardenTasks}
          year={year}
          today={today}
          row={selectedRow}
          ticks={ticks}
          canEnter={canEnter}
          lang={lang}
          t={t}
          onHarvest={harvestSelected}
          onEdit={(targetId, entry) =>
            setOpen({ sheet: 'harvest', title: selectedTitle, place: selectedPlace, targetId, entry, unit: entry.unit })
          }
          onAddTrouble={() => openTrouble(selectedPlant.id, null)}
          onTrouble={(entry) => openTrouble(selectedPlant.id, entry)}
          onClose={() => setDetailed(false)}
        />
      )}
      {/* After the page, so that they open on top of it. */}
      {open?.sheet === 'areas' && (
        <AreaPicker plan={plan} area={area} lang={lang} t={t} onPick={showArea} onClose={() => setOpen(null)} />
      )}
      {open?.sheet === 'sync' && (
        <SyncSheet
          snapshot={snapshot}
          t={t}
          onSync={() => void session.sync()}
          onSignIn={props.onSignIn}
          onExport={() => {
            setOpen(null);
            props.onExport();
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.sheet === 'attention' && (
        <AttentionSheet
          snapshot={snapshot}
          lang={lang}
          t={t}
          onResolve={(conflict, choice) => settle(session.resolve(conflict, choice))}
          onSettle={(undone, again) => settle(session.settle(undone, again))}
          onUnderstood={() => settle(session.acceptReplacedSave())}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.sheet === 'harvest' && (
        <HarvestSheet
          title={open.title}
          place={open.place}
          entry={open.entry}
          defaultUnit={open.unit}
          today={today}
          lang={lang}
          t={t}
          onSave={(draft) => save(open.targetId, open.entry, draft)}
          onDelete={
            open.entry && remover({ targetId: open.targetId, base: open.entry })
          }
          onClose={() => setOpen(null)}
        />
      )}
      {open?.sheet === 'trouble' && (
        <TroubleSheet
          {...nameAndPlace(open.targetId)}
          entry={open.entry}
          names={usedNames}
          today={today}
          hasPlace={hasPlace}
          loadPhoto={loadPhoto}
          lang={lang}
          t={t}
          onSave={(draft, photo) => saveTrouble(open.targetId, open.entry, draft, photo)}
          onDelete={
            open.entry && remover({ kind: 'trouble', targetId: open.targetId, base: open.entry })
          }
          onClose={() => setOpen(null)}
        />
      )}
      {open?.sheet === 'note' && (
        <NoteSheet
          place={open.place}
          entry={open.entry}
          today={today}
          hasPlace={hasPlace}
          loadPhoto={loadPhoto}
          t={t}
          onSave={(draft, photo) => saveNote(open.entry, open.at, draft, photo)}
          onDelete={
            open.entry && !open.entry.isFixed
              ? remover({ kind: 'note', targetId: open.entry.id, base: open.entry })
              : null
          }
          onClose={() => setOpen(null)}
        />
      )}
      {open?.sheet === 'task' && (
        <TaskSheet
          plan={plan}
          entry={open.entry}
          date={open.date}
          bedId={open.bedId}
          lang={lang}
          t={t}
          onSave={(draft) => saveTask(open.entry, draft)}
          onDelete={open.entry && remover({ kind: 'task', targetId: open.entry.id, base: open.entry })}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.sheet === 'look' && (
        <LookSheet {...open} hasPlace={hasPlace} loadPhoto={loadPhoto} t={t} onClose={() => setOpen(null)} />
      )}
      {open?.sheet === 'folder' && (
        <PhotoFolderSheet
          wanted={open.wanted}
          t={t}
          onPick={() => {
            // Google's dialog would open behind this sheet.
            setOpen(null);
            props.onFolder(open.wanted, false);
          }}
          onNew={() => {
            setOpen(null);
            props.onFolder(open.wanted, true);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
