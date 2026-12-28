/** Every text of the app. A key missing in one language is a compile error. */
import type { ActivityKind, IsoDate, Lang } from './core/types';

const de = {
  appName: 'Gartenplan',
  tagline: 'Pläne aus Open Garden Planner für unterwegs',
  plan: 'Plan',
  calendar: 'Kalender',
  harvest: 'Ernte',
  wholeGarden: 'Ganzer Garten',
  noBed: 'Außerhalb der Beete',
  chooseArea: 'Bereich wählen',
  yourPlans: 'Deine Pläne',
  openDrive: 'Aus Google Drive öffnen',
  openFile: 'Datei öffnen',
  example: 'Beispielgarten ansehen',
  driveMissing: 'Google Drive ist in dieser Version der App nicht eingerichtet.',
  signIn: 'Bei Google anmelden',
  signOut: 'Von Google abmelden',
  drivePlans: 'In Google Drive',
  pickOther: 'Andere Datei wählen',
  removeFromDevice: 'Vom Gerät entfernen',
  removeAsk: 'Diesen Plan vom Gerät entfernen? Die Datei in Google Drive bleibt erhalten.',
  removeAskLocal: 'Diesen Plan vom Gerät entfernen? Nicht gesicherte Einträge gehen verloren.',
  removeAskPending: 'Einträge, die noch nicht in Google Drive stehen, gehen dabei verloren.',
  back: 'Zu deinen Plänen',
  close: 'Schließen',
  cancel: 'Abbrechen',
  save: 'Speichern',
  delete: 'Löschen',
  edit: 'Bearbeiten',
  today: 'Heute',
  calendarView: 'Kalenderansicht',
  byMonth: 'Monat',
  byYear: 'Jahr',
  frostBoth: 'Frost bis {last}, ab {first}',
  frostUntil: 'Frost bis {last}',
  frostFrom: 'Frost ab {first}',
  nothingIn: 'Im {month} steht nichts an.',
  nextUp: 'Als Nächstes: {what}, {when}',
  noFrost:
    'In diesem Plan fehlen die Frostdaten. Lege am Computer den Gartenstandort fest, dann erscheinen hier die Termine.',
  noCalendar: 'Ohne Termine: {names}',
  showInPlan: 'Im Plan zeigen',
  plants: '{n} Pflanzen',
  onePlant: '1 Pflanze',
  addHarvest: 'Ernte eintragen',
  editHarvest: 'Ernte ändern',
  wholeBed: 'Ganzes Beet',
  inSeason: 'Erntezeit',
  morePlants: '{n} weitere Pflanzen zeigen',
  noPlantsHere: 'Hier stehen keine Pflanzen.',
  quantity: 'Menge',
  unit: 'Einheit',
  date: 'Datum',
  quality: 'Qualität',
  notes: 'Notiz',
  optional: 'Qualität und Notiz',
  quantityUnclear: 'Tausend oder Komma? Schreib zum Beispiel 1500 oder 1,5.',
  quantityInvalid: 'Bitte eine Menge größer als 0 eingeben.',
  dateInvalid: 'Bitte ein Datum wählen.',
  deleteAsk: 'Diesen Ernteeintrag löschen?',
  entries: '{n} Einträge',
  oneEntry: '1 Eintrag',
  onlyThisBed: 'Nur dieses Beet',
  removedPlant: 'Nicht mehr im Plan',
  synced: 'Gespeichert',
  syncing: 'Wird abgeglichen …',
  pending: '{n} noch nicht gespeichert',
  offline: 'Offline',
  needSignIn: 'Anmelden zum Abgleichen',
  readOnlyDrive: 'Nur Leserechte in Google Drive',
  newerStatus: 'Datei einer neueren Version',
  driveFull: 'Der Google-Speicher ist voll',
  gone: 'Datei in Google Drive nicht gefunden',
  busy: 'Google Drive ist beschäftigt, gleich noch einmal versuchen',
  failed: 'Abgleich fehlgeschlagen',
  unverified: 'Gespeichert, aber nicht gegengeprüft',
  unsaved: 'Nicht gesichert',
  localOnly: 'Nur auf diesem Gerät',
  syncNow: 'Jetzt abgleichen',
  export: 'Datei sichern',
  changedBy: 'Zuletzt geändert von {name}',
  needsAttention: 'Bitte ansehen',
  conflictTitle: 'Zwei Änderungen am selben Eintrag',
  conflictText: 'Jemand anderes hat diesen Eintrag inzwischen geändert.',
  mine: 'Deine Änderung',
  theirs: 'In der Datei',
  deleted: 'gelöscht',
  takeMine: 'Meine übernehmen',
  keepTheirs: 'Andere behalten',
  undoneTitle: 'Änderungen fehlen in der Datei',
  undoneText:
    'Diese Änderungen von diesem Gerät stehen nicht mehr im Plan. Entweder hat sie jemand zurückgenommen, oder der Plan war am Computer offen und wurde dort danach gespeichert.',
  replacedTitle: 'Fast gleichzeitig gespeichert',
  replacedText:
    'Beim Abgleich wurde eine Fassung vom Computer ersetzt, und der Plan wurde dort inzwischen neu gespeichert. Sieh am Computer nach, ob etwas fehlt. Ältere Fassungen stehen in Google Drive im Menü der Datei unter „Versionen verwalten“.',
  understood: 'Verstanden',
  restore: 'Wieder eintragen',
  redoDelete: 'Wieder löschen',
  letGo: 'So lassen',
  newerFile:
    'Dieser Plan stammt aus einer neueren Version von Open Garden Planner. Du kannst ihn ansehen, aber nichts eintragen.',
  viewerFile:
    'Du darfst diese Datei nur ansehen. Zum Eintragen muss dich der Besitzer in Google Drive als Mitbearbeiter freigeben.',
  errNotPlan: 'Das ist keine Plandatei von Open Garden Planner.',
  errStorage: 'Der Speicher des Browsers ist nicht verfügbar. Ist der private Modus an?',
  errFull: 'Der Speicher auf diesem Gerät ist voll.',
  errPicker: 'Die Dateiauswahl von Google konnte nicht geladen werden.',
  errDenied: 'Die Anmeldung wurde abgebrochen.',
  errSignIn: 'Die Anmeldung hat nicht geklappt. Bitte noch einmal versuchen.',
  errOffline: 'Keine Verbindung.',
  errGeneric: 'Das hat nicht geklappt.',
  exampleName: 'Beispielgarten',
  licenses: 'Lizenzen',
  gardenPlan: 'Gartenplan',
  gardenPlan3d: 'Gartenplan in 3D',
  view: 'Ansicht',
  view2d: 'Plan in 2D',
  view3d: 'Plan in 3D',
  loading3d: '3D-Ansicht wird geladen …',
  no3d: 'Dieses Gerät kann die 3D-Ansicht nicht darstellen.',
  zoomIn: 'Vergrößern',
  zoomOut: 'Verkleinern',
  fit: 'Einpassen',
  language: 'English',
  yearTotal: '{year}: {total}',
  details: 'Details',
  backToPlan: 'Zurück zum Plan',
  dates: 'Termine {year}',
  noDates: 'Für diese Pflanze stehen keine Termine im Plan.',
  allOfBed: 'Alle {n} Pflanzen in diesem Beet zusammen',
  allOutside: 'Alle {n} Pflanzen außerhalb der Beete zusammen',
  noHarvest: 'Noch nichts eingetragen.',
  troubles: 'Schädlinge und Krankheiten',
  pest: 'Schädling',
  disease: 'Krankheit',
  severity: 'Befall {level}',
  resolved: 'erledigt',
  thisPlant: 'Diese Pflanze',
  variety: 'Sorte',
  planted: 'Gepflanzt',
  removed: 'Entfernt',
  heightNow: 'Höhe jetzt',
  widthNow: 'Breite jetzt',
  spacing: 'Pflanzabstand',
  care: 'Standort und Pflege',
  sun: 'Licht',
  water: 'Wasserbedarf',
  nutrients: 'Nährstoffe',
  soilPh: 'pH-Wert des Bodens',
  soil: 'Boden',
  frost: 'Frost',
  zone: 'Zone {value}',
  sowing: 'Aussaat',
  seedDepth: 'Saattiefe',
  germinationTemp: 'Keimt bei',
  germination: 'Keimdauer',
  maturity: 'Bis zur Reife',
  species: 'Art',
  botanical: 'Botanisch',
  family: 'Familie',
  cycle: 'Lebensdauer',
  height: 'Höhe',
  width: 'Breite',
  growth: 'Wachstum',
  pollination: 'Bestäubung',
  edibleParts: 'Essbar',
  uses: 'Nutzen',
  days: '{n} Tage',
  from: 'ab {value}',
};

