// Real places for generated gigs (Bulk Open Gigs → Generate gigs).
//
//   POST { centers: [{lat, lng}], site: "home" | "shop" | "office" | "venue", want }
//     → { places: [{ address, lat, lng, place }] }
//   POST { area: { country: "PH" | "US", name } }
//     → { bounds: { south, west, north, east }, name }   (a province / state:
//       its bounding box, and the name Google uses for it)
//   POST { points: [{lat, lng}] }
//     → { places: [{ address, lat, lng, place } | null] }   (same order)
//
// `points` (random spots the page picked inside the area, 500 m apart) are
// turned into real street addresses with Google reverse geocoding; a point in
// water or with no address nearby gives null. The page then keeps the ones
// that really are in the chosen area.
//
// Google Places Nearby Search around the host's own gig locations, for the
// kind of site the work happens at (homes for cleaning and repairs, shops
// for delivery pick-ups, offices for admin work, venues for events). Every
// result is a real, mappable place, so each generated gig gets its own real
// address instead of all of a host's gigs sharing the same few spots.
// `place` (city / province / country…) comes from Google too, so posting
// needs no extra map lookup.
import { NextRequest, NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { distanceM } from "@/lib/genGigs";
import { SYSTEM_ACTOR, isSystemCall } from "@/app/api/admin/bulk-gigs/simulations/system";

export const maxDuration = 30;

export type GenSite = "home" | "shop" | "office" | "venue";

export interface GenPlace {
  address: string;
  lat: number;
  lng: number;
  place: Record<string, string>;
}

const SITE_TYPES: Record<GenSite, string[]> = {
  home: ["apartment_building", "apartment_complex", "condominium_complex", "housing_complex"],
  shop: ["supermarket", "store", "shopping_mall", "convenience_store", "hardware_store"],
  office: ["corporate_office", "coworking_space"],
  venue: ["event_venue", "banquet_hall", "wedding_venue"],
};
/** How far from the host's own locations a gig may be. */
export const MAX_DISTANCE_M = 10_000;
/** Each search covers a small circle, so results spread over the whole area instead of piling up in its middle. */
const SEARCH_RADIUS_M = 3000;
/** Google returns at most 20 places per search; searches at random points in the area give more. */
const MAX_SEARCHES = 8;
const PLUS_CODE = /^[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{0,3}[,\s]*/i;

async function authorize(req: NextRequest) {
  // The gig simulation runner comes as System (simulations/system.ts).
  if (isSystemCall(req)) return { uid: SYSTEM_ACTOR.uid };
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return { error: NextResponse.json({ error: "Unauthenticated" }, { status: 401 }) };
  const decoded = await adminAuth.verifyIdToken(authHeader.split("Bearer ")[1]);
  const admin = (await adminDb.doc(`admins/${decoded.uid}`).get()).data();
  const allowed =
    admin && admin.isActive !== false && admin.isPending !== true &&
    (admin.role === "super_admin" || (Array.isArray(admin.permissions) && admin.permissions.includes("bulk-gigs")));
  if (!allowed) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { uid: decoded.uid };
}

/** Google address components → the gig `place` map the app uses. */
function placeFrom(components: any[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of Array.isArray(components) ? components : []) {
    const types: string[] = Array.isArray(c?.types) ? c.types : [];
    // Places API: longText / shortText; Geocoding API: long_name / short_name.
    const long = String(c?.longText ?? c?.long_name ?? "").trim();
    const short = String(c?.shortText ?? c?.short_name ?? "").trim();
    if (!long) continue;
    if (types.includes("country")) { out.country = long; if (short) out.countryCode = short.toUpperCase(); }
    else if (types.includes("administrative_area_level_1")) out.region = long;
    else if (types.includes("administrative_area_level_2")) out.province = long;
    else if (types.includes("locality")) out.city = long;
    else if (types.includes("postal_code")) out.postcode = long;
  }
  return out;
}

/** A point up to `maxM` metres from (lat, lng) in a random direction. */
function jitter(lat: number, lng: number, maxM: number) {
  const d = Math.sqrt(Math.random()) * maxM;
  const a = Math.random() * 2 * Math.PI;
  return {
    lat: lat + (d * Math.cos(a)) / 111_320,
    lng: lng + (d * Math.sin(a)) / (111_320 * Math.cos((lat * Math.PI) / 180)),
  };
}

async function searchNearby(key: string, center: { lat: number; lng: number }, radius: number, types: string[]): Promise<GenPlace[]> {
  const res = await fetch("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "places.formattedAddress,places.location,places.addressComponents",
    },
    body: JSON.stringify({
      includedTypes: types,
      maxResultCount: 20,
      // Nearest to the (random) search point first, so each search adds new places.
      rankPreference: "DISTANCE",
      languageCode: "en",
      locationRestriction: { circle: { center: { latitude: center.lat, longitude: center.lng }, radius } },
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Places search failed (HTTP ${res.status}).`);
  const data = await res.json();
  return (Array.isArray(data?.places) ? data.places : []).flatMap((p: any) => {
    const lat = Number(p?.location?.latitude), lng = Number(p?.location?.longitude);
    const address = String(p?.formattedAddress ?? "").replace(PLUS_CODE, "").trim();
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !address) return [];
    return [{ address, lat, lng, place: placeFrom(p?.addressComponents) }];
  });
}

/** Points per `points` request. */
const MAX_POINTS = 60;
/** How far the address found may be from the point asked about (rural roads can be far apart). */
const MAX_SNAP_M = 1000;
const ADDRESS_TYPES = "street_address|premise|subpremise|establishment|point_of_interest|route";

/** The real address at a point, or null (water, fields, nothing within MAX_SNAP_M). */
async function reverseGeocode(key: string, pt: { lat: number; lng: number }): Promise<GenPlace | null> {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${pt.lat},${pt.lng}&result_type=${encodeURIComponent(ADDRESS_TYPES)}&language=en&key=${encodeURIComponent(key)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Reverse geocoding failed (HTTP ${res.status}).`);
  const data = await res.json();
  for (const r of Array.isArray(data?.results) ? data.results : []) {
    const lat = Number(r?.geometry?.location?.lat), lng = Number(r?.geometry?.location?.lng);
    const address = String(r?.formatted_address ?? "").replace(PLUS_CODE, "").trim();
    // Street-level only ("308 P. Guevarra St, San Juan City, Metro Manila, Philippines"), not just a town.
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || address.split(",").length < 4 || /^(unnamed )?road\s*,/i.test(address)) continue;
    if (distanceM(pt, { lat, lng }) > MAX_SNAP_M) continue;
    return { address, lat, lng, place: placeFrom(r?.address_components) };
  }
  return null;
}

/** Runs `fn` over `items`, at most `limit` at a time, keeping the order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]);
  }));
  return out;
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authorize(req);
    if ("error" in auth) return auth.error;
    const key = process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!key) return NextResponse.json({ error: "No Google Maps key is configured." }, { status: 500 });

    const body = await req.json().catch(() => null);
    if (body?.area) {
      const country = body.area.country === "US" ? "US" : body.area.country === "PH" ? "PH" : null;
      const name = typeof body.area.name === "string" ? body.area.name.trim().slice(0, 80) : "";
      if (!country || !name) return NextResponse.json({ error: "Choose a country and an area." }, { status: 400 });
      const q = `${name}, ${country === "PH" ? "Philippines" : "USA"}`;
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&components=country:${country}&language=en&key=${encodeURIComponent(key)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const data = await res.json().catch(() => null);
      const r = (Array.isArray(data?.results) ? data.results : [])
        .find((x: any) => (x?.types ?? []).some((t: string) => t.startsWith("administrative_area_level_") || t === "locality"));
      const box = r?.geometry?.bounds ?? r?.geometry?.viewport;
      if (!box) return NextResponse.json({ error: `Couldn't find ${name} on the map.` }, { status: 404 });
      const own = (r.address_components ?? []).find((c: any) => (c?.types ?? []).some((t: string) => t.startsWith("administrative_area_level_")));
      return NextResponse.json({
        ok: true,
        bounds: { south: box.southwest.lat, west: box.southwest.lng, north: box.northeast.lat, east: box.northeast.lng },
        name: String(own?.long_name ?? name),
      });
    }
    // Map search box: any place (city, barangay, street, landmark) in the
    // Philippines or the US, the selected country's matches first. With a
    // country filter Google answers "the whole country" when nothing matches,
    // so country-only answers are dropped.
    if (typeof body?.search === "string") {
      const first = body.country === "US" ? "US" : "PH";
      const q = body.search.trim().slice(0, 120);
      if (!q) return NextResponse.json({ ok: true, results: [] });
      const lookup = async (country: "PH" | "US") => {
        const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&components=country:${country}&language=en&key=${encodeURIComponent(key)}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = await res.json().catch(() => null);
        if (data?.status && data.status !== "OK" && data.status !== "ZERO_RESULTS") throw new Error(`Map search failed (${data.status}).`);
        return (Array.isArray(data?.results) ? data.results : [])
          .filter((r: any) => !(r?.types ?? []).includes("country"))
          .map((r: any) => {
            const box = r?.geometry?.viewport ?? r?.geometry?.bounds;
            const loc = r?.geometry?.location;
            return {
              label: String(r?.formatted_address ?? q),
              lat: Number(loc?.lat), lng: Number(loc?.lng),
              bounds: box ? { south: box.southwest.lat, west: box.southwest.lng, north: box.northeast.lat, east: box.northeast.lng } : null,
            };
          })
          .filter((r: any) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
      };
      const [a, b] = await Promise.all([lookup(first), lookup(first === "PH" ? "US" : "PH")]);
      return NextResponse.json({ ok: true, results: [...a, ...b].slice(0, 6) });
    }
    if (Array.isArray(body?.points)) {
      const points = (body.points as any[]).slice(0, MAX_POINTS).map((c) => ({ lat: Number(c?.lat), lng: Number(c?.lng) }));
      const places = await mapLimit(points, 12, (pt) =>
        Number.isFinite(pt.lat) && Number.isFinite(pt.lng) && Math.abs(pt.lat) <= 90 && Math.abs(pt.lng) <= 180
          ? reverseGeocode(key, pt).catch(() => null) : Promise.resolve(null));
      return NextResponse.json({ ok: true, places });
    }
    const site = body?.site as GenSite;
    if (!SITE_TYPES[site]) return NextResponse.json({ error: "Unknown site." }, { status: 400 });
    const centers = (Array.isArray(body?.centers) ? body.centers : [])
      .map((c: any) => ({ lat: Number(c?.lat), lng: Number(c?.lng) }))
      .filter((c: { lat: number; lng: number }) => Number.isFinite(c.lat) && Number.isFinite(c.lng) && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180)
      .slice(0, 5);
    if (!centers.length) return NextResponse.json({ error: "No location to search around." }, { status: 400 });
    const want = Math.min(200, Math.max(1, Math.round(Number(body?.want) || 1)));

    // Small searches at random points up to 10 km from the host's own
    // locations (the page then keeps places at least 500 m apart, so it asks
    // for a few times more than it needs). Only places within 10 km of one of
    // the host's locations are kept.
    const found = new Map<string, GenPlace>();
    const searches = Math.min(MAX_SEARCHES, 2 + Math.ceil(want / 10));
    for (let i = 0; i < searches && found.size < want * 3; i++) {
      const base = centers[i % centers.length];
      const center = jitter(base.lat, base.lng, MAX_DISTANCE_M - SEARCH_RADIUS_M);
      for (const p of await searchNearby(key, center, SEARCH_RADIUS_M, SITE_TYPES[site])) {
        const k = p.address.toLowerCase();
        if (!found.has(k) && centers.some((c: { lat: number; lng: number }) => distanceM(c, p) <= MAX_DISTANCE_M)) found.set(k, p);
      }
    }
    return NextResponse.json({ ok: true, places: [...found.values()] });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Couldn't find places." }, { status: 500 });
  }
}
