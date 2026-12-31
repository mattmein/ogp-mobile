/** Where the sun stands through a day. Desktop: core/solar.py (NOAA), shade_aggregation.daylight_samples. */
import type { Place } from '../core/plan';
import type { IsoDate } from '../core/types';

/** Minutes between two looks at the sun. */
export const STEP = 15;
const LOWEST = 0.5; // degrees: below that a shadow would have no end

export interface Sun {
  /** Degrees above the horizon, and clockwise from the top of the plan. */
  elevation: number;
  azimuth: number;
  /** How far the shadow of something one centimetre high reaches on the plan. */
  x: number;
  y: number;
}

const RAD = Math.PI / 180;
const sin = (degrees: number) => Math.sin(degrees * RAD);
const cos = (degrees: number) => Math.cos(degrees * RAD);
const tan = (degrees: number) => Math.tan(degrees * RAD);

export function sunAt(place: Place, time: number): { elevation: number; azimuth: number } {
  const t = (time / 86_400_000 + 2440587.5 - 2451545) / 36525; // centuries since 2000
  const longitude = 280.46646 + t * (36000.76983 + 0.0003032 * t);
  const anomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const center =
    sin(anomaly) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    sin(2 * anomaly) * (0.019993 - 0.000101 * t) +
    sin(3 * anomaly) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const apparent = longitude + center - 0.00569 - 0.00478 * sin(omega);
  const tilt = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * cos(omega);
  const declination = Math.asin(sin(tilt) * sin(apparent)) / RAD;
  const y = tan(tilt / 2) ** 2;
  /** Minutes a sundial is ahead of the clock. */
  const ahead =
    (4 / RAD) *
    (y * sin(2 * longitude) -
      2 * eccentricity * sin(anomaly) +
      4 * eccentricity * y * sin(anomaly) * cos(2 * longitude) -
      0.5 * y * y * sin(4 * longitude) -
      1.25 * eccentricity * eccentricity * sin(2 * anomaly));
  const hour = ((time / 60_000) % 1440 + ahead) / 4 + place.longitude - 180;
  const height = sin(place.latitude) * sin(declination) + cos(place.latitude) * cos(declination) * cos(hour);
  const fromSouth = Math.atan2(sin(hour), cos(hour) * sin(place.latitude) - tan(declination) * cos(place.latitude));
  return {
    elevation: Math.asin(Math.min(1, Math.max(-1, height))) / RAD,
    azimuth: (((fromSouth / RAD + 180 + place.north) % 360) + 360) % 360,
  };
}

/** The sun at every step of a day while it is up. */
export function daylight(place: Place, day: IsoDate): Sun[] {
  const start = Date.parse(`${day}T00:00:00Z`);
  return Array.from({ length: 1440 / STEP }, (_, i) => sunAt(place, start + i * STEP * 60_000))
    .filter(({ elevation }) => elevation > 0)
    .map(({ elevation, azimuth }) => {
      const reach = 1 / tan(Math.max(elevation, LOWEST));
      return { elevation: Math.max(elevation, LOWEST), azimuth, x: -sin(azimuth) * reach, y: -cos(azimuth) * reach };
    });
}