type Texts = Record<keyof typeof de, string>;

const en: Texts = {
  appName: 'Garden Plan',
  tagline: 'Open Garden Planner plans to go',
  plan: 'Plan',
  calendar: 'Calendar',
  harvest: 'Harvest',
  wholeGarden: 'Whole garden',
  noBed: 'Outside beds',
  chooseArea: 'Choose an area',
  yourPlans: 'Your plans',
  openDrive: 'Open from Google Drive',
  openFile: 'Open file',
  example: 'View example garden',
  driveMissing: 'Google Drive is not set up in this build of the app.',
  signIn: 'Sign in with Google',
  signOut: 'Sign out of Google',
  drivePlans: 'In Google Drive',
  pickOther: 'Choose another file',
  removeFromDevice: 'Remove from device',
  removeAsk: 'Remove this plan from the device? The file in Google Drive stays.',
  removeAskLocal: 'Remove this plan from the device? Entries you have not exported are lost.',
  removeAskPending: 'Entries that are not in Google Drive yet are lost.',
  back: 'Back to your plans',
  close: 'Close',
  cancel: 'Cancel',
  save: 'Save',
  delete: 'Delete',
  edit: 'Edit',
  today: 'Today',
  calendarView: 'Calendar view',
  byMonth: 'Month',
  byYear: 'Year',
  frostBoth: 'Frost until {last}, from {first}',
  frostUntil: 'Frost until {last}',
  frostFrom: 'Frost from {first}',
  nothingIn: 'Nothing to do in {month}.',
  nextUp: 'Next: {what}, {when}',
  noFrost:
    'This plan has no frost dates. Set the garden location on the computer and the dates appear here.',
  noCalendar: 'Without dates: {names}',
  showInPlan: 'Show in plan',
  plants: '{n} plants',
  onePlant: '1 plant',
  addHarvest: 'Add harvest',
  editHarvest: 'Edit harvest',
  wholeBed: 'Whole bed',
  inSeason: 'In season',
  morePlants: 'Show {n} more plants',
  noPlantsHere: 'No plants here.',
  quantity: 'Amount',
  unit: 'Unit',
  date: 'Date',
  quality: 'Quality',
  notes: 'Note',
  optional: 'Quality and note',
  quantityUnclear: 'Thousand or decimal? Write 1500 or 1.5, for example.',
  quantityInvalid: 'Enter an amount greater than 0.',
  dateInvalid: 'Choose a date.',
  deleteAsk: 'Delete this harvest entry?',
  entries: '{n} entries',
  oneEntry: '1 entry',
  onlyThisBed: 'Only this bed',
  removedPlant: 'No longer in the plan',
  synced: 'Saved',
  syncing: 'Syncing …',
  pending: '{n} not saved yet',
  offline: 'Offline',
  needSignIn: 'Sign in to sync',
  readOnlyDrive: 'Read-only in Google Drive',
  newerStatus: 'File of a newer version',
  driveFull: 'The Google storage is full',
  gone: 'File not found in Google Drive',
  busy: 'Google Drive is busy, try again in a moment',
  failed: 'Sync failed',
  unverified: 'Saved, but not double-checked',
  unsaved: 'Not exported',
  localOnly: 'Only on this device',
  syncNow: 'Sync now',
  export: 'Export file',
  changedBy: 'Last changed by {name}',
  needsAttention: 'Please check',
  conflictTitle: 'Two changes to the same entry',
  conflictText: 'Someone else has changed this entry in the meantime.',
  mine: 'Your change',
  theirs: 'In the file',
  deleted: 'deleted',
  takeMine: 'Use mine',
  keepTheirs: 'Keep theirs',
  undoneTitle: 'Changes missing from the file',
  undoneText:
    'These changes from this device are no longer in the plan. Either somebody took them back, or the plan was open on the computer and saved there afterwards.',
  replacedTitle: 'Saved at almost the same time',
  replacedText:
    'Syncing has replaced a version saved on the computer, and the plan was saved there again since. Check on the computer whether anything is missing. Older versions are in Google Drive, in the file’s menu under “Manage versions”.',
  understood: 'Understood',
  restore: 'Enter again',
  redoDelete: 'Delete again',
  letGo: 'Leave it',
  newerFile:
    'This plan comes from a newer version of Open Garden Planner. You can look at it but not add entries.',
  viewerFile:
    'You may only view this file. To add entries, ask the owner to share it with you as an editor in Google Drive.',
  errNotPlan: 'This is not an Open Garden Planner file.',
  errStorage: 'The browser storage is not available. Is private mode on?',
  errFull: 'The storage on this device is full.',
  errPicker: 'Google’s file picker could not be loaded.',
  errDenied: 'Sign-in was cancelled.',
  errSignIn: 'Sign-in did not work. Please try again.',
  errOffline: 'No connection.',
  errGeneric: 'That did not work.',
  exampleName: 'Example garden',
  licenses: 'Licences',
  gardenPlan: 'Garden plan',
  gardenPlan3d: 'Garden plan in 3D',
  view: 'View',
  view2d: 'Plan in 2D',
  view3d: 'Plan in 3D',
  loading3d: 'Loading the 3D view …',
  no3d: 'This device cannot show the 3D view.',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fit: 'Fit to screen',
  language: 'Deutsch',
  yearTotal: '{year}: {total}',
  details: 'Details',
  backToPlan: 'Back to the plan',
  dates: 'Dates {year}',
  noDates: 'The plan has no dates for this plant.',
  allOfBed: 'All {n} plants in this bed together',
  allOutside: 'All {n} plants outside the beds together',
  noHarvest: 'Nothing entered yet.',
  troubles: 'Pests and diseases',
  pest: 'Pest',
  disease: 'Disease',
  severity: 'severity {level}',
  resolved: 'resolved',
  thisPlant: 'This plant',
  variety: 'Variety',
  planted: 'Planted',
  removed: 'Removed',
  heightNow: 'Height now',
  widthNow: 'Width now',
  spacing: 'Planting distance',
  care: 'Site and care',
  sun: 'Light',
  water: 'Water needs',
  nutrients: 'Nutrients',
  soilPh: 'Soil pH',
  soil: 'Soil',
  frost: 'Frost',
  zone: 'zone {value}',
  sowing: 'Sowing',
  seedDepth: 'Seed depth',
  germinationTemp: 'Germinates at',
  germination: 'Germination',
  maturity: 'To maturity',
  species: 'Species',
  botanical: 'Botanical name',
  family: 'Family',
  cycle: 'Life cycle',
  height: 'Height',
  width: 'Width',
  growth: 'Growth',
  pollination: 'Pollination',
  edibleParts: 'Edible',
  uses: 'Uses',
  days: '{n} days',
  from: 'from {value}',
};

