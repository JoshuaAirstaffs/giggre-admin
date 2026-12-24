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
 * 6 am): no gigs go, come or expire from nightStart to nightEnd o'clock US
 * Central time (America/Chicago, same zone as its gig times; daylight saving
 * included). It carries on by itself every morning.
 */
export const NIGHT_START_H = 22;
export const NIGHT_END_H = 6;
const NIGHT_ZONE = "America/Chicago";
type NightSettings = { nightPause?: boolean; nightStart?: number; nightEnd?: number };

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
export const isNight = (sim: { country?: string; settings?: NightSettings }, now = Date.now()) => {
  const n = nightOf(sim);
  if (!n) return false;
  const h = hourIn(NIGHT_ZONE, now);
  return n.start < n.end ? h >= n.start && h < n.end : h >= n.start || h < n.end;
};

/** Whether a running simulation's next step is due (never in its night pause). */
export const isDue = (sim: { running: boolean; lastTickAt: number | null; settings: StepSettings & NightSettings; country?: string }, now = Date.now()) =>
  sim.running && !isNight(sim, now) && (!sim.lastTickAt || now - sim.lastTickAt >= stepMsOf(sim.settings) - EARLY_MS);

/** When the next step is due (ms), for sorting and the card. */
export const nextStepAt = (sim: { lastTickAt: number | null; settings: StepSettings }) => (sim.lastTickAt ?? 0) + stepMsOf(sim.settings);
