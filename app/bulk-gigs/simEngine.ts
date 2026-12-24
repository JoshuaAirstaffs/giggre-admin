// Gig simulations, the page side: talking to the simulations route, and one
// "tick" of a running simulation (some gigs go as if workers took them, new
// ones come), using the existing Bulk Open Gigs tools:
//   - new gigs: lib/genGigs (same generator as Generate gigs), a real street
//     spot inside the simulation's area, posted through /api/admin/bulk-gigs
//   - gigs going: host-gigs "delete", which never deletes a gig that has
//     applicants or workers (those stay, so real workers can still get them)
// The same code runs in two places: the open page (the admin's sign-in) and
// the server's 24/7 runner, api/admin/bulk-gigs/simulations/tick, which
// calls the same routes in-process as System (setSimServer below).

import { readApiJson } from "@/lib/apiResponse";
import { generateGigs, type GenGig } from "@/lib/genGigs";
import type { GenPlace } from "@/app/api/admin/bulk-gigs/places/route";
import type { HostGigsResult } from "@/app/api/admin/bulk-gigs/host-gigs/route";
import type { SimCycle, SimGig, SimSettings, Simulation } from "@/app/api/admin/bulk-gigs/simulations/route";
import type { RunnerInfo } from "@/app/api/admin/bulk-gigs/simulations/system";
import { hostsFromFound, toRow } from "./genHosts";
import { SIM_SCHEDULE, inPolygon, type LatLng } from "./geo";
import { HAS_GOOGLE_KEY, osmAddressesAt, osmStreetPlaces } from "./osmFallback";
import { crowdOf, crowdedPoints, freeOf, onStreets, type Crowd } from "./crowd";
import { middleOf, weatherAt, weatherFor, weatherLabel } from "./weather";
import { isNight, stepMsOf } from "./simTiming";

/** Hosts per host-gigs search (same as HOST_BATCH in bulkUi.tsx). */
const HOST_BATCH = 50;

// ── Where requests go: the page (the admin's sign-in) or the server runner ──

type Send = (url: string, body: object) => Promise<{ ok: boolean; status: number; data: any }>;
type Server = { send: Send; skills: () => Promise<string[]>; timeZone: (country: "PH" | "US") => string };
let server: Server | null = null;
/** The server runner (simulations/tick) sends requests in-process and loads skills itself. */
export const setSimServer = (s: Server) => { server = s; };

async function send(url: string, body: object) {
  if (server) return server.send(url, body);
  const { auth } = await import("@/lib/firebase");
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { ok: res.ok, status: res.status, data: await readApiJson<any>(res) };
}

async function skillNames(): Promise<string[]> {
  if (server) return server.skills();
  const { loadSkillNames } = await import("@/lib/bulkGigs");
  return loadSkillNames();
}

/** Posts one gig row through /api/admin/bulk-gigs (same as callRow in bulkUi.tsx). */
async function postRow(body: object): Promise<{ ok?: boolean; gigId?: string; errors?: string[] }> {
  const r = await send("/api/admin/bulk-gigs", body);
  if (!r.ok) return { ok: false, errors: [r.data?.error ?? `Request failed (HTTP ${r.status}).`] };
  return r.data;
}

/** Minutes a time zone is ahead of UTC at `ms`. */
export function zoneOffsetMin(zone: string, ms: number): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(ms)).map((p) => [p.type, Number(p.value)]));
  return Math.round((Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - ms) / 60_000);
}
/** A simulation's time zone: Manila for PH, US Central for US. */
export const simZone = (country: "PH" | "US") => (country === "PH" ? "Asia/Manila" : "America/Chicago");
/** The generator picks times (7 am–6 pm) on this computer's clock; they're moved to the simulation's own time zone. */
export function toZone(ms: number, zone: string): number {
  const here = -new Date(ms).getTimezoneOffset();
  return ms + (here - zoneOffsetMin(zone, ms)) * 60_000;
}

export type { RunnerInfo, SimCycle, SimGig, SimSettings, Simulation };

async function post<T extends object>(url: string, body: object): Promise<T> {
  const r = await send(url, body);
  if (!r.ok) throw new Error(r.data?.error ?? `Request failed (HTTP ${r.status}).`);
  return r.data as T;
}

