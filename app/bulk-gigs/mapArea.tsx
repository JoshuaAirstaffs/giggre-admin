"use client";

// Shared state between the Bulk Open Gigs map and the panels laid over it:
// the country (PH / US), the area drawn on the map (generated gigs go only
// inside it), and the generated gigs (shown as pins on the map).

import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import type { GenCountry } from "@/lib/genAreas";
import { SIM_SCHEDULE, inPolygon, polygonBounds, polygonKm2, type LatLng } from "./geo";

// Pure area helpers live in geo.ts (the server uses them too); kept importable from here.
export { SIM_SCHEDULE, inPolygon, polygonBounds, polygonKm2, type LatLng };


/** A host from step 1's list; country = where most of their open gigs are. */
export interface PoolHost { id: string; name: string; email: string; country: string; gigs: number }

/** Recommended hosts for a number of gigs: about this many gigs each. */
export const GIGS_PER_HOST = 6;
export const recommendedHosts = (gigs: number, available: number) => Math.max(1, Math.min(available, 300, Math.ceil(gigs / GIGS_PER_HOST)));

/** A gig on the map: the generated batch, plus every gig posted from this page. */
export type PinState = "ready" | "posting" | "posted" | "duplicate" | "failed";
export interface MapPin { id: string; lat: number; lng: number; title: string; host: string; address: string; state: PinState; gigId?: string; note?: string;
  /** e.g. "₱800" or "$25/hr" */
  pay?: string;
  /** e.g. "Dec 20, 9:30 AM" (in the gig's country) or "Flexible" */
  when?: string;
  /** A simulation change just now: "new" glows, "gone" glows red and then disappears. */
  flash?: "new" | "gone" }

export const PIN_LOOK: Record<PinState, { color: string; label: string }> = {
  // Gigs are orange (Post to Hire is blue): light orange until posted.
  ready: { color: "#fdba74", label: "Generated, not posted" },
  posting: { color: "#fb923c", label: "Posting" },
  posted: { color: "#f97316", label: "Posted" },
  duplicate: { color: "#a16207", label: "Already posted" },
  failed: { color: "#dc2626", label: "Failed" },
};

/** A location pin (round head, pointed bottom) as SVG; the tip is the bottom centre. */
export function pinSvg(color: string, big = false): string {
  const w = big ? 34 : 22, h = big ? 46 : 30;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 22 30" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))">`
    + `<path d="M11 1C5.5 1 1 5.4 1 10.9c0 7.4 10 18.1 10 18.1s10-10.7 10-18.1C21 5.4 16.5 1 11 1z" fill="${color}" stroke="#fff" stroke-width="1.6"/>`
    + `<circle cx="11" cy="11" r="3.8" fill="#fff"/></svg>`;
}

/**
 * An online gigworker on the map: a round badge with a person in it, so it
 * never looks like a host's gig pin (a pointed pin). Centre = their spot.
 */
export function workerSvg(color: string, size = 22): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 22 22" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))">`
    + `<circle cx="11" cy="11" r="10" fill="${color}" stroke="#fff" stroke-width="1.6"/>`
    + `<circle cx="11" cy="8.2" r="3.2" fill="#fff"/><path d="M5.2 16.6c.9-2.9 3.2-4.4 5.8-4.4s4.9 1.5 5.8 4.4" fill="#fff"/></svg>`;
}

/** A Post to Hire on the map: a round badge with a megaphone (not a gig pin, not an online worker). */
export function hireSvg(color: string, size = 24, draft = false): string {
  // Draft (generated, not posted yet): white with a dashed border; posted: solid.
  const [bg, fg, edge] = draft ? ["#fff", color, `stroke="${color}" stroke-width="2" stroke-dasharray="3 2"`] : [color, "#fff", `stroke="#fff" stroke-width="1.6"`];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))">`
    + `<rect x="1" y="1" width="22" height="22" rx="7" fill="${bg}" ${edge}/>`
    + `<path d="M6 10.2v3.6h2.2l5.3 3V7.2l-5.3 3H6z" fill="${fg}"/><path d="M15.6 9.4c.9.7 1.4 1.6 1.4 2.6s-.5 1.9-1.4 2.6" stroke="${fg}" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>`;
}

/** The look of a Post to Hire badge: colour, draft (dashed) and faded. */
export function hireLook(h: HirePin): { color: string; draft: boolean; opacity: number } {
  if (h.state === "failed") return { color: PIN_LOOK.failed.color, draft: false, opacity: 1 };
  if (h.off) return { color: "#94a3b8", draft: false, opacity: 0.6 };
  if (h.state === "posted") return { color: HIRE_COLOR, draft: false, opacity: 1 };
  return { color: HIRE_COLOR, draft: true, opacity: h.unchecked ? 0.35 : h.state === "posting" ? 0.7 : 1 };
}

