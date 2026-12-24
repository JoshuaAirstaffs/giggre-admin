import tzlookup from "@photostructure/tz-lookup";

// When a gig simulation makes its next small step: shared by the page, the
// simulations route (claim) and the 24/7 runner (tick). No React, no Firebase.
//
// A simulation changes gradually: every interval (everyMin, e.g. 24 h) it
// draws how many gigs go and come in that interval (go/come ranges), then
// works through them a little at a time: every stepMin minutes (default 2),
// stepGo gigs go and stepCome come (default 2 and 2), bigger steps only when
// the rest wouldn't fit in the interval otherwise.

export interface StepSettings { everyMin: number; stepMin: number }

/** Minutes between steps (never longer than the interval). */
export const stepMsOf = (s: StepSettings) => Math.max(1, Math.min(s.stepMin, s.everyMin)) * 60_000;

/** A step a few seconds early is fine (the scheduler and the page don't come exactly on time). */
export const EARLY_MS = 5_000;

/**
 * Night pause, a setting of US simulations (on by default for US, 10 pm to
 * 6 am): no gigs go, come or expire from nightStart to nightEnd o'clock in the
 * area's OWN local time (New York = Eastern, Los Angeles = Pacific, Phoenix,
 * Alaska, Hawaii…; daylight saving included). It carries on by itself every morning.
 */
export const NIGHT_START_H = 22;
export const NIGHT_END_H = 6;
const FALLBACK_ZONE = "America/Chicago";
type NightSettings = { nightPause?: boolean; nightStart?: number; nightEnd?: number };
type Area = { lat: number; lng: number }[];

const zoneCache = new Map<string, string>();
/** The time zone where the simulation's area is (its middle), e.g. America/New_York. */
export const zoneOfArea = (area?: Area | null) => {
  if (!area?.length) return FALLBACK_ZONE;
  const lat = area.reduce((t, p) => t + p.lat, 0) / area.length, lng = area.reduce((t, p) => t + p.lng, 0) / area.length;
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  let z = zoneCache.get(key);
  if (!z) { try { z = tzlookup(lat, lng); } catch { z = FALLBACK_ZONE; } zoneCache.set(key, z); }
  return z;
};

/** "EST", "PDT", "HST" for the area right now. */
export const zoneLabel = (area?: Area | null, now = Date.now()) =>
  new Intl.DateTimeFormat("en-US", { timeZone: zoneOfArea(area), timeZoneName: "short" }).formatToParts(new Date(now)).find((p) => p.type === "timeZoneName")?.value ?? "";

/** The night pause as set (unset = on, 22 → 6), or null when off / not US. */
export const nightOf = (sim: { country?: string; settings?: NightSettings }) => {
  if (sim.country !== "US" || sim.settings?.nightPause === false) return null;
  const start = sim.settings?.nightStart ?? NIGHT_START_H, end = sim.settings?.nightEnd ?? NIGHT_END_H;
  return start === end ? null : { start, end };
};

/** "10 pm", "6 am". */
export const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;

const hourIn = (zone: string, ms: number) =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "2-digit" }).format(new Date(ms))) % 24;

/** Whether this simulation is in its night pause right now. */
export const isNight = (sim: { country?: string; settings?: NightSettings; area?: Area | null }, now = Date.now()) => {
  const n = nightOf(sim);
  if (!n) return false;
  const h = hourIn(zoneOfArea(sim.area), now);
  return n.start < n.end ? h >= n.start && h < n.end : h >= n.start || h < n.end;
};

/** Whether a running simulation's next step is due (never in its night pause). */
export const isDue = (sim: { running: boolean; lastTickAt: number | null; settings: StepSettings & NightSettings; country?: string; area?: Area | null }, now = Date.now()) =>
  sim.running && !isNight(sim, now) && (!sim.lastTickAt || now - sim.lastTickAt >= stepMsOf(sim.settings) - EARLY_MS);

/** When the next step is due (ms), for sorting and the card. */
export const nextStepAt = (sim: { lastTickAt: number | null; settings: StepSettings }) => (sim.lastTickAt ?? 0) + stepMsOf(sim.settings);
