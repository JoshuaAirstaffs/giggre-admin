"use client";

// "Specific area" audience on the Notifications page: search a place or click
// the map, pick a radius, and the circle shows who's included. Users are
// matched by their saved location (users/{uid}.location, ~1 km precision) —
// see app/api/admin/announcements/route.ts.

import { useEffect, useRef, useState } from "react";
import { APIProvider, Map, Marker, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { MapPin, Search } from "lucide-react";
import Button from "@/components/ui/Button";

export type Area = { lat: number; lng: number; radiusKm: number; label: string };

export const RADII_KM = [5, 10, 25, 50, 100];
const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
// Philippines
const DEFAULT_CENTER = { lat: 12.8797, lng: 121.774 };

/** Short place name from a geocoder result: "Cordon, Isabela". */
function placeLabel(r: google.maps.GeocoderResult): string {
  const part = (type: string) => r.address_components.find((c) => c.types.includes(type))?.long_name;
  const city = part("locality") ?? part("administrative_area_level_3") ?? part("sublocality");
  const province = part("administrative_area_level_2") ?? part("administrative_area_level_1");
  const label = [city, province !== city ? province : undefined].filter(Boolean).join(", ");
  return label || r.formatted_address;
}

/** The radius circle, redrawn when the area changes; the map zooms to fit it. */
function RadiusCircle({ area }: { area: Area | null }) {
  const map = useMap();
  const circle = useRef<google.maps.Circle | null>(null);
  useEffect(() => {
    if (!map) return;
    if (!area) {
      circle.current?.setMap(null);
      return;
    }
    if (!circle.current) {
      circle.current = new google.maps.Circle({
        strokeColor: "#2A6EB5", strokeOpacity: 0.9, strokeWeight: 2,
        fillColor: "#2A6EB5", fillOpacity: 0.12, clickable: false,
      });
    }
    circle.current.setOptions({ map, center: { lat: area.lat, lng: area.lng }, radius: area.radiusKm * 1000 });
    const b = circle.current.getBounds();
    if (b) map.fitBounds(b, 24);
  }, [map, area?.lat, area?.lng, area?.radiusKm]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => circle.current?.setMap(null), []);
  return null;
}

function Picker({ area, onChange }: { area: Area | null; onChange: (a: Area | null) => void }) {
  const geocoding = useMapsLibrary("geocoding");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const radiusKm = area?.radiusKm ?? 10;

  const geocode = async (req: google.maps.GeocoderRequest) => {
    if (!geocoding) return null;
    const res = await new geocoding.Geocoder().geocode(req);
    return res.results[0] ?? null;
  };

  const search = async () => {
    const q = query.trim();
    if (!q) return;
    setBusy(true);
    setProblem(null);
    try {
      const r = await geocode({ address: q, region: "ph" });
      if (!r) return setProblem("No place found. Try a city and province, e.g. \"Cordon, Isabela\".");
      const p = r.geometry.location;
      onChange({ lat: p.lat(), lng: p.lng(), radiusKm, label: placeLabel(r) });
    } catch {
      setProblem("Couldn't search right now. Click the map instead.");
    } finally {
      setBusy(false);
    }
  };

  const pickPoint = async (lat: number, lng: number) => {
    setProblem(null);
    // Show the circle right away; the place name follows.
    const fallback = `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
    onChange({ lat, lng, radiusKm, label: fallback });
    try {
      const r = await geocode({ location: { lat, lng } });
      if (r) onChange({ lat, lng, radiusKm, label: placeLabel(r) });
    } catch {
      // Keep the coordinates as the label.
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input
          className="gp-input"
          style={{ flex: "1 1 220px" }}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }}
          placeholder="Search a place, e.g. Cordon, Isabela"
        />
        <Button size="sm" variant="secondary" icon={Search} loading={busy} disabled={!query.trim() || !geocoding} onClick={search}>Find</Button>
        <select
          className="gp-select"
          style={{ width: 120 }}
          value={radiusKm}
          onChange={(e) => area && onChange({ ...area, radiusKm: Number(e.target.value) })}
          disabled={!area}
          aria-label="Radius"
        >
          {RADII_KM.map((r) => <option key={r} value={r}>{r} km</option>)}
        </select>
      </div>
      <div style={{ height: 260, borderRadius: 10, overflow: "hidden", border: "1px solid var(--border)" }}>
        <Map
          defaultCenter={DEFAULT_CENTER}
          defaultZoom={5}
          gestureHandling="greedy"
          disableDefaultUI
          zoomControl
          clickableIcons={false}
          onClick={(e) => { const p = e.detail.latLng; if (p) pickPoint(p.lat, p.lng); }}
        >
          {area && <Marker position={{ lat: area.lat, lng: area.lng }} />}
          <RadiusCircle area={area} />
        </Map>
      </div>
      <div className="an-sub" style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <MapPin size={12} />
        {area ? <>Within <b style={{ color: "var(--text-primary)" }}>{area.radiusKm} km</b> of <b style={{ color: "var(--text-primary)" }}>{area.label}</b> · click the map to move it</> : "Search a place or click the map to set the center."}
      </div>
      {problem && <div className="gp-error">{problem}</div>}
      <div className="an-sub">
        Matched by the location users last saved in the app (about 1 km accurate). Users with no saved location aren&apos;t included.
      </div>
    </div>
  );
}

export default function AreaPicker(props: { area: Area | null; onChange: (a: Area | null) => void }) {
  if (!API_KEY) return <div className="gp-error">The Google Maps key isn&apos;t set (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY).</div>;
  return (
    <APIProvider apiKey={API_KEY}>
      <Picker {...props} />
    </APIProvider>
  );
}
