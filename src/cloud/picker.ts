/** Google's own file dialog. Picking a file in it is what gives this app access to it. */
import type { Lang } from '../core/types';
import { cloudConfig } from './auth';
import type { Wanted } from './photos';

export interface PickedFile {
  id: string;
  name: string;
}

export class PickerError extends Error {
  constructor(readonly kind: 'not-configured' | 'load' | 'failed') {
    super(kind);
    this.name = 'PickerError';
  }
}

// The part of https://apis.google.com/js/api.js that is used here.
interface PickerView {
  setIncludeFolders(on: boolean): PickerView;
  setSelectFolderEnabled(on: boolean): PickerView;
  setMode(mode: 'list' | 'grid'): PickerView;
  setQuery(query: string): PickerView;
}
interface PickerAnswer {
  action: string;
  docs?: { id: string; name?: string }[];
}
interface PickerBuilder {
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setLocale(locale: string): PickerBuilder;
  setMaxItems(max: number): PickerBuilder;
  addView(view: PickerView): PickerBuilder;
  setCallback(callback: (answer: PickerAnswer) => void): PickerBuilder;
  build(): { setVisible(visible: boolean): unknown; dispose(): void };
}
interface PickerApi {
  PickerBuilder: new () => PickerBuilder;
  DocsView: new (viewId: 'all' | 'folders') => PickerView;
}
interface GoogleWindow {
  gapi?: {
    load(
      name: 'picker',
      options: { callback(): void; onerror(): void; timeout: number; ontimeout(): void },
    ): void;
  };
  google?: { picker?: PickerApi };
}

const SCRIPT_URL = 'https://apis.google.com/js/api.js';
const TIMEOUT_MS = 20_000;
let loading: Promise<PickerApi> | null = null;

/** Loaded when first needed; after a failure the next try starts anew. */
function loadPicker(): Promise<PickerApi> {
  loading ??= load().catch(() => {
    loading = null;
    throw new PickerError('load');
  });
  return loading;
}

async function load(): Promise<PickerApi> {
  const page = window as unknown as GoogleWindow;
  if (!page.gapi) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SCRIPT_URL;
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        reject(new Error());
      };
      document.head.append(script);
    });
  }
  await new Promise<void>((resolve, reject) => {
    if (!page.gapi) return reject(new Error());
    const failed = () => reject(new Error());
    page.gapi.load('picker', {
      callback: resolve,
      onerror: failed,
      timeout: TIMEOUT_MS,
      ontimeout: failed,
    });
  });
  if (!page.google?.picker) throw new Error();
  return page.google.picker;
}

/** Both resolve with null when the user closes the dialog. */
export const pickPlan = (token: string, lang: Lang) =>
  // Own and shared files alike: the view shows both unless told otherwise.
  pick(token, lang, (api) => new api.DocsView('all').setIncludeFolders(true).setSelectFolderEnabled(false));

/** The folder in which photos go; its choice is what allows this app to write there. */
export const pickFolder = (token: string, lang: Lang, wanted: Wanted) =>
  pick(token, lang, (api) => {
    const view = new api.DocsView('folders').setIncludeFolders(true).setSelectFolderEnabled(true);
    return wanted === 'garden' ? view : view.setQuery(wanted);
  });

async function pick(
  token: string,
  lang: Lang,
  viewOf: (api: PickerApi) => PickerView,
): Promise<PickedFile | null> {
  const config = cloudConfig();
  if (!config) throw new PickerError('not-configured');
  const api = await loadPicker();
  // The list mode, because this app has no right to the thumbnails.
  const view = viewOf(api).setMode('list');
  return new Promise((resolve, reject) => {
    const picker = new api.PickerBuilder()
      .setOAuthToken(token)
      .setDeveloperKey(config.apiKey)
      .setAppId(config.appId) // without it the picked file stays closed to this app
      .setLocale(lang)
      .setMaxItems(1)
      .addView(view)
      .setCallback(({ action, docs }) => {
        if (action !== 'picked' && action !== 'cancel' && action !== 'error') return; // 'loaded'
        const file = docs?.[0];
        picker.dispose();
        if (action === 'error') reject(new PickerError('failed'));
        else resolve(action === 'picked' && file ? { id: file.id, name: file.name ?? '' } : null);
      })
      .build();
    picker.setVisible(true);
  });
}
