"use client";

// OpenStreetMap version of the Bulk Open Gigs map (Leaflet), used when there's
// no Google Maps key (local testing). Same behaviour as the Google map in
// BulkMap.tsx: click to add corners while drawing, drag a corner of the
// finished area to adjust it, generated gigs as pins.

import { useEffect, useRef, useState } from "react";
import type { GenGig } from "@/lib/genGigs";
import type { LatLng } from "./mapArea";
import { loadLeaflet } from "./osmFallback";

const AREA_COLOR = "#2563eb";

interface Props {
  view: { center: LatLng; zoom: number };
  drawing: boolean;
  draft: LatLng[];
  onAddPoint: (p: LatLng) => void;
  area: LatLng[] | null;
  setArea: (a: LatLng[] | null) => void;
  pins: GenGig[];
}

export default function OsmMap({ view, drawing, draft, onAddPoint, area, setArea, pins }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [L, setL] = useState<any>(null);
  const [error, setError] = useState("");
  const mapRef = useRef<any>(null);
  const layers = useRef<{ draft?: any; area?: any; pins?: any }>({});
  const addRef = useRef(onAddPoint);
  addRef.current = onAddPoint;
  const drawingRef = useRef(drawing);
  drawingRef.current = drawing;

  // Load Leaflet and make the map once.
  useEffect(() => {
    let gone = false;
    loadLeaflet().then((lib) => {
      if (gone || !box.current || mapRef.current) return;
      const map = lib.map(box.current, { zoomControl: true, doubleClickZoom: true }).setView([view.center.lat, view.center.lng], view.zoom);
      lib.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19, attribution: "&copy; OpenStreetMap contributors",
      }).addTo(map);
      map.on("click", (e: any) => { if (drawingRef.current) addRef.current({ lat: e.latlng.lat, lng: e.latlng.lng }); });
      mapRef.current = map;
      setL(lib);
    }).catch((e) => setError(e.message));
    return () => { gone = true; mapRef.current?.remove(); mapRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Country changes move the map.
  useEffect(() => { mapRef.current?.setView([view.center.lat, view.center.lng], view.zoom); }, [L, view.center.lat, view.center.lng, view.zoom]);

  // Crosshair and no double-click zoom while drawing.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getContainer().style.cursor = drawing ? "crosshair" : "";
    if (drawing) map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();
  }, [L, drawing]);

  // The outline being drawn.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.draft?.remove();
    layers.current.draft = drawing && draft.length
      ? L.layerGroup([
          L.polyline(draft.map((p) => [p.lat, p.lng]), { color: AREA_COLOR, weight: 2 }),
          ...draft.map((p) => L.circleMarker([p.lat, p.lng], { radius: 4, color: AREA_COLOR, fillOpacity: 1 })),
        ]).addTo(map)
      : undefined;
  }, [L, drawing, draft]);

  // The finished area, with a draggable handle on each corner.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.area?.remove();
    layers.current.area = undefined;
    if (!area) return;
    const poly = L.polygon(area.map((p) => [p.lat, p.lng]), { color: AREA_COLOR, weight: 2, fillOpacity: 0.12, interactive: false });
    const handle = L.divIcon({ className: "", html: `<div style="width:12px;height:12px;border-radius:50%;background:#fff;border:2px solid ${AREA_COLOR}"></div>`, iconSize: [12, 12], iconAnchor: [6, 6] });
    const corners = area.map((p, i) => {
      const m = L.marker([p.lat, p.lng], { draggable: true, icon: handle });
      m.on("drag", () => { const ll = poly.getLatLngs()[0]; ll[i] = m.getLatLng(); poly.setLatLngs(ll); });
      m.on("dragend", () => {
        const next = [...area];
        next[i] = { lat: m.getLatLng().lat, lng: m.getLatLng().lng };
        setArea(next);
      });
      return m;
    });
    layers.current.area = L.layerGroup([poly, ...corners]).addTo(map);
  }, [L, JSON.stringify(area)]); // eslint-disable-line react-hooks/exhaustive-deps

  // Generated gigs.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.pins?.remove();
    layers.current.pins = L.layerGroup(pins.map((g) =>
      L.circleMarker([g.lat, g.lng], { radius: 5, weight: 2, color: "#fff", fillColor: g.lang === "tl" ? "#16a34a" : "#2563eb", fillOpacity: 1 })
        .bindTooltip(`${g.title} · ${g.hostName || g.hostEmail}`),
    )).addTo(map);
  }, [L, pins]);

  return (
    <>
      <div ref={box} style={{ position: "absolute", inset: 0, zIndex: 0 }} />
      {error && <div className="bm-nokey">{error}</div>}
    </>
  );
}
