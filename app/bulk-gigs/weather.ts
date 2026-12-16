// The weather of a simulation's (or a drawn) area, so the gigs made there fit
// it: more delivery and plumbing on rainy days, snow shoveling only when it
// snows, lawn mowing only when grass grows (lib/genGigs WeatherTag).
//   - the next 16 days: Open-Meteo's forecast (free, no key; only the area's
//     middle point is sent)
//   - after that (gigs go up to 30 days ahead): the same days last year,
//     from Open-Meteo's weather archive
// Kept for 3 hours per place. Works in the page and on the server (tick).

import type { WeatherTag } from "@/lib/genGigs";
import type { LatLng } from "./geo";

export interface WxDay {
  /** Weather code (WMO): 0 clear … 61 rain … 71 snow … 95 thunderstorm. */
  code: number;
  tmax: number;
  tmin: number;
  /** mm of rain that day */
  rain: number;
  /** cm of snow that day */
  snow: number;
  from: "forecast" | "last year";
}

export interface Weather {
  /** Days by their date in the area (YYYY-MM-DD). */
  days: Record<string, WxDay>;
  lat: number;
  /** Today's date in the area. */
  today: string;
}

const KEEP_MS = 3 * 3_600_000;
const cache = new Map<string, { at: number; w: Promise<Weather | null> }>();
const DAILY = "weather_code,temperature_2m_max,temperature_2m_min,rain_sum,snowfall_sum";
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function daily(url: string, from: WxDay["from"]): Promise<Record<string, WxDay>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Weather lookup failed (HTTP ${res.status}).`);
  const d = (await res.json())?.daily ?? {};
  const out: Record<string, WxDay> = {};
  (d.time ?? []).forEach((t: string, i: number) => {
    const n = (k: string) => Number(d[k]?.[i] ?? 0) || 0;
    out[t] = { code: n("weather_code"), tmax: n("temperature_2m_max"), tmin: n("temperature_2m_min"), rain: n("rain_sum"), snow: n("snowfall_sum"), from };
  });
  return out;
}

/** The middle of an area. */
export const middleOf = (area: LatLng[]): LatLng => ({
  lat: area.reduce((a, p) => a + p.lat, 0) / area.length,
  lng: area.reduce((a, p) => a + p.lng, 0) / area.length,
});

/** The weather around a point for the next ~31 days, or null if it can't be looked up (gigs are then made without it). */
export function weatherAt(at: LatLng): Promise<Weather | null> {
  const key = `${at.lat.toFixed(2)},${at.lng.toFixed(2)}`;
  const c = cache.get(key);
  if (c && Date.now() - c.at < KEEP_MS) return c.w;
  const w = (async () => {
    const pos = `latitude=${at.lat.toFixed(4)}&longitude=${at.lng.toFixed(4)}&timezone=auto`;
    const days = await daily(`https://api.open-meteo.com/v1/forecast?${pos}&daily=${DAILY}&forecast_days=16`, "forecast");
    const dates = Object.keys(days).sort();
    if (!dates.length) return null;
    const today = dates[0];
    // Days 16–31 ahead: the same days last year.
    const [y, m, d] = today.split("-").map(Number);
    const start = new Date(y - 1, m - 1, d + 16), end = new Date(y - 1, m - 1, d + 32);
    const past = await daily(`https://archive-api.open-meteo.com/v1/archive?${pos}&daily=${DAILY}&start_date=${ymd(start)}&end_date=${ymd(end)}`, "last year").catch(() => ({} as Record<string, WxDay>));
    for (const [t, v] of Object.entries(past)) {
      const [py, pm, pd] = t.split("-").map(Number);
      const k = ymd(new Date(py + 1, pm - 1, pd));
      days[k] ??= v;
    }
    return { days, lat: at.lat, today };
  })().catch(() => null);
  cache.set(key, { at: Date.now(), w });
  // A failed lookup is tried again next time.
  w.then((r) => { if (!r) cache.delete(key); });
  return w;
}

const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]);

/** The weather tags of one day (and its season, by month and latitude). */
export function tagsOf(day: WxDay | undefined, month: number, lat: number): WeatherTag[] {
  const t = new Set<WeatherTag>();
  // Seasons outside the tropics (the Philippines has none of these).
  if (Math.abs(lat) > 23.5) {
    const north = lat > 0;
    const fall = north ? [9, 10, 11] : [3, 4, 5];
    const winter = north ? [12, 1, 2] : [6, 7, 8];
    if (fall.includes(month)) t.add("fall");
    if (winter.includes(month)) t.add("winter");
  }
  if (day) {
    if (day.snow >= 0.5 || SNOW_CODES.has(day.code)) t.add("snow");
    if (day.tmin <= -3) t.add("freeze");
    if (day.code >= 95 || day.rain >= 25) t.add("storm");
    if (!t.has("snow") && (day.rain >= 3 || RAIN_CODES.has(day.code))) t.add("rain");
    if (day.tmax >= 32) t.add("hot");
    if (day.tmax <= 8) t.add("cold");
    if (!t.has("rain") && !t.has("storm") && !t.has("snow") && day.code <= 3) t.add("clear");
    if (!t.has("snow") && !t.has("freeze") && !t.has("cold") && day.tmax >= 12) t.add("growing");
  } else if (!t.has("winter")) t.add("growing");
  if (!t.has("rain") && !t.has("storm") && !t.has("snow")) t.add("dry");
  return [...t];
}

/**
 * For the generator: the weather tags of a gig's day. Gig times are on this
 * computer's clock and keep their wall time when moved to the area's zone, so
 * the date on this clock is the date in the area. Flexible gigs: today there.
 */
export function weatherFor(w: Weather | null): ((scheduledAt: number | null) => WeatherTag[]) | undefined {
  if (!w) return undefined;
  return (ms) => {
    const date = ms == null ? w.today : ymd(new Date(ms));
    return tagsOf(w.days[date], Number(date.slice(5, 7)), w.lat);
  };
}

const NAMES: [test: (d: WxDay) => boolean, name: string][] = [
  [(d) => d.code >= 95, "Thunderstorm"],
  [(d) => d.snow >= 0.5 || SNOW_CODES.has(d.code), "Snow"],
  [(d) => d.rain >= 25, "Heavy rain"],
  [(d) => d.rain >= 3 || RAIN_CODES.has(d.code), "Rain"],
  [(d) => d.code === 45 || d.code === 48, "Fog"],
  [(d) => d.code <= 1, "Clear"],
  [() => true, "Cloudy"],
];

/** "Rain · 24–29°C" for today, for the simulation card. */
export function weatherLabel(w: Weather | null): string | null {
  const d = w?.days[w.today];
  if (!d) return null;
  const name = NAMES.find(([f]) => f(d))![1];
  return `${name} · ${Math.round(d.tmin)}–${Math.round(d.tmax)}°C`;
}
