"use client";

// The Bulk Open Gigs map: pick the country, draw the area where generated
// gigs go (click to add corners, drag a corner to adjust), and see the
// generated gigs as pins. The Generate panel reads the area (mapArea.tsx).

import { useEffect, useMemo, useRef, useState } from "react";
import { APIProvider, AdvancedMarker, ColorScheme, Map, useMap } from "@vis.gl/react-google-maps";
import { Check, MousePointerClick, Pentagon, Trash2, Undo2, X } from "lucide-react";
import { useTheme } from "@/context/ThemeContext";
import { GEN_COUNTRIES, type GenCountry } from "@/lib/genAreas";
import { polygonKm2, useMapArea, type LatLng } from "./mapArea";
import OsmMap from "./OsmMap";

const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
const MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";

const VIEW: Record<GenCountry, { center: LatLng; zoom: number }> = {
  PH: { center: { lat: 12.6, lng: 122.0 }, zoom: 6 },
  US: { center: { lat: 39.5, lng: -98.35 }, zoom: 4 },
};
const AREA_COLOR = "#2563eb";

/** Moves the map when the country changes. */
function CountryView({ country }: { country: GenCountry }) {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    map.panTo(VIEW[country].center);
    map.setZoom(VIEW[country].zoom);
  }, [map, country]);
  return null;
}