export const HIRE_COLOR = "#2563eb";
/** Post to Hire for a drawn area: about a quarter of the recommended gigs, 3–60. */
export const recommendedHirePosts = (km2: number) => Math.max(3, Math.min(60, Math.round(recommendedGigs(km2) / 4)));

/** A Post to Hire shown on the map (generated, posting or posted). */
export interface HirePin { id: string; lat: number; lng: number; name: string; message: string; skills: string[]; account: string; state: PinState; note?: string;
  /** The saved post (hire_posts doc id): click opens it in the post panel. */
  postId?: string;
  /** Saved but hidden from hosts (paused) or past its 14 days. */
  off?: "hidden" | "expired";
  /** A draft left out of posting (unticked in the list). */
  unchecked?: boolean }

/** A Post to Hire's state in words. */
export const hireState = (h: HirePin) =>
  h.off === "hidden" ? "Hidden from hosts" : h.off === "expired" ? "Ended (14 days)" : h.state === "posted" ? "Live" : h.state === "posting" ? "Posting" : h.state === "failed" ? `Failed${h.note ? ` · ${h.note}` : ""}` : h.unchecked ? "Draft · unticked, won't be posted" : "Draft · not posted yet";

/** Tooltip text for a pin. */
export const pinText = (p: MapPin) =>
  `${p.title}\n${[p.pay, p.when].filter(Boolean).join(" · ")}${p.pay || p.when ? "\n" : ""}${p.host}\n${p.address}\n${PIN_LOOK[p.state].label}${p.note ? ` · ${p.note}` : ""}${p.gigId ? "\nClick to view or edit" : ""}`;

/** Pay as shown on a pin. */
export const payText = (amount: number, currencyCode: string, payType: string) =>
  `${currencyCode === "PHP" ? "₱" : currencyCode === "USD" ? "$" : `${currencyCode} `}${amount.toLocaleString()}${payType === "hourly" ? "/hr" : ""}`;
/** A gig's date and time in a time zone, or "Flexible". */
export const whenText = (ms: number | null | undefined, zone?: string) =>
  ms == null ? "Flexible" : new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone });

interface MapAreaValue {
  country: GenCountry;
  setCountry: (c: GenCountry) => void;
  /** The polygon drawn on the map, or null (then a province / state is used). */
  area: LatLng[] | null;
  setArea: (a: LatLng[] | null) => void;
  /** The current generated batch, with each gig's status. */
  pins: MapPin[];
  setPins: (p: MapPin[]) => void;
  /** Gigs posted from this page (kept when generating again), by pin id. */
  posted: Map<string, MapPin>;
  addPosted: (p: MapPin) => void;
  clearPosted: () => void;
  /** Hosts that can be used (step 1's list, with each host's country), or null while loading. */
  hostPool: PoolHost[] | null;
  setHostPool: (h: PoolHost[] | null) => void;
  /** Hosts in use for generating (step 1's "Use hosts"). */
  chosenHosts: string[];
  setChosenHosts: (ids: string[]) => void;
  hostsBusy: boolean;
  setHostsBusy: (b: boolean) => void;
  /** Uses these hosts (same as ticking them in step 1 and clicking Use hosts). */
  hostApi: { use: (ids: string[]) => void; set: (fn: (ids: string[]) => void) => void };
  /** The simulation opened from its card (its area, hosts and gigs are on the map), or null. */
  activeSimId: string | null;
  setActiveSimId: (id: string | null) => void;
  /** The open simulation's gigs on the map. */
  simPins: MapPin[];
  setSimPins: (p: MapPin[]) => void;
  /** Every simulation's area, outlined on the map. */
  simAreas: SimArea[];
  setSimAreas: (a: SimArea[]) => void;
  /** A simulation's area clicked on the map: the sidebar opens it and highlights it. */
  pickedSim: { id: string; n: number } | null;
  pickSim: (id: string) => void;
  /** Gigs just posted by Generate gigs go to the open simulation, or start a new one. */
  posted$: { emit: (ids: string[], places: { city?: string; province?: string; region?: string }[]) => void; on: (fn: (ids: string[], places: { city?: string; province?: string; region?: string }[]) => void) => void };
  /** The gig picked in the table or on the map (highlighted on both). */
  focus: string | null;
  setFocus: (id: string | null) => void;
  /** A posted gig opened in the right-side gig panel (view / edit), by gig ID. */
  openGig: string | null;
  setOpenGig: (id: string | null) => void;
  /** A gig was edited in the gig panel: simulations showing it reload their gigs (pin text). */
  editedGig: { id: string; n: number } | null;
  gigEdited: (id: string) => void;
  /** A gig being moved on the map (gig panel → Move on map): a draggable pin at lat/lng, by gig ID. */
  moving: { id: string; lat: number; lng: number } | null;
  setMoving: (m: { id: string; lat: number; lng: number } | null) => void;
  /** Post to Hire: the generated batch on the map. */
  hirePins: HirePin[];
  setHirePins: (p: HirePin[]) => void;
  /** Opens the settings panel at Create Post to Hire. */
  hireOpen: number;
  openHire: () => void;
  /** The open Post to Hire card's posts on the map. */
  hireCardPins: HirePin[];
  setHireCardPins: (p: HirePin[]) => void;
  /** A Post to Hire opened in the right-side post panel (view / edit / delete), by post id. */
  openHirePost: string | null;
  setOpenHirePost: (id: string | null) => void;
  /** Goes up when posts are made, edited or deleted: the cards reload. */
  hireChanged: number;
  hireChange: () => void;
  /** Post to Hire: the workers (accounts) were picked by hand for the drawn area (required before Generate). */
  hirePicked: boolean;
  setHirePicked: (b: boolean) => void;
  /** Every Post to Hire card's area (blue dashed outlines). */
  hireAreas: SimArea[];
  setHireAreas: (a: SimArea[]) => void;
  /** The Post to Hire card opened in the sidebar (its area is the area), or null. */
  hireCardOpen: string | null;
  setHireCardOpen: (id: string | null) => void;
  /** A Post to Hire area clicked on the map: the sidebar opens its card. */
  pickedHire: { id: string; n: number } | null;
  pickHire: (id: string) => void;
  /** What the settings panel shows: gig tools, or only Create Post to Hire. */
  panelMode: "gigs" | "hire";
  setPanelMode: (m: "gigs" | "hire") => void;
}


