import { describe, expect, it } from 'vitest';
import { LEVELS } from '../src/view3d/style';
import { LOADS, Tuner } from '../src/view3d/tuner';

const DAY = 24 * 60 * 60 * 1000;
let today = 1_800_000_000_000;
const now = () => today;
/** A device that needs so long for the lowest level, and always the same share more for the others. */
const settle = (tuner: Tuner, ms: number): number[] => {
  const seen = [tuner.level];
  while (tuner.wantsTiming && tuner.time(ms * (LOADS[tuner.level] ?? 1))) {
    seen.push(tuner.level);
    if (seen.length > 9) throw new Error(`never settles: ${seen}`);
  }
  return seen;
};

describe('the level of detail', () => {
  it('has a load for every level', () => {
    expect(LOADS).toHaveLength(LEVELS.length);
  });

  it.each([
    [0.3, [2, 4]], // a new tablet
    [1.5, [2, 3]],
    [2, [2]],
    [6, [2, 1]],
    [12, [2, 0]], // an old phone
    [90, [2, 0]],
  ])('suits a device that takes %f ms for the simplest picture', (ms, levels) => {
    expect(settle(new Tuner(null, now), ms)).toEqual(levels);
  });

  it('settles for any device, and begins with what it has found the next time', () => {
    for (let ms = 0.05; ms < 200; ms *= 1.1) {
      const first = new Tuner(null, now);
      settle(first, ms);
      const next = new Tuner(first.note, now);
      expect(next.level, `${ms}`).toBe(first.level);
      expect(settle(next, ms), `${ms}`).toEqual([first.level]);
    }
  });

  it('gives way where the view jerks, and tries more only a week later', () => {
    const tuner = new Tuner('3', now);
    settle(tuner, 0.5);
    expect(tuner.level).toBe(4);
    tuner.giveWay();
    expect([tuner.level, settle(tuner, 0.5)]).toEqual([3, [3]]);
    expect(settle(new Tuner(tuner.note, now), 0.5)).toEqual([3]);
    today += 8 * DAY;
    expect(settle(new Tuner(tuner.note, now), 0.5)).toEqual([3, 4]);
    const lowest = new Tuner('0', now);
    expect([lowest.giveWay(), lowest.level]).toEqual([false, 0]);
  });

  it('keeps no level for the next visit that has not been drawn yet', () => {
    const tuner = new Tuner(null, now);
    expect(tuner.note).toBe('1'); // should the page die of the first garden
    tuner.time(0.5);
    expect([tuner.level, tuner.note]).toEqual([4, '2']);
    tuner.time(8);
    expect(tuner.note).toBe('4');
    // Another time the garden may be a bigger one.
    const next = new Tuner('4', now);
    expect([next.level, next.note]).toEqual([4, '3']);
    next.time(8);
    expect(next.note).toBe('4');
  });

  it('starts afresh where the note makes no sense', () => {
    for (const note of ['', 'on', '9', '3 x', '-1']) expect(new Tuner(note, now).level, note).toBe(2);
  });
});