const texts = { de, en } satisfies Record<Lang, Texts>;

export const activityNames: Record<Lang, Record<ActivityKind, string>> = {
  de: {
    indoor_sow: 'Vorziehen',
    direct_sow: 'Direkt säen',
    prick_out: 'Pikieren',
    harden_off: 'Abhärten',
    transplant: 'Auspflanzen',
    harvest: 'Ernten',
    succession_sow: 'Säen (Anbaufolge)',
    succession_clear: 'Abräumen (Anbaufolge)',
  },
  en: {
    indoor_sow: 'Start indoors',
    direct_sow: 'Sow outdoors',
    prick_out: 'Prick out',
    harden_off: 'Harden off',
    transplant: 'Plant out',
    harvest: 'Harvest',
    succession_sow: 'Sow (succession)',
    succession_clear: 'Clear (succession)',
  },
};

/** What the plan stores as an English key; the German words are those of the desktop. */
const words: Record<string, readonly [de: string, en: string]> = {
  'sun.full_sun': ['Volle Sonne', 'Full sun'],
  'sun.partial_sun': ['Teilsonne', 'Partial sun'],
  'sun.partial_shade': ['Halbschatten', 'Partial shade'],
  'sun.full_shade': ['Vollschatten', 'Full shade'],
  'level.low': ['Niedrig', 'Low'],
  'level.medium': ['Mittel', 'Medium'],
  'level.high': ['Hoch', 'High'],
  'level.fixer': ['aus der Luft', 'from the air'],
  'nutrients.heavy': ['Starkzehrer', 'Heavy feeder'],
  'nutrients.medium': ['Mittelzehrer', 'Medium feeder'],
  'nutrients.light': ['Schwachzehrer', 'Light feeder'],
  'nutrients.fixer': ['Sammler (Hülsenfrüchtler)', 'Fixer (legume)'],
  'frost.hardy': ['Winterhart', 'Hardy'],
  'frost.half-hardy': ['Bedingt winterhart', 'Half-hardy'],
  'frost.tender': ['Frostempfindlich', 'Tender'],
  'cycle.annual': ['Einjährig', 'Annual'],
  'cycle.biennial': ['Zweijährig', 'Biennial'],
  'cycle.perennial': ['Mehrjährig', 'Perennial'],
  'growth.slow': ['Langsam', 'Slow'],
  'growth.medium': ['Mittel', 'Medium'],
  'growth.fast': ['Schnell', 'Fast'],
  'pollination.self_fertile': ['Selbstfruchtbar', 'Self-fertile'],
  'pollination.partially_self_fertile': ['Teilweise selbstfruchtbar', 'Partially self-fertile'],
  'pollination.self_sterile': ['Selbststeril, braucht einen Partner', 'Self-sterile, needs a partner'],
  'pollination.triploid': ['Triploid, steriler Pollen', 'Triploid, sterile pollen'],
  'flower.hermaphrodite': ['', ''], // nearly all are: not worth a line
  'flower.monoecious': ['Einhäusig', 'Monoecious'],
  'flower.dioecious_male': ['Zweihäusig, männlich', 'Dioecious, male'],
  'flower.dioecious_female': ['Zweihäusig, weiblich', 'Dioecious, female'],
  'parts.leaves': ['Blätter', 'Leaves'],
  'parts.roots': ['Wurzeln', 'Roots'],
  'parts.flowers': ['Blüten', 'Flowers'],
  'parts.fruit': ['Früchte', 'Fruit'],
  'parts.seeds': ['Samen', 'Seeds'],
  'parts.bulb': ['Zwiebel', 'Bulb'],
  'parts.pods': ['Hülsen', 'Pods'],
  'parts.stems': ['Stiele', 'Stems'],
  'parts.tubers': ['Knollen', 'Tubers'],
  'uses.nitrogen_fixer': ['Stickstofffixierer', 'Nitrogen fixer'],
  'uses.dynamic_accumulator': ['Dynamischer Akkumulator', 'Dynamic accumulator'],
  'uses.pollinator_attractor': ['Bestäuberfreundlich', 'Pollinator attractor'],
  'uses.pest_deterrent': ['Schädlingsabwehr', 'Pest deterrent'],
  'uses.ground_cover': ['Bodendecker', 'Ground cover'],
  'uses.mulch_maker': ['Mulchlieferant', 'Mulch maker'],
  'uses.windbreak': ['Windschutz', 'Windbreak'],
  'uses.hedgerow': ['Heckenpflanze', 'Hedgerow'],
  'uses.animal_feed': ['Tierfutter', 'Animal feed'],
  'uses.medicinal': ['Heilpflanze', 'Medicinal'],
  'uses.dye': ['Färbepflanze', 'Dye'],
  'uses.fiber': ['Faserpflanze', 'Fiber'],
};

