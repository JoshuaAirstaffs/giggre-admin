import { FieldValue, GeoPoint, type DocumentData, type DocumentReference, type Transaction } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";

// Gig location privacy — mirrors giggre_app's
// lib/core/services/gig_location_privacy.dart and the website's
// src/lib/gig-location-privacy.ts. Keep the maths identical.
//
// Public gig docs only hold a ~1 km location and the area name; the exact
// pin, full address and drop-off live in {gig}/private/location. Admin
// tools read the exact values (overlayExact / withExactGigs) and write
// through splitGigLocation so new and edited gigs stay private.

const AREA_KEYS = new Set(["city", "province", "state", "region", "county", "country", "countryCode"]);
const EXACT_FIELDS = ["location", "address", "place", "dropoffLocation", "dropoffAddress", "dropoffPlace"] as const;
const PLACEHOLDERS = new Set(["gps location ready", "selected location", "could not get address", "location ready", "detecting location..."]);
const PLUS = /^[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{0,3}[,\s]*/i;

const roundHalfAway = (x: number) => Math.sign(x) * Math.round(Math.abs(x));

export function approxPoint(lat: number, lng: number, seed: string): GeoPoint {
  const rLat = roundHalfAway(lat * 100) / 100;
  const rLng = roundHalfAway(lng * 100) / 100;
  let h = 17;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) & 0x7fffffff;
  const dLat = ((h % 1000) / 1000 - 0.5) * 0.006;
  const dLng = ((Math.floor(h / 1000) % 1000) / 1000 - 0.5) * 0.006;
  return new GeoPoint(rLat + dLat, rLng + dLng);
}

function stringMap(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object") return {};
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
}

/** "Makati, Metro Manila" — same as gigAreaLabel in the app. */
export function areaLabel(address: string, place: Record<string, string>): string {
  const city = place.city;
  const upper = place.province ?? place.state ?? place.region ?? place.county;
  const fromPlace = [city, upper && upper !== city ? upper : undefined].filter((v): v is string => !!v);
  if (fromPlace.length) return fromPlace.join(", ");
  const a = (address ?? "").trim().replace(PLUS, "").trim();
  if (!a || PLACEHOLDERS.has(a.toLowerCase())) return "";
  const segs = a.split(",").map((s) => s.trim()).filter(Boolean);
  if (segs.length <= 1) return segs[0] && !/\d/.test(segs[0]) ? segs[0] : "";
  const rest = segs.slice(1).map((s) => s.replace(/\b\d{3,6}\b/g, "").trim()).filter((s) => s && !/^\d/.test(s));
  return rest.length <= 2 ? rest.join(", ") : rest.slice(-2).join(", ");
}

export function splitGigLocation(fields: Record<string, unknown>, gigId: string) {
  const pub: Record<string, unknown> = { ...fields };
  const priv: Record<string, unknown> = {};
  for (const key of EXACT_FIELDS) {
    if (!(key in fields)) continue;
    const v = fields[key];
    priv[key] = v;
    if (v instanceof FieldValue) continue;
    if (v instanceof GeoPoint) pub[key] = approxPoint(v.latitude, v.longitude, key === "location" ? gigId : `${gigId}-dropoff`);
    else if (key === "address" && typeof v === "string") pub[key] = areaLabel(v, stringMap(fields.place));
    else if (key === "dropoffAddress" && typeof v === "string") pub[key] = areaLabel(v, stringMap(fields.dropoffPlace));
    else if (key === "place" || key === "dropoffPlace") pub[key] = Object.fromEntries(Object.entries(stringMap(v)).filter(([k]) => AREA_KEYS.has(k)));
  }
  if (fields.location instanceof GeoPoint) pub.locationPrecision = "approx";
  return { public: pub, private: priv };
}

export const privateLocationRef = (gigRef: DocumentReference) => gigRef.collection("private").doc("location");

/** New gig: public doc + private exact location in one batch. */
export async function createGigWithPrivateLocation(collection: string, fields: Record<string, unknown>) {
  const ref = adminDb.collection(collection).doc();
  const parts = splitGigLocation(fields, ref.id);
  const batch = adminDb.batch();
  batch.set(ref, parts.public);
  batch.set(privateLocationRef(ref), { ...parts.private, hostId: fields.hostId ?? "" });
  await batch.commit();
  return ref;
}

/** Edit inside a transaction: public update + private merge. */
export function updateGigInTransaction(tx: Transaction, ref: DocumentReference, hostId: string, fields: Record<string, unknown>) {
  const parts = splitGigLocation(fields, ref.id);
  tx.update(ref, parts.public);
  if (Object.keys(parts.private).length) tx.set(privateLocationRef(ref), { ...parts.private, hostId }, { merge: true });
}

export function overlayExact(data: DocumentData, exact: DocumentData | undefined | null): DocumentData {
  if (!exact) return data;
  const out: DocumentData = { ...data };
  for (const key of EXACT_FIELDS) if (key in exact) out[key] = exact[key];
  return out;
}

/** Overlays the exact location onto many gigs (getAll in batches of 100). */
export async function withExactGigs<T extends { ref: DocumentReference; data: DocumentData }>(gigs: T[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < gigs.length; i += 100) {
    const chunk = gigs.slice(i, i + 100);
    if (!chunk.length) continue;
    const snaps = await adminDb.getAll(...chunk.map((g) => privateLocationRef(g.ref)));
    chunk.forEach((g, j) => out.push({ ...g, data: overlayExact(g.data, snaps[j].exists ? snaps[j].data() : null) }));
  }
  return out;
}
