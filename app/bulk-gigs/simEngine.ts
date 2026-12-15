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
import { distanceM, generateGigs, type GenGig } from "@/lib/genGigs";
import type { GenPlace } from "@/app/api/admin/bulk-gigs/places/route";
import type { HostGigsResult } from "@/app/api/admin/bulk-gigs/host-gigs/route";
import type { SimGig, SimSettings, Simulation } from "@/app/api/admin/bulk-gigs/simulations/route";
import type { RunnerInfo } from "@/app/api/admin/bulk-gigs/simulations/system";
import { hostsFromFound, toRow } from "./genHosts";
import { SIM_SCHEDULE, inPolygon, polygonBounds, polygonKm2, type LatLng } from "./geo";
import { HAS_GOOGLE_KEY, osmAddressesAt, osmStreetPlaces } from "./osmFallback";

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
function zoneOffsetMin(zone: string, ms: number): number {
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

export type { RunnerInfo, SimGig, SimSettings, Simulation };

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
};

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
  const hostIds = [...new Set(pick.map((g) => g.hostId))];
  const r = await post<{ deleted: { id: string }[]; skipped: { id: string; reason: string }[] }>("/api/admin/bulk-gigs/host-gigs", { action: "delete", hostIds, gigIds: pick.map((g) => g.id) });
  const gone = [...r.deleted.map((d) => d.id), ...r.skipped.filter((s) => s.reason === "Already deleted").map((s) => s.id)];
  if (gone.length) await simApi.removeGigs(sim.id, gone);
  return r.deleted.length;
}

// ── Adding ───────────────────────────────────────────────────────────────────

/** Street spots per simulation area (one Overpass request each, test map only). */
const streetCache = new Map<string, GenPlace[]>();

async function googleSpots(area: LatLng[], want: number): Promise<GenPlace[]> {
  const b = polygonBounds(area);
  const points: LatLng[] = [];
  for (let t = 0; points.length < Math.min(60, want * 4) && t < 5000; t++) {
    const p = { lat: b.south + Math.random() * (b.north - b.south), lng: b.west + Math.random() * (b.east - b.west) };
    if (inPolygon(p, area)) points.push(p);
  }
  const r = await post<{ places?: (GenPlace | null)[] }>("/api/admin/bulk-gigs/places", { points });
  return (r.places ?? []).filter((p): p is GenPlace => !!p && inPolygon(p, area));
}