const SIMS = "/api/admin/bulk-gigs/simulations";
export const simApi = {
  list: () => post<{ sims: Simulation[] }>(SIMS, { action: "list" }).then((r) => r.sims),
  create: (sim: Partial<Simulation>) => post<{ sim: Simulation }>(SIMS, { action: "create", sim }).then((r) => r.sim),
  update: (id: string, patch: Record<string, unknown>) => post<{ sim: Simulation }>(SIMS, { action: "update", id, patch }).then((r) => r.sim),
  addGigs: (id: string, gigIds: string[]) => post<{ sim: Simulation }>(SIMS, { action: "addGigs", id, gigIds }).then((r) => r.sim),
  removeGigs: (id: string, gigIds: string[]) => post<{ sim: Simulation }>(SIMS, { action: "removeGigs", id, gigIds }).then((r) => r.sim),
  remove: (id: string) => post<{ ok: boolean }>(SIMS, { action: "delete", id }),
  gigs: (id: string) => post<{ gigs: SimGig[] }>(SIMS, { action: "gigs", id }).then((r) => r.gigs),
  /** Dated gigs whose time is over and nobody took become "expired" (like the daily expiry). */
  runnerInfo: () => post<{ runner: RunnerInfo }>(SIMS, { action: "runnerInfo" }).then((r) => r.runner),
  runnerKey: () => post<{ key: string }>(SIMS, { action: "runnerKey" }).then((r) => r.key),
  claim: (id: string) => post<{ claimed: boolean }>(SIMS, { action: "claim", id }).then((r) => r.claimed),
  expire: (id: string) => post<{ sim: Simulation; expired: string[] }>(SIMS, { action: "expire", id }).then((r) => r.expired),
  crowdGet: (id: string) => post<{ crowd: Crowd | null }>(SIMS, { action: "crowdGet", id }).then((r) => r.crowd),
  crowdSet: (id: string, crowd: Crowd) => post<{ ok: boolean }>(SIMS, { action: "crowdSet", id, crowd }),
};

/** Where people are in the simulation's area (kept with the simulation, see crowd.ts). */
const crowdFor = (sim: Simulation) =>
  crowdOf(sim.area, { get: () => simApi.crowdGet(sim.id), set: (c) => simApi.crowdSet(sim.id, c) }, server ? 18_000 : 45_000);

/** Today's weather in the simulation's area, e.g. "Rain · 24–29°C" (null if it can't be looked up). */
export const simWeather = async (sim: Simulation) => weatherLabel(await weatherAt(middleOf(sim.area)));

/** A gig still up for grabs: open, nobody applied, nobody hired. */
export const isLive = (g: SimGig) => g.exists && g.status === "open";
const takeable = (g: SimGig) => isLive(g) && g.applicants === 0 && g.filled === 0;

const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
const shuffle = <T,>(xs: T[]) => { for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; } return xs; };

// ── Removing ─────────────────────────────────────────────────────────────────

/** Deletes up to `n` of the simulation's gigs nobody has applied to. Returns how many went. */
export async function removeGigs(sim: Simulation, live: SimGig[], n: number): Promise<number> {
  const pick = shuffle(live.filter(takeable)).slice(0, n);
  if (!pick.length) return 0;
  // In batches of 100: the host-gigs route takes at most 500 gigs and has 60 s.
  let deleted = 0;
  for (let i = 0; i < pick.length; i += 100) {
    const batch = pick.slice(i, i + 100);
    const hostIds = [...new Set(batch.map((g) => g.hostId))];
    const r = await post<{ deleted: { id: string }[]; skipped: { id: string; reason: string }[] }>("/api/admin/bulk-gigs/host-gigs", { action: "delete", hostIds, gigIds: batch.map((g) => g.id) });
    const gone = [...r.deleted.map((d) => d.id), ...r.skipped.filter((s) => s.reason === "Already deleted").map((s) => s.id)];
    if (gone.length) await simApi.removeGigs(sim.id, gone);
    deleted += r.deleted.length;
  }
  return deleted;
}

// ── Adding ───────────────────────────────────────────────────────────────────

/** Street spots per simulation area (one Overpass request each, test map only). */
const streetCache = new Map<string, GenPlace[]>();

/**
 * `n` real spots in the area where people are (crowd.ts): crowded points,
 * each given its street address (Google, or the nearest OpenStreetMap street
 * on the test map). Not on a spot in `avoid`.
 */