/** A word nobody has foreseen is shown as it is written in the plan. */
export const wordFor = (kind: string, token: string, lang: Lang): string =>
  words[`${kind}.${token}`]?.[lang === 'de' ? 0 : 1] ?? token.replaceAll('_', ' ');

const LANG_KEY = 'ogp-mobile.lang';

export function initialLang(): Lang {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LANG_KEY);
  } catch {
    // Storage may be blocked; the browser language decides then.
  }
  if (stored === 'de' || stored === 'en') return stored;
  return navigator.language.toLowerCase().startsWith('de') ? 'de' : 'en';
}

export function rememberLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Not worth a message: the choice then lasts for this visit.
  }
}

export type TextKey = keyof typeof de;
export type T = (key: TextKey, values?: Record<string, string | number>) => string;

export function translator(lang: Lang): T {
  return (key, values) =>
    texts[lang][key].replace(/\{(\w+)\}/g, (whole, name: string) =>
      values && name in values ? String(values[name]) : whole,
    );
}

const utc = (iso: IsoDate) => new Date(`${iso}T00:00:00Z`);

export function monthName(month: number, lang: Lang, style: 'long' | 'short' | 'narrow' = 'long') {
  return new Intl.DateTimeFormat(lang, { month: style, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, month - 1, 15)),
  );
}

