"use client";

// Shared state between the Bulk Open Gigs map and the panels laid over it:
// the country (PH / US), the area drawn on the map (generated gigs go only
// inside it), and the generated gigs (shown as pins on the map).

import { createContext, useContext, useState, type ReactNode } from "react";
import type { GenCountry } from "@/lib/genAreas";
import type { GenGig } from "@/lib/genGigs";

export interface LatLng { lat: number; lng: number }

interface MapAreaValue {
  country: GenCountry;
  setCountry: (c: GenCountry) => void;
  /** The polygon drawn on the map, or null (then a province / state is used). */
  area: LatLng[] | null;
  setArea: (a: LatLng[] | null) => void;
  gigs: GenGig[];
  setGigs: (g: GenGig[]) => void;
}

const Ctx = createContext<MapAreaValue | null>(null);

export function MapAreaProvider({ children }: { children: ReactNode }) {
  const [country, setCountry] = useState<GenCountry>("PH");
  const [area, setArea] = useState<LatLng[] | null>(null);
  const [gigs, setGigs] = useState<GenGig[]>([]);
  return <Ctx.Provider value={{ country, setCountry, area, setArea, gigs, setGigs }}>{children}</Ctx.Provider>;
}

/** Null outside the map page, so the panels still work on their own. */
export const useMapArea = () => useContext(Ctx);

/** Whether a point lies inside a polygon (ray casting). */
export function inPolygon(pt: LatLng, poly: LatLng[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.lat > pt.lat) !== (b.lat > pt.lat) && pt.lng < ((b.lng - a.lng) * (pt.lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
  }
  return inside;
}

/** The polygon's bounding box. */
export function polygonBounds(poly: LatLng[]) {
  return {
    south: Math.min(...poly.map((p) => p.lat)), north: Math.max(...poly.map((p) => p.lat)),
    west: Math.min(...poly.map((p) => p.lng)), east: Math.max(...poly.map((p) => p.lng)),
  };
}

/** Approximate area in km² (good enough to show the admin). */
export function polygonKm2(poly: LatLng[]): number {
  if (poly.length < 3) return 0;
  const lat0 = (poly.reduce((s, p) => s + p.lat, 0) / poly.length) * (Math.PI / 180);
  const xy = poly.map((p) => [p.lng * 111.32 * Math.cos(lat0), p.lat * 110.57]);
  let a = 0;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) a += xy[j][0] * xy[i][1] - xy[i][0] * xy[j][1];
  return Math.abs(a) / 2;
}
