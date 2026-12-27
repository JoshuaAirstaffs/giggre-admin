// Local testing without a Google Maps key: OpenStreetMap stands in.
//   - loadLeaflet(): the Leaflet map library, loaded from a CDN on demand
//     (no package added to the app).
//   - osmAreaBounds / osmAddressesAt: what the places route does with Google,
//     done with OpenStreetMap's Nominatim (about one request per second).
// Only used when NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is empty; with a key the page
// uses Google exactly as before.

import type { GenPlace } from "@/app/api/admin/bulk-gigs/places/route";
import type { GenCountry } from "@/lib/genAreas";
import { distanceM } from "@/lib/genGigs";

export const HAS_GOOGLE_KEY = !!process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

const LEAFLET = "https://unpkg.com/leaflet@1.9.4/dist/leaflet";
let leafletPromise: Promise<any> | null = null;

/** window.L, loading Leaflet's script and stylesheet the first time. */
export function loadLeaflet(): Promise<any> {
  const w = window as any;
  if (w.L) return Promise.resolve(w.L);
  leafletPromise ??= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = `${LEAFLET}.css`;
    document.head.appendChild(css);
    const js = document.createElement("script");
    js.src = `${LEAFLET}.js`;
    js.onload = () => resolve(w.L);
    js.onerror = () => { leafletPromise = null; reject(new Error("Couldn't load the OpenStreetMap map.")); };
    document.head.appendChild(js);
  });
  return leafletPromise;
}