/** A simulation's area on the map. */
export interface SimArea { id: string; name: string; area: LatLng[]; kind?: "gig" | "hire" }

/** Area colours: gig simulations orange, Post to Hire blue (drawing, the area and saved outlines). */
export const GIG_AREA_COLOR = "#f97316";
export const HIRE_AREA_COLOR = "#2563eb";

const Ctx = createContext<MapAreaValue | null>(null);

export function MapAreaProvider({ children }: { children: ReactNode }) {
  const [country, setCountry] = useState<GenCountry>("PH");
  const [area, setArea] = useState<LatLng[] | null>(null);
  const [pins, setPins] = useState<MapPin[]>([]);
  const [posted, setPosted] = useState<Map<string, MapPin>>(new Map());
  const addPosted = (p: MapPin) => setPosted((m) => new Map(m).set(p.id, p));
  const clearPosted = () => setPosted(new Map());
  const [focus, setFocus] = useState<string | null>(null);
  const [openGig, setOpenGigRaw] = useState<string | null>(null);
  const [editedGig, setEditedGig] = useState<{ id: string; n: number } | null>(null);
  const [moving, setMoving] = useState<{ id: string; lat: number; lng: number } | null>(null);
  const [hirePins, setHirePins] = useState<HirePin[]>([]);
  const [hireOpen, setHireOpen] = useState(0);
  const [hireCardPins, setHireCardPins] = useState<HirePin[]>([]);
  const [openHirePost, setOpenHirePostRaw] = useState<string | null>(null);
  // One right panel at a time: opening a gig closes the Post to Hire panel and back.
  const setOpenGig = (id: string | null) => { if (id) setOpenHirePostRaw(null); setOpenGigRaw(id); };
  const setOpenHirePost = (id: string | null) => { if (id) { setOpenGigRaw(null); setMoving(null); } setOpenHirePostRaw(id); };
  const [hireChanged, setHireChanged] = useState(0);
  const hireChange = () => setHireChanged((n) => n + 1);
  const [panelMode, setPanelMode] = useState<"gigs" | "hire">("gigs");
  const [hirePicked, setHirePicked] = useState(false);
  const [hireAreas, setHireAreas] = useState<SimArea[]>([]);
  const [hireCardOpen, setHireCardOpen] = useState<string | null>(null);
  const [pickedHire, setPickedHire] = useState<{ id: string; n: number } | null>(null);
  const pickHire = (id: string) => setPickedHire((p) => ({ id, n: (p?.n ?? 0) + 1 }));
  const openHire = () => { setPanelMode("hire"); setHirePicked(false); setHireOpen((n) => n + 1); };
  const gigEdited = (id: string) => setEditedGig((e) => ({ id, n: (e?.n ?? 0) + 1 }));
  const [hostPool, setHostPool] = useState<PoolHost[] | null>(null);
  const [chosenHosts, setChosenHosts] = useState<string[]>([]);
  const [hostsBusy, setHostsBusy] = useState(false);
  // The workbook sets useRef's .current to its own "use these hosts".
  const useHostsRef = useRef<(ids: string[]) => void>(() => {});
  const [activeSimId, setActiveSimId] = useState<string | null>(null);
  const [simPins, setSimPins] = useState<MapPin[]>([]);
  const [simAreas, setSimAreas] = useState<SimArea[]>([]);
  const [pickedSim, setPickedSim] = useState<{ id: string; n: number } | null>(null);
  const pickSim = (id: string) => setPickedSim((p) => ({ id, n: (p?.n ?? 0) + 1 }));
  type PostedFn = (ids: string[], places: { city?: string; province?: string; region?: string }[]) => void;
  const postedRef = useRef<PostedFn>(() => {});
  const posted$ = useRef({ emit: ((ids, places) => postedRef.current(ids, places)) as PostedFn, on: (fn: PostedFn) => { postedRef.current = fn; } }).current;
  const hostApi = useRef({ use: (ids: string[]) => useHostsRef.current(ids), set: (fn: (ids: string[]) => void) => { useHostsRef.current = fn; } }).current;
  return <Ctx.Provider value={{ country, setCountry, area, setArea, pins, setPins, posted, addPosted, clearPosted, focus, setFocus, openGig, setOpenGig, editedGig, gigEdited, moving, setMoving, hirePins, setHirePins, hireOpen, openHire, panelMode, setPanelMode, hirePicked, setHirePicked, hireAreas, setHireAreas, hireCardOpen, setHireCardOpen, pickedHire, pickHire, hireCardPins, setHireCardPins, openHirePost, setOpenHirePost, hireChanged, hireChange,
    hostPool, setHostPool, chosenHosts, setChosenHosts, hostsBusy, setHostsBusy, hostApi, activeSimId, setActiveSimId, simPins, setSimPins, simAreas, setSimAreas, pickedSim, pickSim, posted$ }}>{children}</Ctx.Provider>;
}

