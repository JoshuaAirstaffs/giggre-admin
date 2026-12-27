"use client";

// The Bulk Open Gigs map: pick the country, draw the area where generated
// gigs go (click to add corners, drag a corner to adjust), and see the
// generated gigs as pins. The Generate panel reads the area (mapArea.tsx).

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImageLibraryButton } from "./ImageLibrary";
import { APIProvider, AdvancedMarker, ColorScheme, InfoWindow, Map, useMap } from "@vis.gl/react-google-maps";
import { Check, Circle as CircleIcon, Lock, MousePointerClick, Pentagon, Trash2, Undo2, X } from "lucide-react";
import { useTheme } from "@/context/ThemeContext";
import { GEN_COUNTRIES, type GenCountry } from "@/lib/genAreas";
import { GIG_AREA_COLOR, HIRE_AREA_COLOR, HIRE_COLOR, PIN_LOOK, areaCenter, areaColorOf, hireLook, hireState, hireSvg, countryAt, circleToPolygon, inPolygon, panelCover, pinSvg, recommendedGigs, recommendedHosts, polygonKm2, recommendedHirePosts, useMapArea, workerSvg, type CircleDraft, type DrawMode, type HirePin, type LatLng, type MapPin, type PinState, type SimArea } from "./mapArea";
import { distanceM } from "@/lib/genGigs";
import OsmMap from "./OsmMap";
import MapSearch from "./MapSearch";
import { useOnlineUsers } from "./onlineWorkers";

const USER_COLOR = "#7c3aed";
/** The pin being dragged to a gig's new spot. */
const MOVE_COLOR = "#db2777";

const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
const MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";

const VIEW: Record<GenCountry, { center: LatLng; zoom: number }> = {
  PH: { center: { lat: 12.6, lng: 122.0 }, zoom: 6 },
  US: { center: { lat: 39.5, lng: -98.35 }, zoom: 4 },
};

