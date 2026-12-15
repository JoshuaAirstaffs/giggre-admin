// The server's gig simulation runner (simulations/tick) uses the Bulk Open
// Gigs routes in-process, as "System (Simulation)" instead of a signed-in
// admin: Authorization: "System <secret>".
//
// The secret is SIM_TICK_SECRET, or CRON_SECRET (the one the daily expiry
// cron already uses). With neither set (e.g. local testing), a random one is
// made per server process: only code in this process can know it, so these
// routes still can't be called as System from outside.

import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

export const SYSTEM_ACTOR = { uid: "system", name: "System (Simulation)", email: null as string | null };

const LOCAL_SECRET = randomUUID();

/** The secret a scheduler sends to simulations/tick (null when none is configured). */
export const configuredSecret = () => process.env.SIM_TICK_SECRET || process.env.CRON_SECRET || null;

/** The secret for in-process calls between the Bulk Open Gigs routes. */
export const systemSecret = () => configuredSecret() ?? LOCAL_SECRET;

/** Whether this request comes from the simulation runner. */
export function isSystemCall(req: NextRequest): boolean {
  return req.headers.get("Authorization") === `System ${systemSecret()}`;
}