/** The colour of the area being drawn / used: a gig simulation's is orange, a Post to Hire's blue. */
export function areaColorOf(v: MapAreaValue | null): string {
  if (!v) return GIG_AREA_COLOR;
  if (v.activeSimId) return GIG_AREA_COLOR;
  if (v.hireCardOpen || v.panelMode === "hire") return HIRE_AREA_COLOR;
  return GIG_AREA_COLOR;
}

/** Null outside the map page, so the panels still work on their own. */
export const useMapArea = () => useContext(Ctx);

/** Which country (of the ones gigs can be generated in) a point is in, roughly; null for neither. */
export function countryAt(p: LatLng): GenCountry | null {
  const box = (s: number, n: number, w: number, e: number) => p.lat >= s && p.lat <= n && p.lng >= w && p.lng <= e;
  if (box(4.2, 21.6, 116.0, 127.0)) return "PH";
  if (box(24.3, 49.5, -125.0, -66.8) || box(51.0, 71.6, -170.0, -129.9) || box(18.8, 22.4, -160.6, -154.7)) return "US"; // lower 48, Alaska, Hawaii
  return null;
}

/** The middle of an area. */
export const areaCenter = (a: LatLng[]): LatLng => ({ lat: a.reduce((s, p) => s + p.lat, 0) / a.length, lng: a.reduce((s, p) => s + p.lng, 0) / a.length });

/** Width of the settings panel when it's open (the map centres a picked pin in the part that shows). */
export function panelCover(): number {
  if (typeof document === "undefined") return 0;
  const el = document.querySelector(".bg-panel:not(.closed)");
  return el ? el.getBoundingClientRect().width : 0;
}


/** Gigs spaced this far apart read as natural for a neighbourhood: the recommended count uses it. */
export const RECOMMENDED_GAP_M = 250;
/** Hard limit per batch (same as the Generate panel). */
export const MAX_GIGS = 1000;

/**
 * Recommended number of gigs for an area: what fits about RECOMMENDED_GAP_M
 * apart, counting that only part of an area is streets (parks, water, fields).
 */
export function recommendedGigs(km2: number): number {
  const perKm2 = 1e6 / (0.866 * RECOMMENDED_GAP_M * RECOMMENDED_GAP_M); // hexagonal packing
  return Math.max(1, Math.min(MAX_GIGS, Math.round(km2 * perKm2 * 0.5)));
}

/** A circle as a polygon (so everything that takes an area takes it). */
export function circleToPolygon(c: LatLng, radiusM: number, n = 64): LatLng[] {
  const out: LatLng[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    out.push({ lat: c.lat + (radiusM * Math.cos(a)) / 111_320, lng: c.lng + (radiusM * Math.sin(a)) / (111_320 * Math.cos((c.lat * Math.PI) / 180)) });
  }
  return out;
}

/** Areas with more corners than this are circles: no corner handles, redraw to change. */
export const MAX_HANDLES = 24;

export interface CircleDraft { center: LatLng; radiusM: number }
export type DrawMode = "corners" | "circle";