async function spotsIn(sim: Simulation, n: number, avoid: LatLng[]): Promise<GenPlace[]> {
  const points = crowdedPoints(await crowdFor(sim), sim.area, Math.min(60, n * 2 + 4));
  let pool: GenPlace[] = [];
  if (HAS_GOOGLE_KEY) {
    const r = await post<{ places?: (GenPlace | null)[] }>("/api/admin/bulk-gigs/places", { points });
    pool = (r.places ?? []).filter((p): p is GenPlace => !!p && inPolygon(p, sim.area));
  } else {
    const key = `${sim.id}:${JSON.stringify(sim.area)}`;
    if (!streetCache.has(key)) {
      try { streetCache.set(key, await osmStreetPlaces(sim.area)); }
      catch {
        // Street servers busy: look up the crowded points one by one instead (slower, ~1 per second).
        pool = (await osmAddressesAt(points.slice(0, Math.min(points.length, n + 2)))).filter((p): p is GenPlace => !!p && inPolygon(p, sim.area));
      }
    }
    const streets = streetCache.get(key);
    if (streets) pool = onStreets(points, streets).filter((p): p is GenPlace => !!p);
  }
  pool = pool.filter((p) => !p.place.countryCode || p.place.countryCode === sim.country);
  const out: GenPlace[] = [];
  for (const p of pool) {
    if (out.length >= n) break;
    if (freeOf(p, avoid) && freeOf(p, out)) out.push(p);
  }
  return out;
}

// ── Ready ahead: spots and hosts, so a change only has to post ───────────────

/** Street spots found ahead per simulation (and the area they were found for). */
const reserve = new Map<string, { areaKey: string; spots: GenPlace[] }>();
/** The simulation's hosts as the generator takes them, kept a few minutes. */
const hostCache = new Map<string, { at: number; found: HostGigsResult }>();
const HOSTS_FOR_MS = 5 * 60_000;
const areaKeyOf = (s: Simulation) => JSON.stringify(s.area);

async function hostsOf(sim: Simulation, fresh = false): Promise<HostGigsResult> {
  const c = hostCache.get(sim.id);
  if (!fresh && c && Date.now() - c.at < HOSTS_FOR_MS) return c.found;
  const found: HostGigsResult = { hosts: [], gigs: [] };
  for (let i = 0; i < sim.hostIds.length; i += HOST_BATCH) {
    const part = await post<HostGigsResult>("/api/admin/bulk-gigs/host-gigs", { action: "search", hosts: sim.hostIds.slice(i, i + HOST_BATCH) });
    found.hosts.push(...part.hosts);
    found.gigs.push(...part.gigs);
  }
  hostCache.set(sim.id, { at: Date.now(), found });
  return found;
}

/** How many spots are ready for the simulation. */
export const readyCount = (sim: Simulation) => {
  const r = reserve.get(sim.id);
  return r && r.areaKey === areaKeyOf(sim) ? r.spots.length : 0;
};

/**
 * Gets the next change ready in the background: street spots for up to two
 * changes' worth of new gigs (apart from the gigs there now), and the hosts.
 */
export async function prepare(sim: Simulation, live: SimGig[]): Promise<number> {
  const want = Math.min(40, Math.max(4, sim.settings.stepCome * 3));
  const r = reserve.get(sim.id);
  const have = r && r.areaKey === areaKeyOf(sim) ? r.spots : [];
  if (have.length >= want) return have.length;
  const avoid = [...live.filter(isLive).flatMap((g) => (g.lat != null && g.lng != null ? [{ lat: g.lat, lng: g.lng }] : [])), ...have];
  const more = await spotsIn(sim, want - have.length, avoid);
  reserve.set(sim.id, { areaKey: areaKeyOf(sim), spots: [...have, ...more] });
  await hostsOf(sim).catch(() => {});
  return have.length + more.length;
}

/**
 * New AI photos one step may make (each ~10 s): the rest of the step's gigs
 * take a library photo, or post without one, so a step stays within the
 * runner's time.
 */
const SIM_NEW_IMAGES_PER_STEP = 3;

