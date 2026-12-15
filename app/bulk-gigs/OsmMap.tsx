"use client";

// OpenStreetMap version of the Bulk Open Gigs map (Leaflet), used when there's
// no Google Maps key (local testing). Same behaviour as the Google map in
// BulkMap.tsx: click to add corners while drawing, drag a corner of the
// finished area to adjust it, generated gigs as pins.

import { useEffect, useRef, useState } from "react";
import { MAX_HANDLES, PIN_LOOK, panelCover, pinSvg, pinText, type MapPin, type CircleDraft, type DrawMode, type LatLng } from "./mapArea";
import { loadLeaflet } from "./osmFallback";

const AREA_COLOR = "#2563eb";

interface Props {
  view: { center: LatLng; zoom: number };
  /** Goes up each time the map should move to `view`. */
  jump: number;
  drawing: boolean;
  mode: DrawMode;
  draft: LatLng[];
  circle: CircleDraft | null;
  onCircle: (phase: "start" | "move" | "end", p: LatLng) => void;
  onAddPoint: (p: LatLng) => void;
  area: LatLng[] | null;
  setArea: (a: LatLng[] | null) => void;
  pins: MapPin[];
  users: { id: string; name: string; email: string; lat: number; lng: number }[];
  userColor: string;
  focus: string | null;
  onPick: (id: string) => void;
}

export default function OsmMap({ view, jump, drawing, mode, draft, onAddPoint, circle, onCircle, area, setArea, pins, users, userColor, focus, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [L, setL] = useState<any>(null);
  const [error, setError] = useState("");
  const mapRef = useRef<any>(null);
  const layers = useRef<{ draft?: any; area?: any; pins?: any; circle?: any; users?: any }>({});
  const markers = useRef<Map<string, any>>(new Map());
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const circleRef = useRef(onCircle);
  circleRef.current = onCircle;
  const modeRef = useRef(mode);
  modeRef.current = mode;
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
      map.on("click", (e: any) => { if (drawingRef.current && modeRef.current === "corners") addRef.current({ lat: e.latlng.lat, lng: e.latlng.lng }); });
      // Circle: press for the centre, drag for the size, release to finish.
      let down = false;
      const at = (e: any) => ({ lat: e.latlng.lat, lng: e.latlng.lng });
      map.on("mousedown", (e: any) => { if (drawingRef.current && modeRef.current === "circle") { down = true; circleRef.current("start", at(e)); } });
      map.on("mousemove", (e: any) => { if (down) circleRef.current("move", at(e)); });
      map.on("mouseup", (e: any) => { if (down) { down = false; circleRef.current("end", at(e)); } });
      mapRef.current = map;
      setL(lib);
    }).catch((e) => setError(e.message));
    return () => { gone = true; mapRef.current?.remove(); mapRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Country changes move the map.
  useEffect(() => { if (jump) mapRef.current?.setView([view.center.lat, view.center.lng], view.zoom); }, [L, jump]); // eslint-disable-line react-hooks/exhaustive-deps

  // Crosshair and no double-click zoom while drawing.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getContainer().style.cursor = drawing ? "crosshair" : "";
    if (drawing) map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();
    // The map mustn't pan while a circle is dragged out.
    if (drawing && mode === "circle") map.dragging.disable(); else map.dragging.enable();
  }, [L, drawing, mode]);

  // The circle being dragged out.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.circle?.remove();
    layers.current.circle = drawing && circle && circle.radiusM > 0
      ? L.circle([circle.center.lat, circle.center.lng], { radius: circle.radiusM, color: AREA_COLOR, weight: 2, fillOpacity: 0.12, interactive: false }).addTo(map)
      : undefined;
  }, [L, drawing, circle]);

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
    const corners = area.length > MAX_HANDLES ? [] : area.map((p, i) => {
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

  // Online users (under the gig pins).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.users?.remove();
    layers.current.users = L.layerGroup(users.map((u) =>
      L.circleMarker([u.lat, u.lng], { radius: 4, weight: 1, color: "#fff", fillColor: userColor, fillOpacity: 0.9 })
        .bindTooltip(`Online: ${u.name || u.email}`),
    )).addTo(map);
    layers.current.pins?.bringToFront?.();
  }, [L, users, userColor]);

  // Generated gigs.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.pins?.remove();
    markers.current = new Map();
    layers.current.pins = L.layerGroup(pins.map((g) => {
      const big = g.id === focus;
      const m = L.marker([g.lat, g.lng], {
        icon: L.divIcon({ className: "", html: `<div class="${[big ? "bm-focus" : "", g.flash ? `bm-glow-${g.flash}` : ""].join(" ")}">${pinSvg(g.flash === "gone" ? "#dc2626" : PIN_LOOK[g.state].color, big)}</div>`, iconSize: big ? [34, 46] : [22, 30], iconAnchor: big ? [17, 46] : [11, 30], tooltipAnchor: [0, big ? -40 : -26] }),
        zIndexOffset: big ? 1000 : g.state === "posted" ? 100 : 0,
      }).bindTooltip(pinText(g).replace(/\n/g, "<br>"), { direction: "top" });
      m.on("click", () => pickRef.current(g.id));
      markers.current.set(g.id, m);
      return m;
    })).addTo(map);
    if (focus) markers.current.get(focus)?.openTooltip();
  }, [L, pins, focus]);

  // A picked gig comes into view, beside the settings panel when it's open.
  useEffect(() => {
    const map = mapRef.current;
    const p = pins.find((x) => x.id === focus);
    if (!map || !p) return;
    map.setView([p.lat, p.lng], Math.max(map.getZoom(), 15), { animate: true });
    const cover = panelCover();
    if (cover) map.panBy([cover / 2, 0], { animate: true });
  }, [L, focus]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div ref={box} style={{ position: "absolute", inset: 0, zIndex: 0 }} />
      {error && <div className="bm-nokey">{error}</div>}
    </>
  );
}
