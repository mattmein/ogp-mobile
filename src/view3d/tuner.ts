/**
 * Finds how much detail this device can draw. Browsers do not tell which device it is, so the
 * time one picture takes decides. Pure arithmetic; the pictures are timed in stage.ts.
 */
/** How much there is to draw on each level, compared with the lowest: see ADR-012. */
export const LOADS = [1, 3.5, 5.5, 8, 14] as const;
const START = 2;
/** A picture may take so long while the view turns before something has to go. */
const SLOW = 30; // ms
/** More detail only if there is room to spare: a turn should stay as smooth as the screen is. */
const ROOMY = 14; // ms
/** A device that had to give way is left alone for a while, or it would try again at every start. */
const REST = 7 * 24 * 60 * 60 * 1000; // ms

export class Tuner {
  private current: number;
  private restsUntil = 0;
  /** Whether this level has been timed since the app was opened. */
  private isTimed = false;
  /** The highest level drawn since the app was opened, -1 if none was. */
  private drawn = -1;

  /** `note` is what a former visit has found out. */
  constructor(note: string | null, private readonly now: () => number = Date.now) {
    const [, level, until] = /^([0-4])(?: (\d{1,15}))?$/.exec(note ?? '') ?? [];
    this.current = level === undefined ? START : Number(level);
    this.restsUntil = Number(until ?? 0);
  }

  get level(): number {
    return this.current;
  }
  get wantsTiming(): boolean {
    return !this.isTimed;
  }

  /**
   * To be kept for the next visit. A level that has not been drawn yet may be too much for the
   * device's memory, and the page is gone then: the next visit has to begin with a lower one.
   */
  get note(): string {
    const lower = this.drawn < 0 ? Math.max(0, this.current - 1) : this.drawn;
    const level = Math.min(this.current, lower);
    return this.restsUntil > this.now() ? `${level} ${this.restsUntil}` : `${level}`;
  }

  /** Told how long a picture takes, it moves to the level that suits. True if that is another one. */
  time(ms: number): boolean {
    this.isTimed = true;
    this.drawn = Math.max(this.drawn, this.current);
    const wouldTake = (level: number) => (ms * (LOADS[level] ?? Infinity)) / (LOADS[this.current] ?? 1);
    if (ms > SLOW) {
      let level = this.current - 1;
      while (level > 0 && wouldTake(level) > SLOW) level -= 1;
      return this.fallTo(level);
    }
    if (this.restsUntil > this.now()) return false;
    let level = this.current;
    while (level < LOADS.length - 1 && wouldTake(level + 1) < ROOMY) level += 1;
    return this.moveTo(level);
  }

  /** The view jerks under a finger although the timing had promised better. */
  giveWay(): boolean {
    return this.fallTo(this.current - 1);
  }

  private fallTo(level: number): boolean {
    if (level < 0) return false;
    this.restsUntil = this.now() + REST;
    return this.moveTo(level);
  }
  private moveTo(level: number): boolean {
    if (level === this.current) return false;
    this.current = level;
    this.isTimed = false;
    return true;
  }
}
