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

/** Whether a running simulation's next step is due. */
export const isDue = (sim: { running: boolean; lastTickAt: number | null; settings: StepSettings }, now = Date.now()) =>
  sim.running && (!sim.lastTickAt || now - sim.lastTickAt >= stepMsOf(sim.settings) - EARLY_MS);

/** When the next step is due (ms), for sorting and the card. */
export const nextStepAt = (sim: { lastTickAt: number | null; settings: StepSettings }) => (sim.lastTickAt ?? 0) + stepMsOf(sim.settings);