/** A photo for a new simulation gig from the image library (see image-library/route.ts), copied for its host. */
async function libraryPhoto(g: GenGig, mayMake: boolean): Promise<string | null> {
  const r = await send("/api/admin/bulk-gigs/image-library", { action: "pick", skill: g.skill, title: g.title, description: g.description, lat: g.lat, lng: g.lng, generate: mayMake });
  const id = r.ok ? r.data?.item?.id : null;
  if (!id) return null;
  const u = await send("/api/admin/bulk-gigs/image-library", { action: "use", id, hostId: g.hostId });
  return u.ok && u.data?.url ? String(u.data.url) : null;
}

/** Posts `n` new gigs for the simulation's hosts inside its area. Returns the new gig IDs. */
export async function addGigs(sim: Simulation, live: SimGig[], n: number): Promise<string[]> {
  if (!sim.hostIds.length) throw new Error("This simulation has no hosts.");
  // The hosts as Generate gigs sees them (their currency, limits and titles taken).
  const hosts = hostsFromFound(await hostsOf(sim)).filter((h) => h.countryCode === sim.country);
  if (!hosts.length) throw new Error(`None of this simulation's hosts is in ${sim.country}.`);
  const skills = await skillNames();
  // The area's weather: each gig's job fits its day (rain, snow, heat; see weather.ts).
  const weather = weatherFor(await weatherAt(middleOf(sim.area)));
  let list: GenGig[] = generateGigs(n, hosts, skills, { ...SIM_SCHEDULE, tagalogPct: sim.country === "PH" ? 80 : 0, weather });
  // Gig times (7 am–6 pm) in the simulation's own country, wherever the page or server runs.
  const zone = server ? server.timeZone(sim.country) : simZone(sim.country);
  for (const g of list) if (g.scheduledAt != null) g.scheduledAt = toZone(g.scheduledAt, zone);
  // Spots: the ones got ready ahead first (still free of the gigs there now), then a fresh lookup.
  const liveSpots = live.filter(isLive).flatMap((g) => (g.lat != null && g.lng != null ? [{ lat: g.lat, lng: g.lng }] : []));
  const r = reserve.get(sim.id);
  const ready = r && r.areaKey === areaKeyOf(sim) ? r.spots.filter((p) => inPolygon(p, sim.area) && freeOf(p, liveSpots)) : [];
  const spots = ready.splice(0, list.length);
  reserve.set(sim.id, { areaKey: areaKeyOf(sim), spots: ready });
  if (spots.length < list.length) spots.push(...await spotsIn(sim, list.length - spots.length, [...liveSpots, ...spots]));
  list = list.slice(0, spots.length);
  const timeZone = zone;
  const batchId = `sim_${sim.id}`;
  const made: string[] = [];
  // Several at once, but never two for the same host at the same time (like Generate gigs).
  const queue = list.map((g, i) => ({ g, p: spots[i] }));
  const hostBusy = new Set<string>();
  let newImages = 0;
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      const i = queue.findIndex((x) => !hostBusy.has(x.g.hostId));
      if (i < 0) { await new Promise((res) => setTimeout(res, 80)); continue; }
      const [{ g, p }] = queue.splice(i, 1);
      hostBusy.add(g.hostId);
      try {
        Object.assign(g, { address: p.address, lat: p.lat, lng: p.lng, place: p.place });
        // Its photo from the image library (a new one made only while this step may).
        const mayMake = newImages < SIM_NEW_IMAGES_PER_STEP;
        if (mayMake) newImages++;
        const photo = await libraryPhoto(g, mayMake).catch(() => null);
        const res = await postRow({ row: toRow(g), create: true, resolved: { lat: p.lat, lng: p.lng, address: p.address, place: p.place }, generated: true, lockTitle: g.lockTitle, timeZone, batchId, images: photo ? [photo] : [] });
        if (res.ok && res.gigId) made.push(res.gigId);
      } finally { hostBusy.delete(g.hostId); }
    }
  }));
  if (made.length) await simApi.addGigs(sim.id, made);
  // Titles just used: the hosts are looked up again next time.
  if (made.length) hostCache.delete(sim.id);
  return made;
}

// ── One step ─────────────────────────────────────────────────────────────────

const MAX_GO_PER_STEP = 100;
/** Adding is slow (each gig is posted): a step that has to catch up adds at most this many. */
const MAX_COME_PER_STEP = 20;

/**
 * A new interval's numbers: how many go and come, random in the settings'
 * ranges, then nudged so the gigs stay near the target (between 80 % and
 * 110 % of it at the end of the interval).
 */