/** Drawing (click to add corners) and the finished, editable area. */
function AreaLayer({ drawing, draft, onAddPoint }: { drawing: boolean; draft: LatLng[]; onAddPoint: (p: LatLng) => void }) {
  const map = useMap();
  const ctx = useMapArea();
  const area = ctx?.area ?? null;
  const setArea = ctx?.setArea;
  const lineRef = useRef<google.maps.Polyline | null>(null);
  const polyRef = useRef<google.maps.Polygon | null>(null);

  // Clicks add corners while drawing.
  useEffect(() => {
    if (!map || !drawing) return;
    map.setOptions({ draggableCursor: "crosshair" });
    const l = map.addListener("click", (e: google.maps.MapMouseEvent) => {
      if (e.latLng) onAddPoint({ lat: e.latLng.lat(), lng: e.latLng.lng() });
    });
    return () => { l.remove(); map.setOptions({ draggableCursor: null }); };
  }, [map, drawing, onAddPoint]);

  // The outline being drawn.
  useEffect(() => {
    if (!map) return;
    if (!lineRef.current) lineRef.current = new google.maps.Polyline({ strokeColor: AREA_COLOR, strokeWeight: 2, clickable: false });
    lineRef.current.setPath(draft);
    lineRef.current.setMap(drawing && draft.length ? map : null);
  }, [map, drawing, draft]);

  // The finished area: corners can be dragged, which updates it.
  useEffect(() => {
    if (!map || !setArea) return;
    polyRef.current?.setMap(null);
    polyRef.current = null;
    if (!area) return;
    const poly = new google.maps.Polygon({
      paths: area, editable: true, clickable: false,
      strokeColor: AREA_COLOR, strokeWeight: 2, fillColor: AREA_COLOR, fillOpacity: 0.12, map,
    });
    polyRef.current = poly;
    const sync = () => setArea(poly.getPath().getArray().map((p) => ({ lat: p.lat(), lng: p.lng() })));
    const path = poly.getPath();
    // A corner dragged ends with one set_at; re-creating the polygon then is fine.
    const ls = [path.addListener("set_at", sync), path.addListener("insert_at", sync)];
    return () => { ls.forEach((l) => l.remove()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, JSON.stringify(area)]);

  useEffect(() => () => { lineRef.current?.setMap(null); polyRef.current?.setMap(null); }, []);
  return null;
}

export default function BulkMap() {
  const { theme } = useTheme();
  const ctx = useMapArea();
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<LatLng[]>([]);
  const addPoint = useRef((p: LatLng) => setDraft((d) => [...d, p])).current;
  const gigs = ctx?.gigs;
  const pins = useMemo(() => (gigs ?? []).filter((g) => g.lat || g.lng), [gigs]);
  if (!ctx) return null;
  const { country, setCountry, area, setArea } = ctx;

  const startDraw = () => { setDraft([]); setDrawing(true); };
  const finish = () => { if (draft.length >= 3) setArea(draft); setDrawing(false); setDraft([]); };
  const cancel = () => { setDrawing(false); setDraft([]); };

  return (
    <div className="bm-wrap">
      <style>{`
        .bm-wrap { position: absolute; inset: 0; }
        .bm-card { position: absolute; z-index: 5; background: var(--bg-surface); border: 1px solid var(--border); border-radius: 12px; box-shadow: 0 6px 24px rgba(0,0,0,.16); }
        .bm-tools { top: 14px; left: 14px; padding: 10px; display: flex; flex-direction: column; gap: 8px; max-width: 300px; }
        .bm-seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
        .bm-seg button { font: inherit; font-size: 12.5px; padding: 6px 12px; border: 0; background: transparent; color: var(--text-secondary); cursor: pointer; }
        .bm-seg button.on { background: var(--blue); color: #fff; }
        .bm-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
        .bm-btn { display: inline-flex; align-items: center; gap: 5px; font: inherit; font-size: 12.5px; padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg-elevated); color: var(--text-primary); cursor: pointer; }
        .bm-btn:disabled { opacity: .5; cursor: default; }
        .bm-btn.primary { background: var(--blue); border-color: var(--blue); color: #fff; }
        .bm-note { font-size: 11.5px; color: var(--text-secondary); line-height: 1.45; margin: 0; }
        .bm-pin { width: 10px; height: 10px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.3); }
        .bm-nokey { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; padding: 24px; color: var(--text-secondary); font-size: 13px; background: var(--bg-elevated); }
      `}</style>

      {API_KEY ? (
        <APIProvider apiKey={API_KEY}>
          <Map
            key={theme}
            mapId={MAP_ID}
            defaultCenter={VIEW.PH.center}
            defaultZoom={VIEW.PH.zoom}
            gestureHandling="greedy"
            disableDefaultUI
            zoomControl
            disableDoubleClickZoom={drawing}
            colorScheme={theme === "dark" ? ColorScheme.DARK : ColorScheme.LIGHT}
            style={{ width: "100%", height: "100%" }}
          >
            <CountryView country={country} />
            <AreaLayer drawing={drawing} draft={draft} onAddPoint={addPoint} />
            {pins.map((g) => (
              <AdvancedMarker key={g.id} position={{ lat: g.lat, lng: g.lng }} title={`${g.title} · ${g.hostName || g.hostEmail}`}>
                <div className="bm-pin" style={{ background: g.lang === "tl" ? "#16a34a" : "#2563eb" }} />
              </AdvancedMarker>
            ))}
          </Map>
        </APIProvider>
      ) : (
        // No Google key (local testing): OpenStreetMap instead, same tools.
        <OsmMap view={VIEW[country]} drawing={drawing} draft={draft} onAddPoint={addPoint} area={area} setArea={setArea} pins={pins} />
      )}

      <div className="bm-card bm-tools">
        <div className="bm-seg" role="group" aria-label="Country">
          {(Object.keys(GEN_COUNTRIES) as GenCountry[]).map((c) => (
            <button key={c} type="button" className={c === country ? "on" : ""}
              onClick={() => { if (c !== country) { setCountry(c); setArea(null); cancel(); } }}>
              {GEN_COUNTRIES[c]}
            </button>
          ))}
        </div>

        {drawing ? (
          <>
            <p className="bm-note"><MousePointerClick size={12} style={{ verticalAlign: -2 }} /> Click on the map to add corners ({draft.length} so far, at least 3).</p>
            <div className="bm-row">
              <button type="button" className="bm-btn primary" disabled={draft.length < 3} onClick={finish}><Check size={13} /> Finish</button>
              <button type="button" className="bm-btn" disabled={!draft.length} onClick={() => setDraft((d) => d.slice(0, -1))}><Undo2 size={13} /> Undo</button>
              <button type="button" className="bm-btn" onClick={cancel}><X size={13} /> Cancel</button>
            </div>
          </>
        ) : (
          <>
            <div className="bm-row">
              <button type="button" className="bm-btn primary" onClick={startDraw}>
                <Pentagon size={13} /> {area ? "Redraw area" : "Draw area"}
              </button>
              {area && <button type="button" className="bm-btn" onClick={() => setArea(null)}><Trash2 size={13} /> Clear</button>}
            </div>
            <p className="bm-note">
              {area
                ? <>Generated gigs go only inside the blue area (~{Math.round(polygonKm2(area)).toLocaleString()} km²). Drag a corner to adjust.</>
                : <>Draw an area to put generated gigs only there. Without one, the province / state in the Generate panel is used.</>}
            </p>
          </>
        )}
        {!API_KEY && <p className="bm-note" style={{ color: "var(--amber, #d97706)" }}>Test map (OpenStreetMap): no Google Maps key here. With the key it's Google Maps.</p>}
        {pins.length > 0 && <p className="bm-note">{pins.length.toLocaleString()} generated gigs on the map.</p>}
      </div>
    </div>
  );
}
