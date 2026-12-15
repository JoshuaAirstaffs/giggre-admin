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
const SPACING_MS = 1100;
let last = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function nominatim(path: string, params: Record<string, string>): Promise<any> {
  const wait = last + SPACING_MS - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  // A lookup that hangs must not freeze Generate.
  const res = await fetch(`${NOMINATIM}/${path}?${new URLSearchParams({ format: "jsonv2", "accept-language": "en", ...params })}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`OpenStreetMap lookup failed (HTTP ${res.status}).`);
  return res.json();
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
