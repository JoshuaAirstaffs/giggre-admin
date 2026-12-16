// Where people are in an area, so generated and simulated gigs land where it
// is crowded (homes, shops, offices) instead of being spread out by distance.
//
// One OpenStreetMap (Overpass) request: the area is cut into a grid of up to
// 8 × 8 cells; for each cell, how many buildings, shops and amenities it has,
// and up to 25 of them (their middle points). A new gig picks a cell by that
// count (a busy town centre gets many, a field none), then one of the cell's
// real buildings. Two gigs a block apart are fine.
//
// Kept in memory, and for a simulation also in Firestore
// (gig_simulations/{id}/cache/crowd), so the 24/7 runner looks it up once.

import type { GenPlace } from "@/app/api/admin/bulk-gigs/places/route";
import { distanceM } from "@/lib/genGigs";
import { inPolygon, polygonBounds, type LatLng } from "./geo";
import { osmSearchIn, overpass } from "./osmFallback";

export interface Crowd {
  /** The area it was made for (JSON of its points). */
  areaKey: string;
  /** Per cell: how many places, and some of their points [lat, lng, lat, lng, …] inside the area. */
  cells: { n: number; p: number[] }[];
  /**
   * "buildings": every building, shop and amenity (Overpass), the good one.
   * "landmarks": when Overpass is busy, schools, stores, churches… found by
   * OpenStreetMap search; gigs go around them (within ~200 m). Tried again
   * for buildings after a day.
   */
  from?: "buildings" | "landmarks";
  /** ms */
  at?: number;
}

const MAX_SIDE = 8;
const PER_CELL = 25;
const memory = new Map<string, Promise<Crowd | null>>();
export const areaKeyOf = (area: LatLng[]) => JSON.stringify(area);

async function lookUp(area: LatLng[], timeoutMs: number): Promise<Crowd | null> {
  const b = polygonBounds(area);
  const midLat = (b.north + b.south) / 2;
  const hKm = (b.north - b.south) * 110.57, wKm = (b.east - b.west) * 111.32 * Math.cos((midLat * Math.PI) / 180);
  // Cells of at least ~150 m, at most 8 per side.
  const ny = Math.max(1, Math.min(MAX_SIDE, Math.ceil(hKm / 0.15))), nx = Math.max(1, Math.min(MAX_SIDE, Math.ceil(wKm / 0.15)));
  const dLat = (b.north - b.south) / ny, dLng = (b.east - b.west) / nx;
  const parts: string[] = [];
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const bb = [b.south + y * dLat, b.west + x * dLng, b.south + (y + 1) * dLat, b.west + (x + 1) * dLng].map((v) => v.toFixed(6)).join(",");
    parts.push(`(nwr["building"](${bb});nwr["shop"](${bb});nwr["amenity"](${bb}););out count;out center ${PER_CELL};`);
  }
  const data = await overpass(`[out:json][timeout:${Math.max(5, Math.round(timeoutMs / 1000))}];${parts.join("")}`, timeoutMs);
  // The answer comes in order: a count, then that cell's places, then the next count…
  const cells: (Crowd["cells"][number] & { seen: number })[] = [];
  for (const el of data?.elements ?? []) {
    if (el?.type === "count") { cells.push({ n: Number(el.tags?.total ?? 0) || 0, p: [], seen: 0 }); continue; }
    const c = cells[cells.length - 1];
    const lat = Number(el?.lat ?? el?.center?.lat), lng = Number(el?.lon ?? el?.center?.lon);
    if (!c || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    c.seen++;
    if (inPolygon({ lat, lng }, area)) c.p.push(+lat.toFixed(6), +lng.toFixed(6));
  }
  // A cell on the area's edge counts only its share inside the area.
  return cells.length ? { areaKey: areaKeyOf(area), cells: cells.map((c) => ({ n: c.seen ? Math.round((c.n * c.p.length) / 2 / c.seen) : 0, p: c.p })), from: "buildings", at: Date.now() } : null;
}

/** Kinds of places people go to, looked up when Overpass is busy. */
const LANDMARKS = ["school", "store", "restaurant", "church", "market", "pharmacy", "bank", "bakery", "cafe", "hospital"];

