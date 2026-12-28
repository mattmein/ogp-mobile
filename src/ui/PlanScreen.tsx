import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type View3D from '../view3d/PlanView3D';
import { ACTIVITY_KINDS, kindsByPlant, tasksBetween, tasksForYear, tasksInMonth } from '../core/calendar';
import { monthEnd, monthStart, todayIso } from '../core/dates';
import { desktopSpeciesFor, entriesOf, harvestNoteText } from '../core/harvest';
import { bedLabel, plantLabel, speciesLabel } from '../core/names';
import { plantPresent } from '../core/plan';
import type { HarvestEntry, IsoDate, Lang } from '../core/types';
import { activityNames, formatMonth, type T } from '../i18n';
import type { PlanSession, Snapshot } from '../store/session';
import { recall, remember } from '../store/settings';
import { AttentionSheet } from './AttentionSheet';
import { BedPicker } from './BedPicker';
import { CalendarView } from './CalendarView';
import { HarvestSheet, type HarvestDraft } from './HarvestSheet';
import { HarvestView, totalsText } from './HarvestView';
import { UiIcon } from './icons';
import { InfoCard } from './InfoCard';
import { PlantPage } from './PlantPage';
import { PlanView } from './PlanView';
import { harvestGroups } from './rows';
import { SyncSheet } from './SyncSheet';
import { needsAttention, statusText } from './status';
import { Switch } from './Switch';
import { MonthStrip } from './TimeAxis';
import { isInView, type Month, monthIndex, timelineYears } from './timeline';
import { YearView } from './YearView';

type Tab = 'plan' | 'calendar' | 'harvest';
type Dimension = '2d' | '3d';
type Span = 'month' | 'year';
type Open =
  | { sheet: 'beds' | 'sync' | 'attention' }
  | {
      sheet: 'harvest';
      title: string;
      place: string;
      targetId: string;
      entry: HarvestEntry | null;
      unit: string;
    };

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