/** Brings a picked gig into view, beside the settings panel when it's open. */
function FocusView({ pin }: { pin: MapPin | null }) {
  const map = useMap();
  useEffect(() => {
    if (!map || !pin) return;
    map.panTo({ lat: pin.lat, lng: pin.lng });
    if ((map.getZoom() ?? 0) < 15) map.setZoom(15);
    const cover = panelCover();
    if (cover) map.panBy(cover / 2, 0);
  }, [map, pin?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Shows a whole area (a simulation or Post to Hire card just opened). */
function FitArea({ fit }: { fit: { area: LatLng[]; n: number } | null }) {
  const map = useMap();
  useEffect(() => {
    if (!map || !fit || fit.area.length < 3) return;
    const b = new google.maps.LatLngBounds();
    for (const p of fit.area) b.extend(p);
    map.fitBounds(b, { top: 40, bottom: 40, left: 40, right: 40 + panelCover() });
  }, [map, fit?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Moves the map when the country changes. */
function CountryView({ jump }: { jump: { country: GenCountry; n: number } }) {
  const map = useMap();
  useEffect(() => {
    if (!map || !jump.n) return;
    map.panTo(VIEW[jump.country].center);
    map.setZoom(VIEW[jump.country].zoom);
  }, [map, jump.n]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Drawing (click to add corners) and the finished, editable area. */
type CirclePhase = "start" | "move" | "end";

function AreaLayer({ drawing, mode, draft, onAddPoint, circle, onCircle, color }: {
  drawing: boolean; mode: DrawMode; draft: LatLng[]; onAddPoint: (p: LatLng) => void;
  circle: CircleDraft | null; onCircle: (phase: CirclePhase, p: LatLng) => void;
  /** Orange for gigs, blue for Post to Hire. */
  color: string;
}) {
  const map = useMap();
  const ctx = useMapArea();
  const area = ctx?.area ?? null;
  const setArea = ctx?.setArea;
  const lineRef = useRef<google.maps.Polyline | null>(null);
  const circleRef = useRef<google.maps.Circle | null>(null);
  const onCircleRef = useRef(onCircle);
  onCircleRef.current = onCircle;
  const polyRef = useRef<google.maps.Polygon | null>(null);

  // Circle: press for the centre, drag for the size, release to finish.
  useEffect(() => {
    if (!map || !drawing || mode !== "circle") return;
    map.setOptions({ draggable: false, draggableCursor: "crosshair" });
    let down = false;
    const at = (e: google.maps.MapMouseEvent) => ({ lat: e.latLng!.lat(), lng: e.latLng!.lng() });
    const ls = [
      map.addListener("mousedown", (e: google.maps.MapMouseEvent) => { if (e.latLng) { down = true; onCircleRef.current("start", at(e)); } }),
      map.addListener("mousemove", (e: google.maps.MapMouseEvent) => { if (down && e.latLng) onCircleRef.current("move", at(e)); }),
      map.addListener("mouseup", (e: google.maps.MapMouseEvent) => { if (down && e.latLng) { down = false; onCircleRef.current("end", at(e)); } }),
    ];
    return () => { ls.forEach((l) => l.remove()); map.setOptions({ draggable: true, draggableCursor: null }); };
  }, [map, drawing, mode]);

  // The circle being dragged out.
  useEffect(() => {
    if (!map) return;
    if (!circleRef.current) circleRef.current = new google.maps.Circle({ strokeWeight: 2, fillOpacity: 0.12, clickable: false });
    circleRef.current.setOptions({ strokeColor: color, fillColor: color });
    if (circle) { circleRef.current.setCenter(circle.center); circleRef.current.setRadius(circle.radiusM); }
    circleRef.current.setMap(drawing && circle ? map : null);
  }, [map, drawing, circle, color]);

  // Clicks add corners while drawing.
  useEffect(() => {
    if (!map || !drawing || mode !== "corners") return;
    map.setOptions({ draggableCursor: "crosshair" });
    const l = map.addListener("click", (e: google.maps.MapMouseEvent) => {
      if (e.latLng) onAddPoint({ lat: e.latLng.lat(), lng: e.latLng.lng() });
    });
    return () => { l.remove(); map.setOptions({ draggableCursor: null }); };
  }, [map, drawing, mode, onAddPoint]);

  // The outline being drawn.
  useEffect(() => {
    if (!map) return;
    if (!lineRef.current) lineRef.current = new google.maps.Polyline({ strokeWeight: 2, clickable: false });
    lineRef.current.setOptions({ strokeColor: color });
    lineRef.current.setPath(draft);
    lineRef.current.setMap(drawing && draft.length ? map : null);
  }, [map, drawing, draft, color]);

  // The finished area: corners can be dragged, which updates it.
  useEffect(() => {
    if (!map || !setArea) return;
    polyRef.current?.setMap(null);
    polyRef.current = null;
    if (!area) return;
    const poly = new google.maps.Polygon({
      paths: area, editable: false, clickable: false,
      strokeColor: color, strokeWeight: 2, fillColor: color, fillOpacity: 0.12, map,
    });
    polyRef.current = poly;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, JSON.stringify(area), color]);

  useEffect(() => () => { lineRef.current?.setMap(null); polyRef.current?.setMap(null); circleRef.current?.setMap(null); }, []);
  return null;
}

/** Every simulation's area as a dashed outline, its name on hover (the open one is drawn as the area). */
function SimAreasLayer({ areas, skip, drawing, onPick }: { areas: SimArea[]; skip: (string | null)[]; drawing: boolean; onPick: (a: SimArea) => void }) {
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    const dash = { path: "M 0,-1 0,1", strokeOpacity: 1, strokeWeight: 2, scale: 2 };
    const made = areas.filter((a) => !skip.includes(a.id) && a.area.length >= 3).flatMap((a) => {
      const color = a.kind === "hire" ? HIRE_AREA_COLOR : GIG_AREA_COLOR;
      const fill = new google.maps.Polygon({ paths: a.area, strokeOpacity: 0, fillColor: color, fillOpacity: 0.06, map, clickable: !drawing });
      const line = new google.maps.Polyline({ path: [...a.area, a.area[0]], strokeOpacity: 0, strokeColor: color, icons: [{ icon: dash, offset: "0", repeat: "10px" }], map, clickable: false });
      // The name as text (never as HTML: names are typed by admins).
      const label = document.createElement("div");
      label.textContent = a.name;
      // The InfoWindow is always white: dark text, whatever the page theme.
      label.style.cssText = "color:#111827;font-size:12px;font-weight:600;padding:2px 4px;white-space:nowrap";
      const tip = new google.maps.InfoWindow({ content: label, disableAutoPan: true, headerDisabled: true });
      fill.addListener("mouseover", () => { tip.setPosition(areaCenter(a.area)); tip.open({ map }); });
      fill.addListener("mouseout", () => tip.close());
      fill.addListener("click", () => { tip.close(); pickRef.current(a); });
      return [fill, line, tip] as const;
    });
    return () => made.forEach((o) => (o instanceof google.maps.InfoWindow ? o.close() : o.setMap(null)));
  }, [map, areas, skip.join(), drawing]);
  return null;
}

/** A gig pin on the Google map: a card with the gig on hover, click to open it. */
function PinMarker({ pin: g, focused, hovered, onHover, onPick }: {
  pin: MapPin; focused: boolean; hovered: boolean; onHover: (id: string | null) => void; onPick: (p: MapPin) => void;
}) {
  return (
    <AdvancedMarker position={{ lat: g.lat, lng: g.lng }} zIndex={hovered ? 20 : focused ? 10 : g.state === "posted" ? 2 : 1} onClick={() => onPick(g)}>
      <div className="bm-pinwrap" onMouseEnter={() => onHover(g.id)} onMouseLeave={() => onHover(null)}>
        <div className={[focused ? "bm-focus" : "", g.flash ? `bm-glow-${g.flash}` : ""].join(" ")} dangerouslySetInnerHTML={{ __html: pinSvg(g.flash === "gone" ? "#dc2626" : PIN_LOOK[g.state].color, focused) }} />
        {hovered && (
          <div className="bm-hover">
            <b>{g.title}</b>
            {(g.pay || g.when) && <div><span className="pay">{g.pay}</span>{g.pay && g.when ? " · " : ""}{g.when}</div>}
            <div>{g.host}</div>
            <div>{g.address}</div>
            <div className="st"><i style={{ background: PIN_LOOK[g.state].color }} />{PIN_LOOK[g.state].label}{g.note ? ` · ${g.note}` : ""}</div>
            {g.gigId && <div className="go">Click to view or edit</div>}
          </div>
        )}
      </div>
    </AdvancedMarker>
  );
}

/** The Post to Hire badges: the open card's posts, and the batch just made (not twice). */
const hirePinsOf = (card: HirePin[], made: HirePin[]) => {
  const shown = new Set(card.map((h) => h.postId));
  return fanOut([...card, ...made.filter((h) => !h.postId || !shown.has(h.postId))]);
};

/**
 * Posts are saved at ~1 km points (like the app), so several share one spot.
 * On the map only, those are drawn in a ring around it so every post shows;
 * the saved location doesn't change.
 */
function fanOut(pins: HirePin[]): HirePin[] {
  const groups = new globalThis.Map<string, HirePin[]>();
  for (const h of pins) { const k = `${h.lat.toFixed(5)},${h.lng.toFixed(5)}`; groups.set(k, [...(groups.get(k) ?? []), h]); }
  return [...groups.values()].flatMap((g) => g.length === 1 ? g : g.map((h, i) => {
    // Rings of 8, 16, 24…, about 90 m apart.
    let ring = 0, start = 0;
    while (i >= start + 8 * (ring + 1)) { start += 8 * (ring + 1); ring++; }
    const inRing = Math.min(8 * (ring + 1), g.length - start);
    const a = (2 * Math.PI * (i - start)) / inRing + ring * 0.4;
    const m = 90 * (ring + 1);
    return { ...h, lat: h.lat + (m * Math.cos(a)) / 111_320, lng: h.lng + (m * Math.sin(a)) / (111_320 * Math.cos((h.lat * Math.PI) / 180)) };
  }));
}

/** A Post to Hire: blue megaphone badge, centred on its (~1 km) spot; hover shows the post. */
function HireMarker({ pin: h, focused, hovered, onHover, onPick }: { pin: HirePin; focused: boolean; hovered: boolean; onHover: (id: string | null) => void; onPick: (postId: string) => void }) {
  return (
    <AdvancedMarker position={{ lat: h.lat, lng: h.lng }} anchorLeft="-50%" anchorTop="-50%" zIndex={hovered ? 20 : focused ? 10 : 1} onClick={() => h.postId && onPick(h.postId)}>
      <div className="bm-pinwrap" onMouseEnter={() => onHover(h.id)} onMouseLeave={() => onHover(null)}>
        <div className={focused ? "bm-focus" : ""} style={{ opacity: hireLook(h).opacity }} dangerouslySetInnerHTML={{ __html: hireSvg(hireLook(h).color, focused ? 30 : 24, hireLook(h).draft) }} />
        {(hovered || focused) && (
          <div className="bm-hover">
            <b>{h.name}</b>
            <div style={{ whiteSpace: "normal" }}>{h.message.length > 140 ? `${h.message.slice(0, 140)}…` : h.message}</div>
            {h.skills.length > 0 && <div className="pay">{h.skills.join(" · ")}</div>}
            {h.account && <div>Account: {h.account}</div>}
            <div className="st"><i style={{ background: hireLook(h).draft ? "#fff" : hireLook(h).color, border: `1.5px ${hireLook(h).draft ? "dashed" : "solid"} ${hireLook(h).color}` }} />Post to Hire · {hireState(h)}</div>
            {h.postId && <div className="go">Click to view, edit or delete</div>}
          </div>
        )}
      </div>
    </AdvancedMarker>
  );
}

export default function BulkMap() {
  const { theme } = useTheme();
  const ctx = useMapArea();
  const [drawing, setDrawing] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSlot(document.getElementById("bg-area-slot")); }, []);
  const [draft, setDraft] = useState<LatLng[]>([]);
  const [mode, setMode] = useState<DrawMode>("circle");
  const [circle, setCircle] = useState<CircleDraft | null>(null);
  const [locked, setLocked] = useState(false);
  // Opening a simulation or Post to Hire card brings its area (and pins) into view, wherever the map is.
  const [fit, setFit] = useState<{ area: LatLng[]; n: number } | null>(null);
  const openCard = ctx?.activeSimId ?? ctx?.hireCardOpen ?? null;
  useEffect(() => {
    if (openCard && ctx?.area && ctx.area.length >= 3) setFit((f) => ({ area: ctx.area!, n: (f?.n ?? 0) + 1 }));
  }, [openCard]); // eslint-disable-line react-hooks/exhaustive-deps
  // Online app users (read-only, off by default).
  const [showUsers, setShowUsers] = useState(false);
  const online = useOnlineUsers(showUsers);
  const areaNow = ctx?.area ?? null;

  // ── Hosts: the area picks hosts from its own country ──────────────────────
  const pool = ctx?.hostPool ?? null;
  const countryNow = ctx?.country ?? "PH";
  const inCountry = useMemo(() => (pool ?? []).filter((h) => h.country === countryNow), [pool, countryNow]);
  const hireMode = ctx?.panelMode === "hire";
  // Saved areas: gig simulations (orange) and Post to Hire cards (blue); a click opens its card.
  const savedAreas = useMemo(() => [...(ctx?.simAreas ?? []).map((a) => ({ ...a, kind: "gig" as const })), ...(ctx?.hireAreas ?? [])], [ctx?.simAreas, ctx?.hireAreas]);
  const pickArea = (a: SimArea) => (a.kind === "hire" ? ctx?.pickHire(a.id) : ctx?.pickSim(a.id));
  const areaColor = areaColorOf(ctx);
  const hirePins = useMemo(() => hirePinsOf(ctx?.hireCardPins ?? [], ctx?.hirePins ?? []), [ctx?.hireCardPins, ctx?.hirePins]);
  // Post to Hire: 3 live posts per account, so the accounts needed for the recommended posts.
  const recHosts = areaNow && inCountry.length
    ? hireMode ? Math.max(1, Math.min(inCountry.length, Math.ceil(recommendedHirePosts(polygonKm2(areaNow)) / 3))) : recommendedHosts(recommendedGigs(polygonKm2(areaNow)), inCountry.length)
    : 0;
  const chosen = ctx?.chosenHosts ?? [];
  const chosenSet = useMemo(() => new Set(chosen), [chosen]);
  const chosenHere = inCountry.filter((h) => chosenSet.has(h.id));
  /** A random pick of `n` hosts of this country. */
  const pickHosts = (n: number) => {
    const list = [...inCountry];
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    ctx?.hostApi.use(list.slice(0, n).map((h) => h.id));
  };
  // A new area with no hosts of its country in use yet: pick the recommended ones.
  useEffect(() => {
    if (!areaNow || !recHosts || ctx?.hostsBusy || chosenHere.length || hireMode) return;
    pickHosts(recHosts);
  }, [areaNow ? "on" : "off", recHosts > 0, countryNow, pool]); // eslint-disable-line react-hooks/exhaustive-deps
  const usersInArea = useMemo(() => (areaNow ? online.users.filter((u) => inPolygon(u, areaNow)).length : null), [online.users, areaNow]);
  const addPoint = useRef((p: LatLng) => setDraft((d) => [...d, p])).current;
  // The batch's pins, plus posted gigs from earlier batches (the batch's own status wins).
  const batch = ctx?.pins;
  const posted = ctx?.posted;
  const simPins = ctx?.simPins;
  // Hover a pin: its card; click: the gig opens in the right-side gig panel (posted gigs), or its row in Generate (not posted yet).
  const [hoverPin, setHoverPin] = useState<string | null>(null);
  const [hoverUser, setHoverUser] = useState<string | null>(null);
  // Clicked gigworker: details in an InfoWindow, like the Live Map.
  const [pickedUser, setPickedUser] = useState<string | null>(null);
  const picked = online.users.find((u) => u.id === pickedUser) ?? null;
  const pickPin = (p: MapPin) => {
    ctx?.setFocus(p.id);
    if (p.gigId) ctx?.setOpenGig(p.gigId);
  };
  const pins = useMemo(() => {
    // Posted gigs are shown from the simulations (the database), so a gig that
    // went disappears; Generate's own pins only for gigs not posted yet.
    const m = new globalThis.Map<string, MapPin>();
    for (const p of batch ?? []) if (p.state !== "posted") m.set(p.id, p);
    for (const p of simPins ?? []) m.set(p.id, p);
    return [...m.values()];
  }, [batch, posted, simPins]);
  // A gig being moved (gig panel): its draggable pin stands in for its normal one.
  const movingId = ctx?.moving?.id;
  const shownPins = useMemo(() => (movingId ? pins.filter((p) => p.gigId !== movingId) : pins), [pins, movingId]);
  const counts = useMemo(() => {
    const c: Partial<Record<PinState, number>> = {};
    for (const p of pins) c[p.state] = (c[p.state] ?? 0) + 1;
    return c;
  }, [pins]);
  // A finished new area is locked (no new circle / drawing) until it's posted:
  // saved as a gig simulation or a Post to Hire card. Clear lets go of it.
  const near = (a: LatLng[], b: LatLng[]) => a.length === b.length && a.every((p, i) => Math.abs(p.lat - b[i].lat) < 1e-6 && Math.abs(p.lng - b[i].lng) < 1e-6);
  const areaNowLock = ctx?.area ?? null;
  const areaPosted = !!areaNowLock && savedAreas.some((s) => near(s.area, areaNowLock));
  // Even with a card open: a new area stays locked until it's posted, used for the card (Use the new area) or cleared.
  // Opening a card puts that card's saved area on the map, which unlocks by itself.
  const lockOn = locked && !!areaNowLock && !areaPosted;
  useEffect(() => { if (locked && (!areaNowLock || areaPosted)) setLocked(false); }, [locked, areaNowLock, areaPosted]);
  if (!ctx) return null;
  const { country, setCountry, area, setArea } = ctx;

  const startDraw = (m: DrawMode) => { if (lockOn) return; setMode(m); setDraft([]); setCircle(null); setDrawing(true); };
  // The country comes from where the area is drawn (no separate country choice).
  const [outside, setOutside] = useState(false);
  const [jump, setJump] = useState<{ country: GenCountry; n: number }>({ country: "PH", n: 0 });
  const placeArea = (a: LatLng[]) => {
    const c = countryAt(areaCenter(a));
    if (!c) { setOutside(true); return; }
    // An area in another country than the selected simulation is for a new
    // simulation there: let go of the selected one (it keeps its own country).
    if (ctx?.activeSimId && c !== ctx?.country) ctx.setActiveSimId(null);
    setOutside(false);
    if (c !== ctx?.country) ctx?.setCountry(c);
    setArea(a);
    setLocked(true);
  };
  const finish = () => { if (draft.length >= 3) placeArea(draft); setDrawing(false); setDraft([]); };
  const cancel = () => { setDrawing(false); setDraft([]); setCircle(null); };
  // Circle: press = centre, drag = size, release = done (a tiny drag is ignored).
  // The centre is kept in a ref so finishing doesn't update other state from inside a state update.
  const centerRef = useRef<LatLng | null>(null);
  const onCircle = (phase: CirclePhase, p: LatLng) => {
    if (phase === "start") { centerRef.current = p; setCircle({ center: p, radiusM: 0 }); return; }
    const center = centerRef.current;
    if (!center) return;
    const radiusM = distanceM(center, p);
    if (phase === "move") { setCircle({ center, radiusM }); return; }
    centerRef.current = null;
    // Let go: the circle stays until Finish (or press again to draw it again).
    setCircle(radiusM >= 50 ? { center, radiusM } : null);
  };
  const finishCircle = () => {
    if (!circle || circle.radiusM < 50) return;
    placeArea(circleToPolygon(circle.center, circle.radiusM));
    setCircle(null); setDrawing(false);
  };

  // The area tools live in the Create gig simulation panel (one place for everything).
  const tools = (
      <div className={`bm-card bm-tools${slot ? " in-panel" : ""}`}>
        <div className="bm-row" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
          {area ? <>Area in <b style={{ color: "var(--text-primary)" }}>{GEN_COUNTRIES[country]}</b> ·</> : "Go to"}
          {(Object.keys(GEN_COUNTRIES) as GenCountry[]).map((c) => (
            <button key={c} type="button" className="bm-link" style={{ marginTop: 0 }} onClick={() => setJump((j) => ({ country: c, n: j.n + 1 }))}>{GEN_COUNTRIES[c]}</button>
          ))}
        </div>
        {outside && <p className="bm-note" style={{ color: "var(--red)" }}>Gigs can only be made in the Philippines or the United States. Draw the area there.</p>}

        {drawing && mode === "circle" ? (
          <>
            <p className="bm-note"><MousePointerClick size={12} style={{ verticalAlign: -2 }} /> Press on the map for the centre and drag out the size, then let go and click <b>Finish</b>. To redo it, press and drag again.
              {circle && circle.radiusM > 0 && <> Radius {circle.radiusM >= 1000 ? `${(circle.radiusM / 1000).toFixed(1)} km` : `${Math.round(circle.radiusM)} m`}.</>}</p>
            <div className="bm-row">
              <button type="button" className="bm-btn primary" disabled={!circle || circle.radiusM < 50} onClick={finishCircle}><Check size={13} /> Finish</button>
              <button type="button" className="bm-btn" onClick={cancel}><X size={13} /> Cancel</button>
            </div>
          </>
        ) : drawing ? (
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
              <button type="button" className="bm-btn primary" disabled={lockOn} title={lockOn ? "Post this area first (or Clear it)" : undefined} onClick={() => startDraw("circle")}><CircleIcon size={13} /> Circle</button>
              <button type="button" className="bm-btn primary" disabled={lockOn} title={lockOn ? "Post this area first (or Clear it)" : undefined} onClick={() => startDraw("corners")}><Pentagon size={13} /> Draw</button>
              {area && <button type="button" className="bm-btn" onClick={() => setArea(null)}><Trash2 size={13} /> Clear</button>}
            </div>
            {lockOn && <p className="bm-note" style={{ color: "var(--amber, #d97706)" }}><Lock size={12} style={{ verticalAlign: -2 }} /> Area locked until it's posted. To start over, <b>Clear</b> it.</p>}
            <p className="bm-note">
              {area
                ? hireMode ? <>Post to Hire posts go only inside the blue area (~{polygonKm2(area) < 10 ? polygonKm2(area).toFixed(1) : Math.round(polygonKm2(area)).toLocaleString()} km²), where people are. Recommended: <b>~{recommendedHirePosts(polygonKm2(area)).toLocaleString()} workers</b>. To change it, make a new circle or drawing.</>
                : <>Generated gigs go only inside the blue area (~{polygonKm2(area) < 10 ? polygonKm2(area).toFixed(1) : Math.round(polygonKm2(area)).toLocaleString()} km²). Recommended: <b>~{recommendedGigs(polygonKm2(area)).toLocaleString()} gigs</b>. To change it, make a new circle or drawing. Dashed outlines: orange = gig simulations, blue = Post to Hire.</>
                : hireMode ? <><b>Circle</b>: press and drag on the map. <b>Draw</b>: click the corners. The Post to Hire posts then go only inside it.</>
                : <><b>Circle</b>: press and drag on the map. <b>Draw</b>: click the corners. Gigs then go only inside it. Without one, the province / state in the Generate panel is used.</>}
            </p>
          </>
        )}
        {!API_KEY && <p className="bm-note" style={{ color: "var(--amber, #d97706)" }}>Test map (OpenStreetMap): no Google Maps key here. With the key it's Google Maps.</p>}
        {area && (
          <div className="bm-legend">
            <b style={{ color: "var(--text-primary)" }}>{hireMode ? `Accounts for the posts (hosts in ${GEN_COUNTRIES[country]}, 3 live posts each)` : `Hosts in ${GEN_COUNTRIES[country]}`}</b>
            {!pool ? <span>Loading hosts…</span>
              : !inCountry.length ? <span>No host with open gigs in {GEN_COUNTRIES[country]}.</span>
              : ctx.hostsBusy ? <span>Getting the hosts' gigs…</span>
              : <>
                  <span>{hireMode && !ctx.hirePicked ? <>Recommended: <b>{recHosts}</b> of {inCountry.length}. <b>Click Use {recHosts} recommended</b> (or Use all) to pick the workers for the posts.</>
                    : chosenHere.length ? <>Using <b>{chosenHere.length}</b> of {inCountry.length} (recommended {recHosts})</> : <>Recommended: {recHosts} of {inCountry.length}</>}</span>
                  {chosenHere.length > 0 && (!hireMode || ctx.hirePicked) && <span style={{ display: "block", lineHeight: 1.4 }}>{chosenHere.slice(0, 6).map((h) => h.name || h.email).join(", ")}{chosenHere.length > 6 ? ` +${chosenHere.length - 6} more` : ""}</span>}
                  <div className="bm-row" style={{ marginTop: 2 }}>
                    <button type="button" className={`bm-btn${hireMode && !ctx.hirePicked ? " primary" : ""}`} onClick={() => { pickHosts(recHosts); ctx.setHirePicked(true); }}>Use {recHosts} recommended</button>
                    <button type="button" className="bm-btn" disabled={!hireMode && chosenHere.length === inCountry.length} onClick={() => { ctx.hostApi.use(inCountry.map((h) => h.id)); ctx.setHirePicked(true); }}>Use all {inCountry.length}</button>
                  </div>
                </>}
          </div>
        )}
        {pins.length > 0 && !hireMode && (
          <div className="bm-legend">
            {(Object.keys(PIN_LOOK) as PinState[]).filter((s) => counts[s]).map((s) => (
              <span key={s}><i style={{ background: PIN_LOOK[s].color }} /> {PIN_LOOK[s].label}: <b>{counts[s]!.toLocaleString()}</b></span>
            ))}
            {!!posted?.size && <button type="button" className="bm-link" onClick={() => ctx.clearPosted()}>Hide earlier posted pins</button>}
          </div>
        )}
      </div>
  );

  return (
    <div className="bm-wrap">
      <style>{`
        .bm-wrap { position: absolute; inset: 0; }
        .bm-card { position: absolute; z-index: 5; background: var(--bg-surface); border: 1px solid var(--border); border-radius: 12px; box-shadow: 0 6px 24px rgba(0,0,0,.16); }
        .bm-tools { top: 14px; left: 14px; padding: 10px; display: flex; flex-direction: column; gap: 8px; max-width: 300px; }
        .bm-tools.in-panel { position: static; max-width: none; box-shadow: none; padding: 14px; }
        .bm-seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
        .bm-seg button { font: inherit; font-size: 12.5px; padding: 6px 12px; border: 0; background: transparent; color: var(--text-secondary); cursor: pointer; }
        .bm-seg button.on { background: var(--blue); color: #fff; }
        .bm-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
        .bm-btn { display: inline-flex; align-items: center; gap: 5px; font: inherit; font-size: 12.5px; padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg-elevated); color: var(--text-primary); cursor: pointer; }
        .bm-btn:disabled { opacity: .5; cursor: default; }
        .bm-btn.primary { background: var(--blue); border-color: var(--blue); color: #fff; }
        .bm-note { font-size: 11.5px; color: var(--text-secondary); line-height: 1.45; margin: 0; }
        .bm-pin { width: 10px; height: 10px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.3); }
        .bm-legend { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; color: var(--text-secondary); border-top: 1px solid var(--border); padding-top: 8px; }
        .bm-legend span { display: inline-flex; align-items: center; gap: 6px; }
        .bm-legend i { width: 10px; height: 10px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.3); display: inline-block; }
        .bm-users { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); z-index: 5; display: inline-flex; align-items: center; gap: 10px; padding: 7px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg-surface); box-shadow: 0 6px 24px rgba(0,0,0,.16); font-size: 12.5px; color: var(--text-primary); white-space: nowrap; }
        .bm-users.on { border-color: ${USER_COLOR}; }
        .bm-lib { position: absolute; top: 14px; left: 14px; z-index: 5; }
        .bm-lib .bm-btn { background: var(--bg-surface); box-shadow: 0 6px 24px rgba(0,0,0,.16); }
        .leaflet-tooltip.bm-osm-tip { width: 280px; white-space: normal; }
        .bm-user-pop { min-width: 180px; font-family: "DM Sans", sans-serif; color: #334155; font-size: 12px; }
        .bm-user-pop .st { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 20px; background: ${USER_COLOR}22; color: ${USER_COLOR}; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; margin-bottom: 6px; }
        .bm-user-pop .st i { width: 6px; height: 6px; border-radius: 50%; background: ${USER_COLOR}; display: inline-block; }
        .bm-user-pop b { display: block; font-size: 14px; color: #0f172a; margin-bottom: 6px; line-height: 1.3; }
        .bm-user-pop .row { display: flex; gap: 8px; margin-top: 3px; }
        .bm-user-pop .row span { color: #94a3b8; min-width: 44px; }
        .bm-users label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-weight: 600; }
        .bm-users-n { color: var(--text-secondary); border-left: 1px solid var(--border); padding-left: 10px; }
        .bm-pinwrap { position: relative; cursor: pointer; }
        .bm-move { display: flex; flex-direction: column; align-items: center; gap: 3px; cursor: grab; }
        .bm-move span, .bm-move-tip { font-size: 11.5px; font-weight: 600; color: #fff; background: ${MOVE_COLOR}; padding: 3px 8px; border-radius: 6px; white-space: nowrap; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
        .bm-hover { position: absolute; bottom: calc(100% + 6px); left: 50%; transform: translateX(-50%); width: 240px; padding: 9px 11px; border-radius: 10px;
          background: var(--bg-surface); border: 1px solid var(--border); box-shadow: 0 8px 24px rgba(0,0,0,.22); font-size: 12px; line-height: 1.4; color: var(--text-secondary); white-space: normal; pointer-events: none; }
        .bm-hover b { display: block; font-size: 13px; color: var(--text-primary); margin-bottom: 2px; }
        .bm-hover .pay { color: var(--text-primary); font-weight: 600; }
        .bm-hover .st { display: inline-flex; align-items: center; gap: 5px; margin-top: 4px; }
        .bm-hover .st i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
        .bm-hover .go { margin-top: 5px; color: var(--blue); font-weight: 600; }
        .bm-link { align-self: flex-start; font: inherit; font-size: 11.5px; color: var(--blue); background: none; border: 0; padding: 0; cursor: pointer; margin-top: 2px; }
        /* New gig: glows for 2 s, then a normal pin. */
        .bm-glow-new { animation: bm-glow-new 2s ease-out; transform-origin: bottom center; }
        @keyframes bm-glow-new { 0%, 85% { filter: drop-shadow(0 0 6px #22c55e) drop-shadow(0 0 14px #22c55e); } 100% { filter: none; } }
        /* Gone gig: red, flies up and disappears. */
        .bm-glow-gone { animation: bm-fly 1.2s ease-in forwards; }
        @keyframes bm-fly { 0% { transform: translateY(0); opacity: 1; } 100% { transform: translateY(-70px); opacity: 0; } }
        .bm-focus { animation: bm-bounce .6s ease 2; transform-origin: bottom center; }
        @keyframes bm-bounce { 0%, 100% { transform: translateY(0); } 40% { transform: translateY(-10px); } }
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
            <CountryView jump={jump} />
            <FocusView pin={pins.find((p) => p.id === ctx.focus) ?? null} />
            <FitArea fit={fit} />
            <SimAreasLayer areas={savedAreas} skip={[ctx.activeSimId, ctx.hireCardOpen]} drawing={drawing} onPick={pickArea} />
            <AreaLayer drawing={drawing} mode={mode} draft={draft} onAddPoint={addPoint} circle={circle} onCircle={onCircle} color={areaColor} />
            {online.users.map((u) => (
              <AdvancedMarker key={`u_${u.id}`} position={{ lat: u.lat, lng: u.lng }} anchorLeft="-50%" anchorTop="-50%" zIndex={hoverUser === u.id ? 20 : 0} onClick={() => { setPickedUser(u.id); setHoverUser(null); }}>
                <div className="bm-pinwrap" onMouseEnter={() => setHoverUser(u.id)} onMouseLeave={() => setHoverUser(null)}>
                  <div dangerouslySetInnerHTML={{ __html: workerSvg(USER_COLOR) }} />
                  {hoverUser === u.id && pickedUser !== u.id && (
                    <div className="bm-hover" style={{ width: "auto", minWidth: 150, whiteSpace: "nowrap" }}>
                      <b>{u.name || "(no name)"}</b>
                      {u.email && <div>{u.email}</div>}
                      <div className="st"><i style={{ background: USER_COLOR }} />Online gigworker</div>
                    </div>
                  )}
                </div>
              </AdvancedMarker>
            ))}
            {picked && (
              <InfoWindow position={{ lat: picked.lat, lng: picked.lng }} pixelOffset={[0, -12]} maxWidth={320} onCloseClick={() => setPickedUser(null)}>
                <div className="bm-user-pop">
                  <span className="st"><i />Online gigworker</span>
                  <b>{picked.name || "Unknown User"}</b>
                  <div className="row"><span>Role</span>worker</div>
                  {picked.email && <div className="row"><span>Email</span>{picked.email}</div>}
                  <div className="row"><span>Coords</span>{picked.lat.toFixed(4)}, {picked.lng.toFixed(4)}</div>
                </div>
              </InfoWindow>
            )}
            {hirePins.map((h) => <HireMarker key={h.id} pin={h} focused={h.id === ctx?.focus} hovered={h.id === hoverPin} onHover={setHoverPin} onPick={(id) => ctx?.setOpenHirePost(id)} />)}
            {shownPins.map((g) => <PinMarker key={g.id} pin={g} focused={g.id === ctx.focus} hovered={g.id === hoverPin} onHover={setHoverPin} onPick={pickPin} />)}
            {ctx.moving && (
              <AdvancedMarker position={{ lat: ctx.moving.lat, lng: ctx.moving.lng }} draggable zIndex={30} title="Drag to the gig's new spot"
                onDragEnd={(e) => { const p = e.latLng; if (p && ctx.moving) ctx.setMoving({ ...ctx.moving, lat: p.lat(), lng: p.lng() }); }}>
                <div className="bm-move"><span>Drag to the new spot</span><div dangerouslySetInnerHTML={{ __html: pinSvg(MOVE_COLOR, true) }} /></div>
              </AdvancedMarker>
            )}
          </Map>
        </APIProvider>
      ) : (
        // No Google key (local testing): OpenStreetMap instead, same tools.
        <OsmMap view={VIEW[jump.country]} jump={jump.n} fit={fit} drawing={drawing} mode={mode} draft={draft} onAddPoint={addPoint} circle={circle} onCircle={onCircle} area={area} setArea={setArea} pins={shownPins} moving={ctx.moving} onMoved={(p) => ctx.moving && ctx.setMoving({ ...ctx.moving, ...p })} moveColor={MOVE_COLOR} simAreas={savedAreas} skipAreas={[ctx.activeSimId, ctx.hireCardOpen]} onPickArea={pickArea} areaColor={areaColor} users={online.users} userColor={USER_COLOR} hirePins={hirePins} onPickHire={(id) => ctx?.setOpenHirePost(id)} focus={ctx.focus} onPick={(id) => { const p = pins.find((x) => x.id === id); if (p) pickPin(p); }} />
      )}

      {slot ? createPortal(tools, slot) : tools}

      {/* Online gigworkers: on the map itself, always there (top middle). */}
      <div className={`bm-users${showUsers ? " on" : ""}`}>
        {/* Search a place: the map goes there (same fit as opening a card). */}
        <MapSearch country={countryNow} onGo={(corners) => setFit((f) => ({ area: corners, n: (f?.n ?? 0) + 1 }))} />
        <label>
          <input type="checkbox" checked={showUsers} onChange={(e) => setShowUsers(e.target.checked)} />
          <span style={{ display: "inline-flex" }} dangerouslySetInnerHTML={{ __html: workerSvg(USER_COLOR, 16) }} /> Show online gigworkers
        </label>
        {/* Image library (photos per GSIN skill for generated gigs), in the same always-visible bar. */}
        <ImageLibraryButton />
        {showUsers && (
          <span className="bm-users-n">
            {online.loading ? "Loading…" : online.error ? <span style={{ color: "var(--red)" }}>{online.error}</span>
              : <><b>{online.users.length.toLocaleString()}</b> online{usersInArea != null && <> · <b>{usersInArea.toLocaleString()}</b> in the area</>}</>}
          </span>
        )}
      </div>
    </div>
  );
}
