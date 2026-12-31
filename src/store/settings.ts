/** Small choices of this device, such as the language. They stay in the browser and are sent nowhere. */
type Setting = 'lang' | 'unit' | 'last' | 'calendar' | 'plan' | 'detail' | 'sun';

const keyOf = (setting: Setting) => `ogp-mobile.${setting}`;

/** Null where nothing is stored, or where the browser blocks the storage. */
export function recall(setting: Setting): string | null {
  try {
    return localStorage.getItem(keyOf(setting));
  } catch {
    return null;
  }
}

export function remember(setting: Setting, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(keyOf(setting));
    else localStorage.setItem(keyOf(setting), value);
  } catch {
    // Not worth a message: the choice then lasts for this visit.
  }
}
