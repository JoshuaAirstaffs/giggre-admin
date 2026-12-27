"use client";

// Search box on the Bulk Open Gigs map: type a place (city, barangay, street,
// landmark) in the Philippines or the US and press Enter: the map goes to the
// best match (still free to drag), and all matches are listed to pick another.
// Google geocoding through api/admin/bulk-gigs/places; OpenStreetMap on the
// test map (no Google key).

import { useEffect, useRef, useState } from "react";
import { Loader2, MapPin, Search, X } from "lucide-react";
import { auth } from "@/lib/firebase";
import { readApiJson } from "@/lib/apiResponse";
import type { GenCountry } from "@/lib/genAreas";
import { osmSearchPlaces } from "./osmFallback";
import type { LatLng } from "./mapArea";

type Place = { label: string; lat: number; lng: number; bounds: { south: number; west: number; north: number; east: number } | null };

const HAS_GOOGLE_KEY = !!process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

async function searchPlaces(q: string, country: GenCountry): Promise<Place[]> {
  if (!HAS_GOOGLE_KEY) return osmSearchPlaces(q, country);
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin/bulk-gigs/places", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ search: q, country }),
  });
  const data = await readApiJson<{ results?: Place[] }>(res);
  if (!res.ok) throw new Error(data.error ?? `Search failed (HTTP ${res.status}).`);
  return data.results ?? [];
}

/** The corners of the place's box (or ~1 km around its point), for the map to fit. */
function cornersOf(p: Place): LatLng[] {
  const b = p.bounds ?? { south: p.lat - 0.005, north: p.lat + 0.005, west: p.lng - 0.005, east: p.lng + 0.005 };
  return [{ lat: b.south, lng: b.west }, { lat: b.south, lng: b.east }, { lat: b.north, lng: b.east }, { lat: b.north, lng: b.west }];
}

export default function MapSearch({ country, onGo }: { country: GenCountry; onGo: (corners: LatLng[]) => void }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Place[] | null>(null);
  const [error, setError] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);

  // A click elsewhere closes the results.
  useEffect(() => {
    if (!results && !error) return;
    const off = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) { setResults(null); setError(""); } };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [results, error]);

  const [picked, setPicked] = useState(-1);
  const go = (p: Place, i: number) => { onGo(cornersOf(p)); setPicked(i); };

  const run = async () => {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true); setError(""); setResults(null);
    try {
      const list = await searchPlaces(text, country);
      if (!list.length) setError("No place found in the Philippines or the US.");
      else {
        go(list[0], 0);
        if (list.length > 1) setResults(list);
      }
    } catch (e: any) {
      setError(e?.message ?? "Search failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bm-search" ref={boxRef}>
      <style>{`
        .bm-search { position: relative; display: inline-flex; align-items: center; gap: 6px; border-right: 1px solid var(--border); padding-right: 10px; }
        .bm-search input { font: inherit; font-size: 12.5px; width: 220px; padding: 5px 8px 5px 26px; border-radius: 7px; border: 1px solid var(--border); background: var(--bg-elevated); color: var(--text-primary); outline: none; }
        .bm-search input:focus { border-color: var(--blue); }
        .bm-search .ic { position: absolute; left: 8px; color: var(--text-secondary); pointer-events: none; }
        .bm-search .clr { position: absolute; right: 16px; background: none; border: 0; padding: 2px; cursor: pointer; color: var(--text-secondary); display: inline-flex; }
        .bm-search-list { position: absolute; top: calc(100% + 10px); left: 0; width: 320px; max-height: 280px; overflow: auto; background: var(--bg-surface); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.2); padding: 4px; white-space: normal; z-index: 10; }
        .bm-search-list button { display: flex; gap: 7px; align-items: flex-start; width: 100%; text-align: left; font: inherit; font-size: 12.5px; padding: 7px 8px; border: 0; border-radius: 7px; background: none; color: var(--text-primary); cursor: pointer; line-height: 1.35; }
        .bm-search-list button:hover { background: var(--bg-elevated); }
        .bm-search-list .err { padding: 7px 8px; font-size: 12px; color: var(--red); }
        @keyframes bm-spin { to { transform: rotate(360deg); } }
        .bm-search .spin { animation: bm-spin 1s linear infinite; }
      `}</style>
      <Search size={13} className="ic" />
      <input
        value={q}
        placeholder="Search a place, press Enter…"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") run(); if (e.key === "Escape") { setResults(null); setError(""); } }}
      />
      {busy ? <Loader2 size={14} className="spin" style={{ color: "var(--text-secondary)" }} />
        : q && <button type="button" className="clr" title="Clear" onClick={() => { setQ(""); setResults(null); setError(""); }}><X size={12} /></button>}
      {(results || error) && (
        <div className="bm-search-list">
          {error && <div className="err">{error}</div>}
          {results && <div style={{ padding: "4px 8px 2px", fontSize: 11, color: "var(--text-secondary)" }}>Matches (click to go to another)</div>}
          {results?.map((p, i) => (
            <button key={i} type="button" onClick={() => go(p, i)} style={i === picked ? { background: "var(--bg-elevated)", fontWeight: 600 } : undefined}><MapPin size={13} style={{ flexShrink: 0, marginTop: 2, color: "var(--blue)" }} />{p.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
