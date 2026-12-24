"use client";

// OpenStreetMap version of the Bulk Open Gigs map (Leaflet), used when there's
// no Google Maps key (local testing). Same behaviour as the Google map in
// BulkMap.tsx: click to add corners while drawing, drag a corner of the
// finished area to adjust it, generated gigs as pins.

import { useEffect, useRef, useState } from "react";
import { GIG_AREA_COLOR, HIRE_AREA_COLOR, hireLook, hireState, PIN_LOOK, hireSvg, type HirePin, type SimArea, panelCover, pinSvg, pinText, workerSvg, type MapPin, type CircleDraft, type DrawMode, type LatLng } from "./mapArea";
import { loadLeaflet } from "./osmFallback";


/** Tooltip text as text, never HTML (names, titles and addresses come from users); line breaks kept. */
const textEl = (t: string) => Object.assign(document.createElement("div"), { textContent: t, style: "white-space: pre-line" });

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
  /** Saved areas (dashed): gig simulations orange, Post to Hire blue; `skipAreas` are the open ones, drawn as `area`. */
  simAreas: SimArea[];
  skipAreas: (string | null)[];
  /** The colour of the area being drawn / used. */
  areaColor: string;
  /** A simulation's area clicked. */
  onPickArea: (a: SimArea) => void;
  users: { id: string; name: string; email: string; lat: number; lng: number }[];
  /** Post to Hire posts (generated or posted). */
  hirePins?: HirePin[];
  /** A saved Post to Hire clicked: opens the post panel. */
  onPickHire?: (postId: string) => void;
  userColor: string;
  focus: string | null;
  /** An area to bring into view (a card just opened); n changes each time. */
  fit?: { area: LatLng[]; n: number } | null;
  onPick: (id: string) => void;
  /** A gig being moved: a draggable pin; `onMoved` gets where it was dropped. */
  moving: { id: string; lat: number; lng: number } | null;
  onMoved: (p: LatLng) => void;
  moveColor: string;
}