const NOMINATIM = "https://nominatim.openstreetmap.org";
/** On the server (the simulation runner) OpenStreetMap asks for an app name; browsers send their own. */
const SERVER_HEADERS: Record<string, string> = typeof window === "undefined" ? { "User-Agent": "giggre-admin-gig-simulation/1.0" } : {};
const SPACING_MS = 1100;
let last = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function nominatim(path: string, params: Record<string, string>): Promise<any> {
  const wait = last + SPACING_MS - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  // A lookup that hangs must not freeze Generate.
  const res = await fetch(`${NOMINATIM}/${path}?${new URLSearchParams({ format: "jsonv2", "accept-language": "en", ...params })}`, { headers: SERVER_HEADERS, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`OpenStreetMap lookup failed (HTTP ${res.status}).`);
  return res.json();
}

/** Places named like `q` (e.g. "school") inside a box, up to 50 (OpenStreetMap search). */
export async function osmSearchIn(q: string, b: { south: number; west: number; north: number; east: number }): Promise<{ lat: number; lng: number }[]> {
  const list = await nominatim("search", { q, viewbox: `${b.west},${b.north},${b.east},${b.south}`, bounded: "1", limit: "50" });
  return (Array.isArray(list) ? list : []).map((x: any) => ({ lat: Number(x.lat), lng: Number(x.lon) })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
}

/** Map search box on the test map (no Google key): up to 5 places in the country. */
export async function osmSearchPlaces(q: string, country: GenCountry): Promise<{ label: string; lat: number; lng: number; bounds: { south: number; west: number; north: number; east: number } | null }[]> {
  const list = await nominatim("search", { q, countrycodes: "ph,us", limit: "6" });
  const rows = (Array.isArray(list) ? list : []).filter((x: any) => x?.addresstype !== "country");
  // The selected country's matches first.
  const own = country === "PH" ? "Philippines" : "United States";
  rows.sort((a: any, b: any) => Number(!String(a.display_name).endsWith(own)) - Number(!String(b.display_name).endsWith(own)));
  return rows.map((x: any) => {
    const bb = Array.isArray(x.boundingbox) ? x.boundingbox.map(Number) : null;
    return { label: String(x.display_name ?? q), lat: Number(x.lat), lng: Number(x.lon), bounds: bb ? { south: bb[0], north: bb[1], west: bb[2], east: bb[3] } : null };
  }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
}

/** A province's / state's bounding box. */
export async function osmAreaBounds(country: GenCountry, name: string) {
  const list = await nominatim("search", { q: name, countrycodes: country.toLowerCase(), limit: "1" });
  const bb = list?.[0]?.boundingbox;
  if (!bb) throw new Error(`Couldn't find ${name} on OpenStreetMap.`);
  const [south, north, west, east] = bb.map(Number);
  return { bounds: { south, west, north, east }, name };
}

/** Nominatim's address → the same `place` keys the places route gives. */
function placeOf(a: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (a?.country) out.country = a.country;
  if (a?.country_code) out.countryCode = String(a.country_code).toUpperCase();
  const region = a?.state ?? a?.region;
  if (region) out.region = region;
  const province = a?.province ?? a?.county ?? a?.state_district;
  if (province) out.province = province;
  const city = a?.city ?? a?.town ?? a?.municipality ?? a?.village;
  if (city) out.city = city;
  if (a?.postcode) out.postcode = a.postcode;
  return out;
}

/**
 * Street addresses at the points (null where there's none), one lookup per
 * point. `onEach` reports progress; stops early when `stop()` says so.
 */
export async function osmAddressesAt(
  points: { lat: number; lng: number }[],
  onEach?: (done: number) => void,
  stop?: () => boolean,
): Promise<(GenPlace | null)[]> {
  const out: (GenPlace | null)[] = [];
  for (const pt of points) {
    if (stop?.()) break;
    const r = await nominatim("reverse", { lat: String(pt.lat), lon: String(pt.lng), zoom: "18", addressdetails: "1" }).catch(() => null);
    const a = r?.address;
    const street = a?.road ?? a?.pedestrian ?? a?.residential;
    // Like the Google route: a street address, not too far from the point asked about.
    if (!r || r.error || !street || distanceM(pt, { lat: Number(r.lat), lng: Number(r.lon) }) > 1000) { out.push(null); onEach?.(out.length); continue; }
    const address = [a.house_number ? `${a.house_number} ${street}` : street, a.suburb ?? a.neighbourhood ?? a.quarter, a.city ?? a.town ?? a.municipality ?? a.village, a.state ?? a.region, a.country]
      .filter(Boolean).join(", ");
    out.push({ address, lat: Number(r.lat), lng: Number(r.lon), place: placeOf(a) });
    onEach?.(out.length);
  }
  return out;
}

// ── Every street in a drawn area at once (Overpass) ───────────────────────────
// One request instead of one lookup per spot: the streets inside the area,
// with a spot every few metres along each. Their town / province come from
// one lookup at the area's middle.

const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const ROADS = "^(residential|living_street|unclassified|tertiary|secondary|primary|service|pedestrian)$";

/** Street spots inside the polygon, as places (address + area names), in random order. */
/** One Overpass query (JSON), trying the next server when one is busy; gives up after `timeoutMs` in all. */
export async function overpass(q: string, timeoutMs = 50_000): Promise<any> {
  let lastErr = "";
  const deadline = Date.now() + timeoutMs;
  for (const url of OVERPASS) {
    const left = deadline - Date.now();
    if (left < 2_000) break;
    try {
      const res = await fetch(url, { method: "POST", headers: SERVER_HEADERS, body: new URLSearchParams({ data: q }), signal: AbortSignal.timeout(left) });
      // A busy server can answer with an error page (XML / HTML) instead of
      // JSON, even with HTTP 200: then the next server is tried.
      const text = await res.text();
      if (res.ok) {
        try { return JSON.parse(text); } catch { lastErr = "server busy"; continue; }
      }
      lastErr = `HTTP ${res.status}`;
    } catch (e: any) { lastErr = e?.message ?? "failed"; }
  }
  throw new Error(`OpenStreetMap lookup failed (${lastErr || "timed out"}).`);
}

export async function osmStreetPlaces(poly: { lat: number; lng: number }[]): Promise<GenPlace[]> {
  const ring = poly.length > 64 ? poly.filter((_, i) => i % Math.ceil(poly.length / 64) === 0) : poly;
  const q = `[out:json][timeout:40];way["highway"~"${ROADS}"](poly:"${ring.map((p) => `${p.lat.toFixed(6)} ${p.lng.toFixed(6)}`).join(" ")}");out geom;`;
  const data = await overpass(q);

  // Town, province, country: one lookup at the middle of the area.
  const mid = { lat: poly.reduce((a, p) => a + p.lat, 0) / poly.length, lng: poly.reduce((a, p) => a + p.lng, 0) / poly.length };
  const r = await nominatim("reverse", { lat: String(mid.lat), lon: String(mid.lng), zoom: "14", addressdetails: "1" }).catch(() => null);
  const a = r?.address ?? {};
  const place = placeOf(a);
  const tail = [a.suburb ?? a.neighbourhood ?? a.quarter, a.city ?? a.town ?? a.municipality ?? a.village, a.state ?? a.region, a.country].filter(Boolean);

  const ways: { name?: string; pts: { lat: number; lng: number }[] }[] = (data?.elements ?? []).map((w: any) => ({
    name: w?.tags?.name,
    pts: (w?.geometry ?? []).map((g: any) => ({ lat: Number(g.lat), lng: Number(g.lon) })).filter((p: any) => Number.isFinite(p.lat) && Number.isFinite(p.lng)),
  }));
  const named = ways.filter((w) => w.name);
  /** A street name for a spot: its own, else the nearest named street within 400 m. */
  const nameAt = (w: { name?: string }, p: { lat: number; lng: number }) => {
    if (w.name) return w.name;
    let best = "", bestD = 400;
    for (const n of named) for (const q of n.pts) { const d = distanceM(p, q); if (d < bestD) { bestD = d; best = n.name!; } }
    return best;
  };
  const out: GenPlace[] = [];
  for (const w of ways) {
    // A spot every ~40 m along the street (Overpass gives the street's corners).
    for (let i = 0; i < w.pts.length; i++) {
      const p = w.pts[i], next = w.pts[i + 1];
      const steps = next ? Math.max(1, Math.floor(distanceM(p, next) / 40)) : 1;
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        const pt = next ? { lat: p.lat + (next.lat - p.lat) * t, lng: p.lng + (next.lng - p.lng) * t } : p;
        const street = nameAt(w, pt);
        out.push({ address: [street || "Residential street", ...tail].join(", "), lat: pt.lat, lng: pt.lng, place });
      }
    }
  }
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
