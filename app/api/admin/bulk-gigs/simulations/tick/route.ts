// Gig simulations, 24/7: a scheduler (GitHub Actions, see
// .github/workflows/gig-simulations.yml, or cron-job.org) calls this every
// minute or few, and every running simulation that is due makes one small
// step (simTiming.ts; a late call catches up), with nobody signed
// in and no page open. Same steps as the page (app/bulk-gigs/simEngine.ts),
// through the same Bulk Open Gigs routes, called in-process as
// "System (Simulation)" (system.ts).
//
//   GET or POST, Authorization: Bearer <24/7 runner key>
//     → { ran: [{ id, name, change }], waiting, errors, hireCleanup? }
//
// Once a day it also deletes the expired Post to Hire posts made from the map
// (hire-posts/cleanup.ts); hireCleanup says how many, on the call that did it.
//
// The runner key is made on the Bulk Open Gigs page (system.ts); SIM_TICK_SECRET
// or CRON_SECRET also work if set. In local development it answers without one.

import { NextRequest, NextResponse } from "next/server";
import { skillsByName } from "@/lib/bulkGigs.server";
import { setSimServer, simApi, simZone, tick } from "@/app/bulk-gigs/simEngine";
import { POST as bulkPost } from "@/app/api/admin/bulk-gigs/route";
import { POST as hostGigsPost } from "@/app/api/admin/bulk-gigs/host-gigs/route";
import { POST as placesPost } from "@/app/api/admin/bulk-gigs/places/route";
import { POST as simsPost } from "@/app/api/admin/bulk-gigs/simulations/route";
import { POST as libraryPost } from "@/app/api/admin/bulk-gigs/image-library/route";
import { isRunnerKey, markRunnerUsed, systemSecret } from "../system";
import { isDue, nextStepAt } from "@/app/bulk-gigs/simTiming";
import { cleanExpiredHirePosts } from "../../hire-posts/cleanup";

export const maxDuration = 60;
/**
 * Stop starting new simulations after this long (the rest go next call, most
 * overdue first). Low enough that one more step fits in the 60 s, even one
 * that looks up its area's crowded places for the first time (~18 s).
 */
const BUDGET_MS = 25_000;

const ROUTES: Record<string, (req: NextRequest) => Promise<Response | undefined>> = {
  "/api/admin/bulk-gigs": bulkPost,
  "/api/admin/bulk-gigs/host-gigs": hostGigsPost,
  "/api/admin/bulk-gigs/places": placesPost,
  "/api/admin/bulk-gigs/simulations": simsPost,
  "/api/admin/bulk-gigs/image-library": libraryPost,
};

setSimServer({
  // In-process calls to the routes above, as System.
  send: async (url, body) => {
    const handler = ROUTES[url];
    if (!handler) throw new Error(`The simulation runner can't call ${url}.`);
    const req = new NextRequest(new URL(url, "http://simulation.local"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `System ${systemSecret()}` },
      body: JSON.stringify(body),
    });
    const res = await handler(req);
    if (!res) return { ok: false, status: 500, data: { error: `${url} gave no answer.` } };
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
  },
  skills: async () => [...(await skillsByName()).values()].sort((a, b) => a.localeCompare(b)),
  // Gig times (7 am–6 pm) in the simulation's own country.
  timeZone: simZone,
});

async function run(req: NextRequest) {
  const auth = req.headers.get("Authorization");
  const token = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  if (!(await isRunnerKey(token)) && !(process.env.NODE_ENV === "development" && !token)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const started = Date.now();
  const sims = await simApi.list();
  const now = Date.now();
  const due = sims.filter((s) => isDue(s, now)).sort((a, b) => nextStepAt(a) - nextStepAt(b));

  const ran: { id: string; name: string; change: string }[] = [];
  const errors: { id: string; name: string; error: string }[] = [];
  let i = 0;
  for (; i < due.length && Date.now() - started < BUDGET_MS; i++) {
    const s = due[i];
    try {
      const change = await tick(s);
      if (change != null) ran.push({ id: s.id, name: s.name, change });
    } catch (e: any) {
      errors.push({ id: s.id, name: s.name, error: String(e?.message ?? e) });
    }
  }
  // Daily, and only with time left (a failure here never stops the simulations).
  let hireCleanup: Awaited<ReturnType<typeof cleanExpiredHirePosts>> = null;
  if (Date.now() - started < BUDGET_MS) {
    try { hireCleanup = await cleanExpiredHirePosts(); }
    catch (e: any) { errors.push({ id: "hire-cleanup", name: "Post to Hire cleanup", error: String(e?.message ?? e) }); }
  }
  if (token) await markRunnerUsed(ran.length).catch(() => {});
  return NextResponse.json({ ran, waiting: due.length - i, errors, ...(hireCleanup ? { hireCleanup } : {}) });
}

export const GET = run;
export const POST = run;