export default function OsmMap({ view, jump, fit, drawing, mode, draft, onAddPoint, circle, onCircle, area, setArea, pins, simAreas, skipAreas, onPickArea, areaColor, users, userColor, hirePins, onPickHire, focus, onPick, moving, onMoved, moveColor }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [L, setL] = useState<any>(null);
  const [error, setError] = useState("");
  const mapRef = useRef<any>(null);
  const layers = useRef<{ draft?: any; area?: any; pins?: any; circle?: any; users?: any; hire?: any; sims?: any; move?: any }>({});
  const movedRef = useRef(onMoved);
  movedRef.current = onMoved;
  const markers = useRef<Map<string, any>>(new Map());
  const pickSimRef = useRef(onPickArea);
  pickSimRef.current = onPickArea;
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
      const map = lib.map(box.current, { zoomControl: false, doubleClickZoom: true }).setView([view.center.lat, view.center.lng], view.zoom);
      // Zoom buttons bottom right (top left has the simulations button).
      lib.control.zoom({ position: "bottomright" }).addTo(map);
      // The map's box changes size (e.g. the main sidebar collapsing): redraw the tiles.
      const ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(box.current);
      map.on("unload", () => ro.disconnect());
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

  // A card opened: show its whole area.
  useEffect(() => {
    if (!L || !fit || fit.area.length < 3) return;
    mapRef.current?.fitBounds(fit.area.map((p) => [p.lat, p.lng]), { paddingTopLeft: [40, 40], paddingBottomRight: [40 + panelCover(), 40] });
  }, [L, fit?.n]); // eslint-disable-line react-hooks/exhaustive-deps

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
      ? L.circle([circle.center.lat, circle.center.lng], { radius: circle.radiusM, color: areaColor, weight: 2, fillOpacity: 0.12, interactive: false }).addTo(map)
      : undefined;
  }, [L, drawing, circle, areaColor]);

  // The outline being drawn.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.draft?.remove();
    layers.current.draft = drawing && draft.length
      ? L.layerGroup([
          L.polyline(draft.map((p) => [p.lat, p.lng]), { color: areaColor, weight: 2 }),
          ...draft.map((p) => L.circleMarker([p.lat, p.lng], { radius: 4, color: areaColor, fillOpacity: 1 })),
        ]).addTo(map)
      : undefined;
  }, [L, drawing, draft, areaColor]);

  // The finished area: just its outline (no corner dots).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.area?.remove();
    layers.current.area = area
      ? L.polygon(area.map((p) => [p.lat, p.lng]), { color: areaColor, weight: 2, fillOpacity: 0.12, interactive: false }).addTo(map)
      : undefined;
  }, [L, JSON.stringify(area), areaColor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Saved simulations' areas: dashed outlines, the name on hover. While
  // drawing they let clicks through, so a new area can go over them.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.sims?.remove();
    layers.current.sims = L.layerGroup(simAreas.filter((a) => !skipAreas.includes(a.id) && a.area.length >= 3).map((a) => {
      const poly = L.polygon(a.area.map((p) => [p.lat, p.lng]), { color: a.kind === "hire" ? HIRE_AREA_COLOR : GIG_AREA_COLOR, weight: 2, dashArray: "6 6", fillOpacity: 0.06, interactive: !drawing });
      return drawing ? poly : poly.bindTooltip(textEl(a.name), { sticky: true, direction: "top" }).on("click", () => pickSimRef.current(a));
    })).addTo(map);
  }, [L, simAreas, skipAreas.join(), drawing]); // eslint-disable-line react-hooks/exhaustive-deps

  // Online users (under the gig pins).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.users?.remove();
    layers.current.users = L.layerGroup(users.map((u) =>
      L.marker([u.lat, u.lng], { icon: L.divIcon({ className: "", html: workerSvg(userColor), iconSize: [22, 22], iconAnchor: [11, 11], tooltipAnchor: [0, -12] }) })
        .bindTooltip(textEl(`${u.name || "(no name)"}${u.email ? `\n${u.email}` : ""}\nOnline gigworker`), { direction: "top" })
        // Click: the details stay open (like the Live Map's popup).
        .bindPopup(textEl(`Online gigworker\n${u.name || "Unknown User"}\nRole: worker${u.email ? `\nEmail: ${u.email}` : ""}\nCoords: ${u.lat.toFixed(4)}, ${u.lng.toFixed(4)}`)),
    )).addTo(map);
    layers.current.pins?.bringToFront?.();
  }, [L, users, userColor]);

  // Post to Hire posts (blue megaphone badges); a saved one opens the post panel.
  const pickHireRef = useRef(onPickHire);
  pickHireRef.current = onPickHire;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.hire?.remove();
    layers.current.hire = L.layerGroup((hirePins ?? []).map((h) => {
      const size = h.id === focus ? 30 : 24;
      const state = hireState(h);
      const look = hireLook(h);
      const m = L.marker([h.lat, h.lng], { zIndexOffset: h.id === focus ? 900 : 0, opacity: look.opacity, icon: L.divIcon({ className: "", html: hireSvg(look.color, size, look.draft), iconSize: [size, size], iconAnchor: [size / 2, size / 2], tooltipAnchor: [0, -size / 2] }) })
        .bindTooltip(textEl(`${h.name}\n${h.message.length > 140 ? `${h.message.slice(0, 140)}…` : h.message}${h.skills.length ? `\n${h.skills.join(" · ")}` : ""}${h.account ? `\nAccount: ${h.account}` : ""}\nPost to Hire · ${state}${h.postId ? "\nClick to view, edit or delete" : ""}`), { direction: "top", className: "bm-osm-tip" });
      return h.postId ? m.on("click", () => pickHireRef.current?.(h.postId!)) : m;
    })).addTo(map);
  }, [L, hirePins, focus]);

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
      }).bindTooltip(textEl(pinText(g)), { direction: "top" });
      m.on("click", () => pickRef.current(g.id));
      markers.current.set(g.id, m);
      return m;
    })).addTo(map);
    if (focus) markers.current.get(focus)?.openTooltip();
  }, [L, pins, focus]);

  // Moving a gig: a draggable pin (made once per move, so dragging isn't interrupted).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    layers.current.move?.remove();
    layers.current.move = undefined;
    if (!moving) return;
    const m = L.marker([moving.lat, moving.lng], {
      draggable: true, autoPan: true, zIndexOffset: 2000,
      icon: L.divIcon({ className: "", html: pinSvg(moveColor, true), iconSize: [34, 46], iconAnchor: [17, 46], tooltipAnchor: [0, -42] }),
    }).bindTooltip(textEl("Drag to the new spot"), { direction: "top", permanent: true, className: "bm-move-tip" });
    m.on("dragend", () => { const p = m.getLatLng(); movedRef.current({ lat: p.lat, lng: p.lng }); });
    layers.current.move = m.addTo(map);
  }, [L, moving?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