export function formatDate(iso: IsoDate, lang: Lang, withYear = false): string {
  return new Intl.DateTimeFormat(lang, {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(utc(iso));
}

/** "vor 8 Monaten", "in 3 Tagen": in the largest unit that still says enough. */
export function formatSince(day: IsoDate, today: IsoDate, lang: Lang): string {
  const days = Math.round((utc(day).getTime() - utc(today).getTime()) / 86_400_000);
  const [n, unit] =
    Math.abs(days) < 60
      ? ([days, 'day'] as const)
      : Math.abs(days) < 730
        ? ([Math.trunc(days / 30.44), 'month'] as const)
        : ([Math.trunc(days / 365.25), 'year'] as const);
  return new Intl.RelativeTimeFormat(lang, { numeric: unit === 'day' ? 'auto' : 'always' }).format(n, unit);
}

/** "März 2026" */
export function formatMonth(year: number, month: number, lang: Lang): string {
  return new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, 15)),
  );
}

/** "4. – 18. März": the browser's own range format knows what may be left out. */
export function formatRange(start: IsoDate, end: IsoDate, lang: Lang, withYear = false): string {
  if (start === end) return formatDate(start, lang, withYear);
  return new Intl.DateTimeFormat(lang, {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).formatRange(utc(start), utc(end));
}