/** `n` real street spots in the area, apart from each other and from `avoid`. */
async function spotsIn(sim: Simulation, n: number, avoid: LatLng[]): Promise<GenPlace[]> {
  let pool: GenPlace[] | undefined;
  if (HAS_GOOGLE_KEY) pool = await googleSpots(sim.area, n);
  else {
    const key = `${sim.id}:${JSON.stringify(sim.area)}`;
    if (!streetCache.has(key)) {
      try { streetCache.set(key, await osmStreetPlaces(sim.area)); }
      catch {
        // Street servers busy: look up random spots one by one instead (slower, ~1 per second; not cached).
        const b = polygonBounds(sim.area);
        const points: LatLng[] = [];
        for (let t = 0; points.length < Math.min(30, n * 3) && t < 5000; t++) {
          const p = { lat: b.south + Math.random() * (b.north - b.south), lng: b.west + Math.random() * (b.east - b.west) };
          if (inPolygon(p, sim.area)) points.push(p);
        }
        pool = (await osmAddressesAt(points)).filter((p): p is GenPlace => !!p && inPolygon(p, sim.area));
      }
    }
    pool ??= [];
    if (streetCache.has(key)) pool = shuffle([...streetCache.get(key)!]).filter((p) => inPolygon(p, sim.area));
  }
  pool = pool.filter((p) => !p.place.countryCode || p.place.countryCode === sim.country);
  // Spaced like Generate gigs does for a drawn area: the gap fits the target.
  let gap = Math.round(Math.min(500, Math.max(30, 0.6 * Math.sqrt((polygonKm2(sim.area) * 1e6) / Math.max(1, sim.settings.target)))));
  const out: GenPlace[] = [];
  while (out.length < n && gap >= 30) {
    for (const p of pool) {
      if (out.length >= n) break;
      if ([...avoid, ...out].every((q) => distanceM(p, q) >= gap)) out.push(p);
    }
    gap = gap > 30 ? Math.max(30, Math.round(gap * 0.7)) : 0;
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
  const want = sim.settings.changeMax * 2;
  const r = reserve.get(sim.id);
  const have = r && r.areaKey === areaKeyOf(sim) ? r.spots : [];
  if (have.length >= want) return have.length;
  const avoid = [...live.filter(isLive).flatMap((g) => (g.lat != null && g.lng != null ? [{ lat: g.lat, lng: g.lng }] : [])), ...have];
  const more = await spotsIn(sim, want - have.length, avoid);
  reserve.set(sim.id, { areaKey: areaKeyOf(sim), spots: [...have, ...more] });
  await hostsOf(sim).catch(() => {});
  return have.length + more.length;
}

/** Posts `n` new gigs for the simulation's hosts inside its area. Returns the new gig IDs. */
export async function addGigs(sim: Simulation, live: SimGig[], n: number): Promise<string[]> {
  if (!sim.hostIds.length) throw new Error("This simulation has no hosts.");
  // The hosts as Generate gigs sees them (their currency, limits and titles taken).
  const hosts = hostsFromFound(await hostsOf(sim)).filter((h) => h.countryCode === sim.country);
  if (!hosts.length) throw new Error(`None of this simulation's hosts is in ${sim.country}.`);
  const skills = await skillNames();
  let list: GenGig[] = generateGigs(n, hosts, skills, { ...SIM_SCHEDULE, tagalogPct: sim.country === "PH" ? 80 : 0 });
  // Gig times (7 am–6 pm) in the simulation's own country, wherever the page or server runs.
  const zone = server ? server.timeZone(sim.country) : simZone(sim.country);
  for (const g of list) if (g.scheduledAt != null) g.scheduledAt = toZone(g.scheduledAt, zone);
  // Spots: the ones got ready ahead first (still free of the gigs there now), then a fresh lookup.
  const liveSpots = live.filter(isLive).flatMap((g) => (g.lat != null && g.lng != null ? [{ lat: g.lat, lng: g.lng }] : []));
  const r = reserve.get(sim.id);
  const ready = r && r.areaKey === areaKeyOf(sim) ? r.spots.filter((p) => inPolygon(p, sim.area) && liveSpots.every((q) => distanceM(p, q) >= 30)) : [];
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
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      const i = queue.findIndex((x) => !hostBusy.has(x.g.hostId));
      if (i < 0) { await new Promise((res) => setTimeout(res, 80)); continue; }
      const [{ g, p }] = queue.splice(i, 1);
      hostBusy.add(g.hostId);
      try {
        Object.assign(g, { address: p.address, lat: p.lat, lng: p.lng, place: p.place });
        const res = await postRow({ row: toRow(g), create: true, resolved: { lat: p.lat, lng: p.lng, address: p.address, place: p.place }, generated: true, lockTitle: g.lockTitle, timeZone, batchId });
        if (res.ok && res.gigId) made.push(res.gigId);
      } finally { hostBusy.delete(g.hostId); }
    }
  }));
  if (made.length) await simApi.addGigs(sim.id, made);
  // Titles just used: the hosts are looked up again next time.
  if (made.length) hostCache.delete(sim.id);
  return made;
}

// ── One tick ─────────────────────────────────────────────────────────────────

/**
 * One change of a running simulation: dated gigs whose time is over expire
 * (if nobody took them), then some gigs go (as if taken) or new ones come, a random number between changeMin and changeMax, keeping near the
 * target: above it gigs mostly go, far below it gigs come.
 */
export async function tick(sim: Simulation, opts: { force?: boolean } = {}): Promise<string | null> {
  // Take the simulation for this change first (unless the admin pressed Step):
  // if the page and the server runner both see it due, only one makes the change.
  if (!opts.force && !(await simApi.claim(sim.id))) return null;
  // Dated gigs whose time is over and nobody took expire first, as real ones do.
  let live = await simApi.gigs(sim.id);
  const now = Date.now();
  const due = live.some((g) => takeable(g) && g.endsAt != null && g.endsAt <= now);
  const expired = due ? (await simApi.expire(sim.id)).length : 0;
  if (expired) live = await simApi.gigs(sim.id);
  const count = live.filter(isLive).length;
  const { target, changeMin, changeMax } = sim.settings;
  const k = rnd(changeMin, changeMax);
  const goChance = count >= target ? 0.85 : count <= target * 0.5 ? 0.1 : 0.5;
  let change = "";
  if (Math.random() < goChance && count > 0) {
    const n = await removeGigs(sim, live, Math.min(k, count));
    change = n ? `-${n}` : "";
  }
  if (!change) {
    const room = Math.max(0, Math.ceil(target * 1.1) - count);
    const n = room ? (await addGigs(sim, live, Math.min(k, room))).length : 0;
    change = n ? `+${n}` : "±0";
  }
  if (expired) change = `${expired} expired, ${change}`;
  await simApi.update(sim.id, { tick: true, lastChange: change });
  return change;
}