/** Overpass busy: landmarks from OpenStreetMap search (about one request per second), each one a "cell". */
async function landmarks(area: LatLng[], deadline: number): Promise<Crowd | null> {
  const b = polygonBounds(area);
  const cells: Crowd["cells"] = [];
  for (const q of LANDMARKS) {
    if (Date.now() > deadline - 1_500) break;
    const found = await osmSearchIn(q, b).catch(() => []);
    for (const p of found) if (inPolygon(p, area) && cells.length < 400) cells.push({ n: 1, p: [+p.lat.toFixed(6), +p.lng.toFixed(6)] });
  }
  return cells.length ? { areaKey: areaKeyOf(area), cells, from: "landmarks", at: Date.now() } : null;
}
const LANDMARKS_FOR_MS = 86_400_000;

/**
 * Where people are in an area; null if OpenStreetMap is busy (gigs then go
 * anywhere in the area). Takes at most about `timeoutMs` (the server runner
 * gives it less: a Vercel call has 60 s); about 2/3 for buildings, the rest
 * for landmarks.
 */
export function crowdOf(
  area: LatLng[],
  store?: { get: () => Promise<Crowd | null>; set: (c: Crowd) => Promise<unknown> },
  timeoutMs = 45_000,
): Promise<Crowd | null> {
  const key = areaKeyOf(area);
  const have = memory.get(key);
  if (have) return have;
  const p = (async () => {
    const kept = await store?.get().catch(() => null);
    const fresh = kept && kept.areaKey === key && kept.cells?.length && (kept.from !== "landmarks" || Date.now() - (kept.at ?? 0) < LANDMARKS_FOR_MS);
    if (fresh) return kept;
    const deadline = Date.now() + timeoutMs;
    const made = (await lookUp(area, Math.round(timeoutMs * 0.65)).catch(() => null))
      ?? (await landmarks(area, deadline).catch(() => null))
      ?? (kept?.areaKey === key ? kept : null);
    if (made && made !== kept) await store?.set(made).catch(() => {});
    return made;
  })();
  memory.set(key, p);
  // A failed lookup is tried again next time.
  p.then((c) => { if (!c) memory.delete(key); });
  return p;
}

/** A random point in the area (no crowd map). */
function anywhere(area: LatLng[]): LatLng | null {
  const b = polygonBounds(area);
  for (let t = 0; t < 2000; t++) {
    const p = { lat: b.south + Math.random() * (b.north - b.south), lng: b.west + Math.random() * (b.east - b.west) };
    if (inPolygon(p, area)) return p;
  }
  return null;
}

/**
 * `k` random points where people are: a cell picked by how many places it
 * has, then one of its buildings, moved a few metres so two gigs at the same
 * building don't sit on one dot.
 */
export function crowdedPoints(crowd: Crowd | null, area: LatLng[], k: number): LatLng[] {
  const cells = (crowd?.cells ?? []).filter((c) => c.n > 0 && c.p.length >= 2);
  const total = cells.reduce((a, c) => a + c.n, 0);
  const out: LatLng[] = [];
  for (let i = 0; i < k; i++) {
    if (!total) { const p = anywhere(area); if (p) out.push(p); continue; }
    let r = Math.random() * total;
    const c = cells.find((x) => (r -= x.n) < 0) ?? cells[cells.length - 1];
    const j = Math.floor(Math.random() * (c.p.length / 2)) * 2;
    // Around a building: a few metres; around a landmark: the blocks near it.
    const m = (crowd?.from === "landmarks" ? 400 : 15) / 111_320;
    const p = { lat: c.p[j] + (Math.random() - 0.5) * m, lng: c.p[j + 1] + ((Math.random() - 0.5) * m) / Math.cos((c.p[j] * Math.PI) / 180) };
    out.push(inPolygon(p, area) ? p : { lat: c.p[j], lng: c.p[j + 1] });
  }
  return out;
}

/**
 * Test map (no Google key): each crowded point takes the address of the
 * nearest OpenStreetMap street within 250 m, and keeps its own spot.
 */
export function onStreets(points: LatLng[], streets: GenPlace[]): (GenPlace | null)[] {
  return points.map((pt) => {
    let best: GenPlace | null = null, bestD = 250;
    for (const st of streets) { const d = distanceM(pt, st); if (d < bestD) { bestD = d; best = st; } }
    return best ? { ...best, lat: pt.lat, lng: pt.lng } : null;
  });
}

/** Two gigs closer than this are on the same spot (the only spacing kept: a block apart is fine). */
export const SAME_SPOT_M = 8;
export const freeOf = (p: LatLng, taken: LatLng[]) => taken.every((q) => distanceM(p, q) >= SAME_SPOT_M);