/** The same limit as in app.css: from here on plan and lists stand side by side. */
const WIDE = '(min-width: 840px)';
/** As in app.css: a phone on its side, where the year hides the plan. */
const LOW = '(max-height: 520px)';
function useWide(): boolean {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const query = matchMedia(WIDE);
    const update = () => setWide(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide;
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

export function PlanScreen(props: {
  session: PlanSession;
  lang: Lang;
  t: T;
  onBack: () => void;
  onSignIn: () => void;
  onExport: () => void;
  onError: (error: unknown) => void;
}) {
  const { session, lang, t, onError } = props;
  const snapshot = useSnapshot(session);
  const { plan, stored } = snapshot;
  const today = useToday();
  const thisMonth = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };

  const wide = useWide();
  const [chosenTab, setTab] = useState<Tab>('plan');
  const tab = wide && chosenTab === 'plan' ? 'calendar' : chosenTab;
  const [shown, setShown] = useState<Month>(thisMonth);
  const { year, month } = shown;
  // Only the choice at a switch is kept for the next start, not where a tap in the chart leads.
  const [span, setSpan] = useState<Span>(() => (recall('calendar') === 'year' ? 'year' : 'month'));
  const showsChart = tab === 'calendar' && span === 'year';
  /** Where the months stand, for the strip and the chart: changing between them moves nothing. */
  const place = useRef<number | null>(null);
  const [chosenBed, setBed] = useState<string | null>(null);
  const [selectedId, select] = useState<string | null>(null);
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
  const [species, setSpecies] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);

  // A sync can bring a plan without the bed that is on the screen.
  const bedId = chosenBed && plan.bedById.has(chosenBed) ? chosenBed : null;
  const bed = bedId ? plan.bedById.get(bedId) : undefined;

  const gardenTasks = useMemo(() => tasksForYear(plan, year), [plan, year]);
  const years = useMemo(() => timelineYears(plan, today), [plan, today]);
  const tasks = useMemo(
    () => tasksBetween(plan, monthStart(years[0] ?? year, 1), monthEnd(years.at(-1) ?? year, 12), bedId),
    [plan, years, bedId],
  );
  const monthTasks = useMemo(() => tasksInMonth(tasks, year, month), [tasks, year, month]);

  const { highlights, absent } = useMemo(() => {
    const from = monthStart(year, month);
    const to = monthEnd(year, month);
    const shown = species ? monthTasks.filter((task) => task.speciesKey === species) : monthTasks;
    const marks = kindsByPlant(plan, shown);
    const away = new Set<string>();
    for (const plant of plan.plants) {
      if (!plantPresent(plant, from) && !plantPresent(plant, to)) away.add(plant.id);
      // Not planted yet still has to be sown; removed or in another bed has nothing to do.
      const removed = plant.removed !== null && plant.removed <= from;
      if (removed || (bedId && plant.bedId !== bedId)) marks.delete(plant.id);
    }
    return { highlights: marks, absent: away };
  }, [plan, monthTasks, species, bedId, year, month]);
  const kinds = ACTIVITY_KINDS.filter((kind) =>
    [...highlights.values()].some((own) => own.includes(kind)),
  );
  const speciesPlant = species ? plan.plants.find((p) => p.speciesKey === species) : undefined;

  const showMonth = (next: Month) => {
    // The view that opens next starts at this month, one that is open moves there.
    if (place.current !== null && !isInView(monthIndex(next), place.current)) place.current = null;
    setShown({ ...next }); // a new object even for the same month: it may have been swiped away
    setSpecies(null);
  };
  const showSpecies = (key: string) => {
    setSpecies(key);
    setSelected(null);
    setTab('plan');
  };
  const showBed = (id: string | null) => {
    setBed(id);
    setSelected(null);
    setSpecies(null);
    setOpen(null);
  };

  const nameOf = (targetId: string): string => {
    const plant = plan.plantById.get(targetId);
    const place = plan.bedById.get(plant?.bedId ?? targetId);
    return [plant && plantLabel(plant, lang), place && bedLabel(place, lang)]
      .filter(Boolean)
      .join(', ');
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
    else if (snapshot.status === 'auth') props.onSignIn();
    else setOpen({ sheet: 'sync' });
  };
  /** Both views of the plan show the same things. */
  const picture = {
    plan,
    lang,
    focusBedId: bedId,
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
  const middleOfMonth = `${monthStart(year, month).slice(0, 8)}15`;
  const tabButton = (name: Tab) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === name}
      onClick={() => setTab(name)}
    >
      <UiIcon name={name} />
      {t(name)}
    </button>
  );

  return (
    <div class={showsChart ? 'app with-chart' : 'app'}>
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
        <button type="button" class="area" onClick={() => setOpen({ sheet: 'beds' })}>
          <span>{bed ? bedLabel(bed, lang) : t('wholeGarden')}</span>
          <UiIcon name="down" size={18} />
        </button>
        <div class="scope-side">
          <button type="button" class="now-button" onClick={() => showMonth(thisMonth)}>
            {t('today')}
          </button>
          {!wide && tab === 'calendar' && spanSwitch}
        </div>
        {/* On a phone the chart brings its own months. */}
        {(wide || !showsChart) && (
          <MonthStrip
            years={years}
            shown={shown}
            thisMonth={thisMonth}
            place={place}
            tasks={tasks}
            lang={lang}
            onPick={showMonth}
          />
        )}
      </div>

      <div class="stage">
        <main class="pane map" hidden={!wide && tab !== 'plan'}>
          <div class="legend">
            <strong>{formatMonth(year, month, lang)}</strong>
            {species && (
              <button type="button" onClick={() => setSpecies(null)}>
                {speciesPlant ? speciesLabel(speciesPlant, lang) : species}
                <UiIcon name="close" size={16} />
              </button>
            )}
            {kinds.map((kind) => (
              <span key={kind}>
                <i class={`act-${kind}`} />
                {activityNames[lang][kind]}
              </span>
            ))}
          </div>
          {dimension === '2d' ? (
            <PlanView {...picture} />
          ) : PlanView3D ? (
            <PlanView3D {...picture} day={middleOfMonth} />
          ) : (
            <p class="map-wait muted" role="status">
              {t('loading3d')}
            </p>
          )}
          <Switch
            class="dimension"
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
          {selectedId && (
            <InfoCard
              plan={plan}
              selectedId={selectedId}
              tasks={gardenTasks}
              year={year}
              harvested={totalsText(selectedRow ?? { entries: [] }, year, lang)}
              bedIsOpen={bedId !== null}
              canEnter={canEnter}
              lang={lang}
              t={t}
              onHarvest={harvestSelected}
              onOpenBed={showBed}
              onDetails={() => setDetailed(true)}
              onClose={() => setSelected(null)}
            />
          )}
        </main>
        <div class={`pane ${showsChart ? 'chart-pane' : 'scroll'}`} hidden={tab === 'plan'}>
          {wide && tab === 'calendar' && <div class="pane-head">{spanSwitch}</div>}
          {!canEnter && (
            <p class="note newer">{t(plan.readOnly ? 'newerFile' : 'viewerFile')}</p>
          )}
          {tab === 'harvest' ? (
            <HarvestView
              plan={plan}
              bedId={bedId}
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
          ) : showsChart ? (
            <YearView
              plan={plan}
              tasks={tasks}
              years={years}
              shown={shown}
              thisMonth={thisMonth}
              today={today}
              place={place}
              bedId={bedId}
              lang={lang}
              t={t}
              onPickMonth={(picked) => {
                showMonth(picked);
                setSpan('month');
              }}
              onShowTask={(task) => {
                showMonth({ year: Number(task.start.slice(0, 4)), month: Number(task.start.slice(5, 7)) });
                showSpecies(task.speciesKey);
                if (matchMedia(LOW).matches) setSpan('month');
              }}
            />
          ) : (
            <CalendarView
              plan={plan}
              tasks={tasks}
              year={year}
              month={month}
              bedId={bedId}
              lang={lang}
              t={t}
              onShowSpecies={showSpecies}
            />
          )}
        </div>
      </div>

      <nav class="tabs" role="tablist">
        {!wide && tabButton('plan')}
        {tabButton('calendar')}
        {tabButton('harvest')}
      </nav>

      {selectedPlant && isDetailed && (
        <PlantPage
          plan={plan}
          plant={selectedPlant}
          tasks={gardenTasks}
          year={year}
          today={today}
          row={selectedRow}
          canEnter={canEnter}
          lang={lang}
          t={t}
          onHarvest={harvestSelected}
          onEdit={(targetId, entry) =>
            setOpen({ sheet: 'harvest', title: selectedTitle, place: selectedPlace, targetId, entry, unit: entry.unit })
          }
          onClose={() => setDetailed(false)}
        />
      )}
      {/* After the page, so that they open on top of it. */}
      {open?.sheet === 'beds' && (
        <BedPicker plan={plan} bedId={bedId} lang={lang} t={t} onPick={showBed} onClose={() => setOpen(null)} />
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
          nameOf={nameOf}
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
            open.entry
              ? async () => {
                  const { targetId, entry } = open;
                  if (!entry) return;
                  const opId = crypto.randomUUID();
                  await session.record({ type: 'delete', opId, targetId, base: entry });
                  setOpen(null);
                }
              : null
          }
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