function newCycle(sim: Simulation, count: number, startedAt: number): SimCycle {
  const s = sim.settings;
  let go = Math.min(count, rnd(s.goMin, s.goMax));
  let come = rnd(s.comeMin, s.comeMax);
  const hi = Math.ceil(s.target * 1.1), lo = Math.floor(s.target * 0.8);
  let after = count - go + come;
  if (after > hi) { const cut = Math.min(come, after - hi); come -= cut; after -= cut; }
  if (after > hi) go = Math.min(count, go + (after - hi));
  after = count - go + come;
  if (after < lo) { const cut = Math.min(go, lo - after); go -= cut; after += cut; }
  if (after < lo) come += lo - after;
  return { startedAt, go, come, gone: 0, came: 0 };
}

/**
 * One small step of a running simulation: dated gigs whose time is over expire
 * (if nobody took them); then a few gigs go (as if taken) and a few new ones
 * come, working through this interval's numbers (SimCycle). A new interval
 * draws new numbers. A late step (the scheduler came late) catches up.
 */
export async function tick(sim: Simulation, opts: { force?: boolean } = {}): Promise<string | null> {
  // Take the simulation for this step first (unless the admin pressed Step):
  // if the page and the server runner both see it due, only one makes it.
  // US night pause (a setting; default 10 pm–6 am in the area's local time): nothing changes, not even with Step.
  if (isNight(sim)) return null;
  if (!opts.force && !(await simApi.claim(sim.id))) return null;
  // Dated gigs whose time is over and nobody took expire first, as real ones do.
  let live = await simApi.gigs(sim.id);
  const now = Date.now();
  const due = live.some((g) => takeable(g) && g.endsAt != null && g.endsAt <= now);
  const expired = due ? (await simApi.expire(sim.id)).length : 0;
  if (expired) live = await simApi.gigs(sim.id);
  const count = live.filter(isLive).length;

  const s = sim.settings;
  const cycleMs = s.everyMin * 60_000, stepMs = stepMsOf(s);
  let cyc = sim.cycle;
  if (!cyc || now >= cyc.startedAt + cycleMs) {
    // Keep the rhythm (the next interval starts where the last one ended), unless it's long past.
    const start = cyc && now - (cyc.startedAt + cycleMs) < cycleMs ? cyc.startedAt + cycleMs : now;
    cyc = newCycle(sim, count, start);
  }
  // Steps left in this interval, and steps missed since the last one (a late scheduler).
  const stepsLeft = Math.max(1, Math.floor((cyc.startedAt + cycleMs - now) / stepMs));
  // A step after the night pause is not "late": no catch-up for the night.
  const afterNight = !!sim.lastTickAt && now - sim.lastTickAt > 60 * 60_000 && isNight(sim, sim.lastTickAt + stepMs);
  const missed = opts.force || !sim.lastTickAt || afterNight ? 1 : Math.min(10, Math.max(1, Math.floor((now - sim.lastTickAt + 5_000) / stepMs)));
  const size = (left: number, per: number, max: number) => Math.min(left, max, Math.max(per * missed, Math.ceil(left / stepsLeft)));
  const goN = size(cyc.go - cyc.gone, s.stepGo, MAX_GO_PER_STEP);
  const comeN = size(cyc.come - cyc.came, s.stepCome, MAX_COME_PER_STEP);

  let removed = 0, added = 0, failed: unknown = null;
  try {
    if (goN > 0) {
      removed = await removeGigs(sim, live, goN);
      // Nothing more to take (the rest have applicants): this interval's going is done.
      cyc.gone = removed < goN ? cyc.go : cyc.gone + removed;
    }
    if (comeN > 0) {
      const room = Math.max(0, MAX_GIGS_PER_SIM - (count - removed));
      added = room ? (await addGigs(sim, live, Math.min(comeN, room))).length : 0;
      cyc.came += added;
    }
  } catch (e) { failed = e; }
  const parts = [expired ? `${expired} expired` : "", removed ? `-${removed}` : "", added ? `+${added}` : ""].filter(Boolean);
  const change = parts.join(", ") || "±0";
  // Saved even when adding failed, so what went isn't counted again.
  await simApi.update(sim.id, { tick: true, lastChange: change, cycle: cyc });
  if (failed) throw failed;
  return change;
}

/** The simulation's hard ceiling (same as the route's MAX_GIGS). */
const MAX_GIGS_PER_SIM = 2000;
