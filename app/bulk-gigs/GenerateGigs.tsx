"use client";

// Generate gigs: realistic Open Gigs for the hosts chosen in step 1, previewed
// and posted straight from the page (lib/genGigs.ts). Photos are added per
// skill; each photo goes to one random gig of that skill (never reused). Each place is looked
// up on the map once; gigs post several at a time (one at a time per host), and
// the server refuses a gig another admin already posted (same host and title;
// bulk_gig_locks). A country choice limits the gigs to the hosts in it.

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, ChevronDown, ChevronRight, ImagePlus, Loader2, Shuffle, Sparkles, Trash2, X } from "lucide-react";
import Button from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toaster";
import { writeLog } from "@/lib/activitylog";
import { useAuth } from "@/context/AuthContext";
import type { BulkGigRow, ResolvedLocation } from "@/lib/bulkGigs";
import { photoApi, shrinkPhoto } from "@/lib/gigPhotos";
import { auth } from "@/lib/firebase";
import { readApiJson } from "@/lib/apiResponse";
import type { GenPlace } from "@/app/api/admin/bulk-gigs/places/route";
import { AREA_WORD, GEN_COUNTRIES, areasOf, placeInArea, type GenCountry } from "@/lib/genAreas";
import { distanceM, generateGigs, minPay, takenKey, usableSkills, type GenGig, type GenHost } from "@/lib/genGigs";
import type { HostGigsResult } from "@/app/api/admin/bulk-gigs/host-gigs/route";
import { callRow } from "./bulkUi";
import { hostsFromFound, toRow } from "./genHosts";
import { RECOMMENDED_GAP_M, SIM_SCHEDULE, inPolygon, polygonBounds, polygonKm2, recommendedGigs, useMapArea, whenText, type MapPin } from "./mapArea";
import { HAS_GOOGLE_KEY, osmAddressesAt, osmAreaBounds, osmStreetPlaces } from "./osmFallback";
import { crowdOf, crowdedPoints, freeOf, onStreets } from "./crowd";
import { middleOf, weatherAt, weatherFor } from "./weather";
import { simZone, toZone } from "./simEngine";
import { libraryApi, type LibPick } from "./libraryApi";

const MAX_GEN = 1000;
/** Gigs posted at the same time (never two for one host at once). */
const PARALLEL = 6;
/** AI photos made at the same time (one per gig, after Generate). */
const IMAGE_PARALLEL = 4;
/** The map lookup allows about one request per second. */
const LOOKUP_SPACING_MS = 1100;
/** Generated gigs are at least this far apart. */
const MIN_APART_M = 500;
/** In a drawn area the gap shrinks to fit all the gigs, but never below this. */
const MIN_GAP_M = 30;
const MAX_PHOTOS_PER_SKILL = 100;
const IS_PROD = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === "giggre-prod";
const COUNTRIES = GEN_COUNTRIES;
type Country = GenCountry;
/** Points looked up per gig at most (water, fields and neighbouring areas give none). */
const POINTS_PER_GIG = 5;
/** Share of points picked near addresses already found, and how near. */
const NEAR_FOUND_SHARE = 0.6;
const NEAR_FOUND_M = 5000;
const SHOWN = 8;

type St =
  | { state: "ready" }
  | { state: "posting" }
  | { state: "posted"; gigId: string }
  | { state: "duplicate"; message: string }
  | { state: "failed"; errors: string[] };

interface Photo { file: File; url: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
const spotKey = (g: GenGig) => `${g.lat.toFixed(7)},${g.lng.toFixed(7)}`;
const money = (g: GenGig) => `${g.currencyCode === "PHP" ? "₱" : "$"}${g.amount.toLocaleString()}${g.payType === "hourly" ? "/hr" : ""}`;
const when = (ms: number | null) => (ms == null ? "Flexible" : new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
/** Stable number from a gig id, so photo choices don't jump around on re-render. */
const hashId = (id: string) => { let h = 2166136261; for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h; };

type Bounds = { south: number; west: number; north: number; east: number };

/** A province's / state's bounding box, and the name Google gives it (api/admin/bulk-gigs/places). */
async function areaBounds(country: Country, name: string): Promise<{ bounds: Bounds; name: string }> {
  if (!HAS_GOOGLE_KEY) return osmAreaBounds(country, name); // local testing without a Google key
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin/bulk-gigs/places", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ area: { country, name } }),
  });
  const data = await readApiJson<{ bounds?: Bounds; name?: string }>(res);
  if (!res.ok || !data.bounds) throw new Error(data.error ?? `Couldn't look up ${name} (HTTP ${res.status}).`);
  return { bounds: data.bounds, name: data.name ?? name };
}

/** Real street addresses at the given points, or null where there's none (api/admin/bulk-gigs/places). */
async function addressesAt(points: { lat: number; lng: number }[], stop?: () => boolean, onEach?: (n: number) => void): Promise<(GenPlace | null)[]> {
  if (!HAS_GOOGLE_KEY) return osmAddressesAt(points, onEach, stop); // local testing without a Google key
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin/bulk-gigs/places", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ points }),
  });
  const data = await readApiJson<{ places?: (GenPlace | null)[] }>(res);
  if (!res.ok) throw new Error(data.error ?? `Address lookup failed (HTTP ${res.status}).`);
  return data.places ?? [];
}

/** A random point up to `maxM` metres from `c`, spread evenly over the circle. */
function randomPointNear(c: { lat: number; lng: number }, maxM: number) {
  const d = Math.sqrt(Math.random()) * maxM;
  const a = Math.random() * 2 * Math.PI;
  return { lat: c.lat + (d * Math.cos(a)) / 111_320, lng: c.lng + (d * Math.sin(a)) / (111_320 * Math.cos((c.lat * Math.PI) / 180)) };
}

/** A random point in a bounding box (one crossing the date line, e.g. Alaska, included). */
function randomPointIn(b: Bounds) {
  const east = b.east < b.west ? b.east + 360 : b.east;
  const lng = b.west + Math.random() * (east - b.west);
  return { lat: b.south + Math.random() * (b.north - b.south), lng: lng > 180 ? lng - 360 : lng };
}

export default function GenerateGigs({ found, skills }: { found: HostGigsResult | null; skills: string[] | null }) {
  const { user } = useAuth();
  // No default: the drawn area fills in a recommended number, which the admin can change.
  const [count, setCount] = useState<number | null>(null);
  const [flexiblePct, setFlexiblePct] = useState(30);
  /** Philippine gigs: share written in Tagalog. */
  const [tagalogPct, setTagalogPct] = useState(80);
  const [daysAhead, setDaysAhead] = useState(60);
  // On the map page the country and the drawn area come from the map (mapArea.tsx).
  const mapCtx = useMapArea();
  const [ownCountry, setOwnCountry] = useState<Country>("PH");
  const country: Country = mapCtx?.country ?? ownCountry;
  const setCountry = mapCtx?.setCountry ?? setOwnCountry;
  const drawn = mapCtx?.area ?? null;
  const [area, setArea] = useState(areasOf("PH")[0]);
  // Keep the province / state valid when the map switches country.
  useEffect(() => { if (!areasOf(country).includes(area)) setArea(areasOf(country)[0]); }, [country]); // eslint-disable-line react-hooks/exhaustive-deps
  const [gigs, setGigs] = useState<GenGig[]>([]);
  // A gig picked on the map: open its skill group, show it, and scroll to its row.
  const focus = mapCtx?.focus ?? null;
  useEffect(() => {
    const g = focus ? gigs.find((x) => x.id === focus) : null;
    if (!g) return;
    setOpen((s) => new Set(s).add(g.skill));
    setShowAll((s) => new Set(s).add(g.skill));
    setTimeout(() => document.getElementById(`gg-row-${g.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const recommended = drawn ? recommendedGigs(polygonKm2(drawn)) : null;
  // A new or changed area puts its recommended number in the box.
  useEffect(() => { if (recommended != null) setCount(recommended); }, [recommended]);

  const [status, setStatus] = useState<Map<string, St>>(new Map());
  const [photos, setPhotos] = useState<Map<string, Photo[]>>(new Map());
  // One library photo per gig (image library: reused per skill, or made new from the title and description), right after Generate.
  const [aiPhotos, setAiPhotos] = useState<Map<string, LibPick>>(new Map());
  const [aiOn, setAiOn] = useState(true);
  const [aiFailed, setAiFailed] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState(false);
  const stopRef = useRef(false);
  const pickFor = useRef<string>("");
  const photoInput = useRef<HTMLInputElement>(null);

  // Object URLs of the photo previews are released when photos go.
  useEffect(() => () => { for (const list of photos.values()) for (const p of list) URL.revokeObjectURL(p.url); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** The chosen hosts, with their gig locations, currency and open gigs' title + day. */
  const hosts: GenHost[] = useMemo(() => hostsFromFound(found), [found]);
  const inCountry = (c: Country) => hosts.filter((h) => h.countryCode === c).length;
  // Hosts post only in their own country, so the country picks the hosts; the area picks where.
  const located = hosts.filter((h) => h.countryCode === country);
  const usable = useMemo(() => usableSkills(skills ?? []), [skills]);
  const unverified = located.filter((h) => h.maxPay != null);
  const blocked = unverified.filter((h) => h.maxPay! < minPay(h.currencyCode));

  // ── Photos: each one goes to ONE random gig of its skill ─────────────────
  // A photo shows the actual job, so it must not repeat across gigs: the
  // skill's gigs are put in a random (but stable) order and photo 1 goes to
  // the first, photo 2 to the second… Gigs past the last photo post without.
  const photosFor = useMemo(() => {
    const out = new Map<string, Photo[]>();
    const bySkill = new Map<string, GenGig[]>();
    for (const g of gigs) bySkill.set(g.skill, [...(bySkill.get(g.skill) ?? []), g]);
    for (const [skill, list] of bySkill) {
      const pool = photos.get(skill) ?? [];
      if (!pool.length) continue;
      const order = [...list].sort((a, b) => hashId(a.id) - hashId(b.id));
      pool.forEach((p, i) => { if (order[i]) out.set(order[i].id, [p]); });
    }
    return out;
  }, [gigs, photos]);
  /** The photo a gig shows: a hand-added one wins, else its library photo. */
  const thumbOf = (id: string) => photosFor.get(id)?.[0]?.url ?? aiPhotos.get(id)?.url;
  const hasPhoto = (id: string) => photosFor.has(id) || aiPhotos.has(id);

  // ── Library photos: one per gig ──────────────────────────────────────────
  // Each gig takes a photo from the image library of its skill: new ones are
  // made (and saved there) while the library is small or every photo was used
  // within 50 miles already; otherwise a library photo not used within 50 miles.
  // "Images 3/100…" before posting; Stop keeps what's done.
  const makeImages = async (list: GenGig[], fresh = false) => {
    const todo = (fresh ? list : list.filter((g) => !aiPhotos.has(g.id))).filter((g) => !photosFor.has(g.id));
    if (!todo.length) return;
    stopRef.current = false;
    let done = 0, failed = 0, made = 0, lastError = "";
    const total = todo.length;
    const queue = [...todo];
    const label = () => `Images ${done}/${total}… (${made} new, ${done - made - failed} from the library)`;
    setBusy(label());
    await Promise.all(Array.from({ length: Math.min(IMAGE_PARALLEL, queue.length) }, async () => {
      while (queue.length && !stopRef.current) {
        const g = queue.shift()!;
        try {
          const pick = await libraryApi.pick(g);
          if (!pick) throw new Error("No photo in the library for this skill yet.");
          if (pick.made) made++;
          setAiPhotos((m) => new Map(m).set(g.id, pick));
        } catch (e: any) {
          failed++; lastError = String(e?.message ?? e);
          if (/GEMINI_API_KEY/.test(lastError)) { queue.length = 0; }
        } finally {
          done++;
          setBusy(label());
        }
      }
    }));
    // Everything not done counts: a missing key stops the rest, Stop too.
    const without = total - (done - failed);
    setAiFailed(without);
    if (without) toast.warning(`${plural(without, "gig")} without a photo`, `${lastError || "Stopped."} They post without one, or press Get images again.`);
  };

  const addPhotos = (skill: string, files: File[]) => {
    const imgs = files.filter((f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type));
    if (imgs.length < files.length) toast.warning("Some files skipped", "Use JPG, PNG, WebP or GIF photos.");
    setPhotos((m) => {
      const n = new Map(m);
      const cur = n.get(skill) ?? [];
      const room = MAX_PHOTOS_PER_SKILL - cur.length;
      if (imgs.length > room) toast.warning(`At most ${MAX_PHOTOS_PER_SKILL} photos per skill`, "The extra photos were skipped.");
      n.set(skill, [...cur, ...imgs.slice(0, Math.max(0, room)).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
      return n;
    });
  };
  const removePhoto = (skill: string, i: number) => setPhotos((m) => {
    const n = new Map(m);
    const cur = [...(n.get(skill) ?? [])];
    const [gone] = cur.splice(i, 1);
    if (gone) URL.revokeObjectURL(gone.url);
    n.set(skill, cur);
    return n;
  });

  // ── Generate ─────────────────────────────────────────────────────────────
  const generate = async () => {
    if (busy) return;
    stopRef.current = false;
    try {
      if (!count) throw new Error("Enter how many gigs to make.");
      // A drawn area on the map: each gig's job fits the weather of its day there (weather.ts).
      if (drawn) setBusy("Checking the weather in the drawn area…");
      const weather = drawn ? weatherFor(await weatherAt(middleOf(drawn))) : undefined;
      let list = generateGigs(Math.min(MAX_GEN, Math.max(1, count)), located, skills ?? [], { ...(mapCtx ? SIM_SCHEDULE : { flexiblePct, daysAhead }), tagalogPct: country === "PH" ? tagalogPct : 0, weather });
      // On the map page (gig simulations) the times (7 am–6 pm) are in the area's country, whatever this computer's clock.
      if (mapCtx) for (const g of list) if (g.scheduledAt != null) g.scheduledAt = toZone(g.scheduledAt, simZone(country));

      // Real places: each gig gets a random real street address in the
      // chosen province / state, at least 500 m from every other gig.
      // Live preview on the map: each gig shows up (grey, not posted) as soon as
      // it has a place, while the rest are still being looked up.
      const placedIds = new Set<string>();
      const showPlaced = () => mapCtx?.setPins(list.filter((g) => placedIds.has(g.id)).map((g) => pinOf(g)));
      mapCtx?.setPins([]);

      // A drawn area on the map wins over the province / state.
      const where = drawn ? "the drawn area" : area;
      setBusy(`Looking up ${where}…`);
      const { bounds, name: learned } = drawn ? { bounds: polygonBounds(drawn), name: undefined } : await areaBounds(country, area);
      const inside = (pt: { lat: number; lng: number }) => !drawn || inPolygon(pt, drawn);
      const used: { lat: number; lng: number }[] = [];
      // Gap between gigs: 500 m for a province / state. In a drawn area it fits
      // the area to the number of gigs (all of them should fit), and shrinks
      // further if the streets there run out.
      let gap = drawn
        ? Math.round(Math.min(MIN_APART_M, Math.max(MIN_GAP_M, 0.6 * Math.sqrt((polygonKm2(drawn) * 1e6) / list.length))))
        : MIN_APART_M;
      const apart = (pt: { lat: number; lng: number }, more: { lat: number; lng: number }[] = []) =>
        used.every((u) => distanceM(u, pt) >= gap) && more.every((u) => distanceM(u, pt) >= gap);
      const pending = [...list];
      const budget = list.length * POINTS_PER_GIG + 200;
      let sent = 0, lookupFailed = false;

      // A drawn area: gigs go where people are (buildings, shops; crowd.ts),
      // picked at random by how crowded each part is, not spread by distance.
      // Only the same spot twice is avoided.
      if (drawn) {
        setBusy("Finding where people are in the drawn area (up to a minute)…");
        const crowd = await crowdOf(drawn);
        // Test map (no Google key): every street in the area in one request, for the addresses.
        const streets = HAS_GOOGLE_KEY ? null : await osmStreetPlaces(drawn).catch(() => null);
        for (let round = 0; round < 8 && pending.length && !stopRef.current; round++) {
          const k = HAS_GOOGLE_KEY ? Math.min(60, pending.length * 2 + 4) : streets ? pending.length * 2 + 4 : Math.min(3, pending.length * 2);
          const pts = crowdedPoints(crowd, drawn, k);
          setBusy(`Finding street addresses where people are: ${list.length - pending.length}/${list.length}…`);
          let found: (GenPlace | null)[] = [];
          if (streets) found = onStreets(pts, streets);
          else try { found = await addressesAt(pts, () => stopRef.current); } catch { lookupFailed = true; break; }
          for (const p of found) {
            if (!pending.length) break;
            if (!p || !inside(p) || (p.place.countryCode && p.place.countryCode !== country) || !freeOf(p, used)) continue;
            const g = pending.shift()!;
            used.push(p);
            Object.assign(g, { address: p.address, lat: p.lat, lng: p.lng, place: p.place });
            placedIds.add(g.id);
          }
          showPlaced();
        }
        sent = budget; // done: skip the spot-by-spot lookup (province / state only)
      }

      while (pending.length && sent < budget && !stopRef.current) {
        const want = HAS_GOOGLE_KEY ? Math.min(60, Math.max(20, pending.length * 2)) : Math.min(3, pending.length * 2);
        const points: { lat: number; lng: number }[] = [];
        for (let tries = 0; points.length < want && tries < want * 50; tries++) {
          // Most points near addresses already found (people live in towns, not
          // deserts or the sea), the rest anywhere in the area.
          const pt = used.length && Math.random() < NEAR_FOUND_SHARE ? randomPointNear(used[Math.floor(Math.random() * used.length)], drawn ? Math.max(gap * 4, 300) : NEAR_FOUND_M) : randomPointIn(bounds);
          if (inside(pt) && apart(pt, points)) points.push(pt);
        }
        if (!points.length) {
          // No room left at this gap: a drawn area tightens it and tries again.
          if (drawn && gap > MIN_GAP_M) { gap = Math.max(MIN_GAP_M, Math.round(gap * 0.7)); continue; }
          break;
        }
        sent += points.length;
        setBusy(`Finding street addresses in ${where}: ${list.length - pending.length}/${list.length}…`);
        let found: (GenPlace | null)[] = [];
        const doneNow = list.length - pending.length;
        try { found = await addressesAt(points, () => stopRef.current, (n) => setBusy(`Finding street addresses in ${where}: ${doneNow}/${list.length} found · checking spot ${n}/${points.length}…`)); } catch { lookupFailed = true; break; }
        const before = pending.length;
        for (const p of found) {
          if (!pending.length) break;
          if (!p) continue;
          const ok = drawn ? inside(p) && (!p.place.countryCode || p.place.countryCode === country) : placeInArea(p.place, country, area, learned);
          if (!ok || !apart(p)) continue;
          const g = pending.shift()!;
          used.push(p);
          Object.assign(g, { address: p.address, lat: p.lat, lng: p.lng, place: p.place });
          placedIds.add(g.id);
        }
        showPlaced();
        // A whole round with nothing new: the streets there are taken at this gap.
        if (drawn && pending.length === before && gap > MIN_GAP_M) gap = Math.max(MIN_GAP_M, Math.round(gap * 0.7));
      }
      // A gig without its own spaced-out place is left out.
      const made = list.length;
      const left = new Set(pending.map((g) => g.id));
      list = list.filter((g) => !left.has(g.id));
      if (left.size) {
        toast.warning(`${plural(left.size, "gig")} left out`, lookupFailed
          ? "An address lookup failed. Generate again to retry."
          : drawn ? `Not enough street addresses were found where people are in ${where}. Generate again or draw a bigger area.`
          : `Not enough street addresses at least ${gap} m apart were found in ${where}. Try fewer gigs or a bigger ${AREA_WORD[country].toLowerCase()}.`);
      }

      setGigs(list);
      setStatus(new Map(list.map((g) => [g.id, { state: "ready" }])));
      setAiPhotos(new Map()); setAiFailed(0);
      setOpen(new Set());
      setShowAll(new Set());
      // Then one AI photo per gig, before posting.
      if (aiOn && list.length && !stopRef.current) await makeImages(list, true);
      if (made < (count ?? 0)) toast.warning(`Only ${plural(made, "gig")} made`, `Each host gets a title only once (no duplicates), and the chosen hosts ran out of titles. Choose more hosts in ${COUNTRIES[country]} for more gigs.`);
    } catch (e: any) {
      // Put the previous batch's pins back.
      mapCtx?.setPins(gigs.filter((g) => g.lat || g.lng).map((g) => pinOf(g, status.get(g.id))));
      toast.error("Couldn't generate gigs", e.message);
    } finally {
      setBusy("");
    }
  };

  const removeGig = (id: string) => setGigs((xs) => xs.filter((g) => g.id !== id));
  const removeSkill = (skill: string) => setGigs((xs) => xs.filter((g) => g.skill !== skill));

  // ── Post ─────────────────────────────────────────────────────────────────
  const setSt = (id: string, st: St) => setStatus((m) => new Map(m).set(id, st));

  // ── Map pins: the batch with each gig's status; posted ones stay on the map ──
  const pinOf = (g: GenGig, st?: St): MapPin => ({
    id: g.id, lat: g.lat, lng: g.lng, title: g.title, host: g.hostName || g.hostEmail, address: g.address,
    pay: money(g), when: whenText(g.scheduledAt, mapCtx ? simZone(country) : undefined),
    state: st?.state ?? "ready",
    gigId: st?.state === "posted" ? st.gigId : undefined,
    note: st?.state === "failed" ? st.errors[0] : st?.state === "duplicate" ? st.message : undefined,
  });
  useEffect(() => {
    if (!mapCtx) return;
    mapCtx.setPins(gigs.filter((g) => g.lat || g.lng).map((g) => pinOf(g, status.get(g.id))));
    for (const g of gigs) { const st = status.get(g.id); if (st?.state === "posted" && !mapCtx.posted.has(g.id)) mapCtx.addPosted(pinOf(g, st)); }
  }, [gigs, status]); // eslint-disable-line react-hooks/exhaustive-deps
  const toPost = gigs.filter((g) => status.get(g.id)?.state === "ready" || status.get(g.id)?.state === "failed");

  const post = async () => {
    setConfirm(false);
    if (busy || !toPost.length) return;
    stopRef.current = false;
    const batchId = `gen_${Date.now()}`;
    const timeZone = mapCtx ? simZone(country) : Intl.DateTimeFormat().resolvedOptions().timeZone;
    const list = [...toPost];
    let posted = 0, failed = 0, dups = 0;
    const postedIds: string[] = [];
    const postedPlaces: { city?: string; province?: string; region?: string }[] = [];
    try {
      // 1. Look up each place once (with the first gig there, which also checks it).
      const places = new Map<string, ResolvedLocation | string[]>();
      // Real places found when generating already know their city/country.
      for (const g of list) if (g.place) places.set(spotKey(g), { lat: g.lat, lng: g.lng, address: g.address, place: g.place });
      const firsts = [...new Map(list.filter((g) => !places.has(spotKey(g))).map((g) => [spotKey(g), g])).values()];
      for (let i = 0; i < firsts.length; i++) {
        if (stopRef.current) break;
        setBusy(`Looking up places ${i + 1}/${firsts.length}…`);
        const started = Date.now();
        const r = await callRow({ row: toRow(firsts[i]), create: false }).catch((e) => ({ ok: false, errors: [e.message] } as Awaited<ReturnType<typeof callRow>>));
        const loc = r.ok && r.preview ? r.preview.location : r.resolved;
        places.set(spotKey(firsts[i]), loc ?? (r.errors?.length ? r.errors : ["Couldn't find this place on the map."]));
        const wait = LOOKUP_SPACING_MS - (Date.now() - started);
        if (wait > 0 && i < firsts.length - 1) await sleep(wait);
      }

      // 2. Post, several at a time, one at a time per host.
      const queue = list.filter((g) => !stopRef.current && places.has(spotKey(g)));
      const hostBusy = new Set<string>();
      const shrunk = new Map<File, Promise<Blob>>();
      const total = queue.length;
      let done = 0;
      const one = async (g: GenGig) => {
        const place = places.get(spotKey(g))!;
        if (Array.isArray(place)) { failed++; setSt(g.id, { state: "failed", errors: place }); return; }
        setSt(g.id, { state: "posting" });
        const uploaded: string[] = [];
        const urls: string[] = [];
        try {
          for (const p of photosFor.get(g.id) ?? []) {
            if (!shrunk.has(p.file)) shrunk.set(p.file, shrinkPhoto(p.file));
            const r = await photoApi("POST", `hostId=${encodeURIComponent(g.hostId)}`, await shrunk.get(p.file)!);
            if (r.url && r.path) { urls.push(r.url); uploaded.push(r.path); }
          }
          // No hand-added photo: the gig's own copy of its library photo.
          const lib = !photosFor.has(g.id) ? aiPhotos.get(g.id) : undefined;
          if (lib) {
            const r = await libraryApi.use(lib.id, g.hostId).catch(() => null);
            if (r) { urls.push(r.url); uploaded.push(r.path); }
          }
          const r = await callRow({ row: toRow(g), create: true, resolved: place, generated: true, lockTitle: g.lockTitle, timeZone, batchId, images: urls });
          if (r.ok && r.gigId) {
            posted++; postedIds.push(r.gigId);
            postedPlaces.push({ city: g.place?.city, province: g.place?.province, region: g.place?.region });
            setSt(g.id, { state: "posted", gigId: r.gigId });
            return;
          }
          await Promise.all(uploaded.map((path) => photoApi("DELETE", `path=${encodeURIComponent(path)}`).catch(() => {})));
          if (r.duplicate) { dups++; setSt(g.id, { state: "duplicate", message: r.errors?.[0] ?? "Already posted." }); }
          else { failed++; setSt(g.id, { state: "failed", errors: r.errors?.length ? r.errors : ["Posting failed."] }); }
        } catch (e: any) {
          await Promise.all(uploaded.map((path) => photoApi("DELETE", `path=${encodeURIComponent(path)}`).catch(() => {})));
          failed++;
          setSt(g.id, { state: "failed", errors: [e.message ?? "Posting failed."] });
        }
      };
      setBusy(`Posting 0/${total}…`);
      await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
        while (queue.length && !stopRef.current) {
          const i = queue.findIndex((g) => !hostBusy.has(g.hostId));
          if (i < 0) { await sleep(120); continue; }
          const [g] = queue.splice(i, 1);
          hostBusy.add(g.hostId);
          try { await one(g); } finally { hostBusy.delete(g.hostId); setBusy(`Posting ${++done}/${total}…`); }
        }
      }));
    } finally {
      setBusy("");
    }

    // The map page keeps posted gigs in a gig simulation (a new one, or the one open).
    if (postedIds.length) mapCtx?.posted$.emit(postedIds, postedPlaces);
    if (user && posted) {
      await writeLog({
        actorId: user.uid, actorName: user.displayName ?? user.email ?? "Admin", actorEmail: user.email ?? undefined, module: "gig_management",
        action: "gig_created", description: `Generated and posted ${plural(posted, "Open Gig")}`, targetId: batchId, targetName: "Generate gigs",
      }).catch(() => {});
    }
    const parts = [dups ? `${plural(dups, "duplicate")} skipped` : "", failed ? `${failed} failed` : "", stopRef.current ? "stopped" : ""].filter(Boolean).join(", ");
    if (posted) toast.success(`${plural(posted, "gig")} posted`, parts || undefined);
    else toast.error("Nothing was posted", parts || undefined);
  };

  // ── View ─────────────────────────────────────────────────────────────────
  const counts = { posted: 0, failed: 0, duplicate: 0, posting: 0 };
  for (const g of gigs) { const s = status.get(g.id)?.state; if (s && s in counts) counts[s as keyof typeof counts]++; }
  const groups = useMemo(() => {
    const m = new Map<string, GenGig[]>();
    for (const g of gigs) m.set(g.skill, [...(m.get(g.skill) ?? []), g]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [gigs]);
  const withPhotos = gigs.filter((g) => hasPhoto(g.id)).length;
  const hostsUsed = new Set(gigs.map((g) => g.hostId)).size;
  const ready = !!found && located.length > 0 && usable.length > 0;

  return (
    <section className="dh-step">
      <style>{`
        .gg-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 10px; font-size: 12.5px; color: var(--text-secondary); }
        .gg-row input[type=number] { width: 90px; font: inherit; font-size: 13px; padding: 6px 8px; border-radius: var(--radius-sm, 8px); border: 1px solid var(--border); background: var(--bg-elevated); color: var(--text-primary); }
        .gg-sum { display: flex; gap: 6px; flex-wrap: wrap; margin: 12px 0 4px; }
        .gg-group { border: 1px solid var(--border); border-radius: var(--radius-sm, 8px); margin-top: 8px; overflow: hidden; }
        .gg-gh { display: flex; align-items: center; gap: 8px; padding: 9px 12px; background: var(--bg-elevated); font-size: 13px; flex-wrap: wrap; }
        .gg-gh .nm { font-weight: 600; color: var(--text-primary); display: inline-flex; align-items: center; gap: 4px; cursor: pointer; background: none; border: 0; padding: 0; font: inherit; }
        .gg-gh .sp { margin-left: auto; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .gg-thumbs { display: flex; gap: 4px; flex-wrap: wrap; }
        .gg-thumb { position: relative; width: 34px; height: 34px; border-radius: 6px; overflow: hidden; border: 1px solid var(--border); }
        .gg-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .gg-thumb button { position: absolute; top: 0; right: 0; background: rgba(0,0,0,.55); color: #fff; border: 0; padding: 1px; display: none; }
        .gg-thumb:hover button { display: flex; }
        .gg-add { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding: 5px 9px; border-radius: 6px; border: 1px dashed var(--border); background: transparent; color: var(--text-secondary); cursor: pointer; }
        .gg-add:hover, .gg-add.over { border-color: var(--blue); color: var(--blue); }
        .gg-x { display: inline-flex; padding: 3px; border-radius: 6px; color: var(--text-muted); background: none; border: 0; cursor: pointer; }
        .gg-x:hover { color: var(--red); }
        .gg-group .wb-table td { font-size: 12px; }
        .gg-tr { cursor: pointer; }
        .gg-tr:hover td { background: var(--bg-elevated); }
        .gg-tr.on td { background: color-mix(in srgb, var(--blue) 12%, transparent); }
        .gg-more { display: block; width: 100%; padding: 7px; font-size: 12px; color: var(--blue); background: none; border: 0; border-top: 1px solid var(--border); cursor: pointer; }
      `}</style>
      <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden
        onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; if (pickFor.current) addPhotos(pickFor.current, fs); }} />

      <div className="dh-head">
        <span className="dh-num"><Sparkles size={14} /></span>
        <div className="txt">
          <h3>Generate gigs</h3>
          <p>
            Realistic gigs for the hosts chosen in step 1, each at a random real street address in the province or state you choose, with matching skills, pay in their currency, and Flexible or dated schedules.
            Check them here, add photos per skill if you like, then post. Pick a country to post only there. A host never gets the same title twice, and a gig another admin already posted (same host and title) is skipped.
          </p>
        </div>
      </div>

      {!found || !hosts.length ? (
        <p className="wb-note" style={{ marginTop: 10 }}>Choose hosts in step 1 and click <b>Use hosts</b> first.</p>
      ) : (
        <>
          {IS_PROD && (
            <div className="wb-warn" style={{ marginTop: 10 }}><AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
              This is the live app: real workers will see these gigs and can apply to them.</div>
          )}
          <div className="gg-row">
            {!mapCtx && <label>Country
              <select className="wb-sort" style={{ marginLeft: 6 }} value={country} disabled={!!busy} onChange={(e) => { const c = e.target.value as Country; setCountry(c); setArea(areasOf(c)[0]); }}>
                {(Object.keys(COUNTRIES) as Country[]).map((c) => <option key={c} value={c}>{COUNTRIES[c]} ({plural(inCountry(c), "host")})</option>)}
              </select>
            </label>}
            {mapCtx && <span>{COUNTRIES[country]} ({plural(inCountry(country), "host")})</span>}
            {drawn ? <span className="wb-chip new">Area drawn on the map</span> : <label>{AREA_WORD[country]}
              <select className="wb-sort" style={{ marginLeft: 6 }} value={area} disabled={!!busy} onChange={(e) => setArea(e.target.value)}>
                {areasOf(country).map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>}
            {country === "PH" && (
              <label>Tagalog <input type="range" min={0} max={100} step={10} value={tagalogPct} disabled={!!busy}
                onChange={(e) => setTagalogPct(Number(e.target.value))} style={{ width: 110, verticalAlign: "middle" }} /> {tagalogPct}% of gigs</label>
            )}
          </div>
          <div className="gg-row">
            <label>Gigs <input type="number" min={1} max={MAX_GEN} value={count ?? ""} placeholder={drawn ? "" : "How many?"} disabled={!!busy}
              onChange={(e) => setCount(e.target.value === "" ? null : Math.min(MAX_GEN, Math.max(1, Math.round(Number(e.target.value) || 1))))} /></label>
            <span>for {plural(located.length, "host")} · {plural(usable.length, "skill")}</span>
            {recommended != null && (
              <span className="wb-note" style={{ flexBasis: "100%" }}>
                Recommended for the drawn area: <b>{plural(recommended, "gig")}</b> (about {RECOMMENDED_GAP_M} m apart).
                {count != null && count !== recommended && <> <button type="button" className="dh-link" onClick={() => setCount(recommended)}>Use {recommended}</button></>}
                {count != null && count > recommended && <> More than that is fine: they're placed closer together.</>}
              </span>
            )}
            {recommended == null && !count && <span className="wb-note" style={{ flexBasis: "100%" }}>Draw a circle or an area on the map for a recommended number, or type one.</span>}
            <label title="After Generate, each gig gets a photo from the image library of its skill. While a skill has few photos, new ones are made with AI (a few cents each) and saved there for later.">
              <input type="checkbox" checked={aiOn} disabled={!!busy} onChange={(e) => setAiOn(e.target.checked)} /> Photo per gig (image library)
            </label>
            <Button variant={gigs.length ? "secondary" : "primary"} size="sm" icon={gigs.length ? Shuffle : Sparkles} disabled={!ready || !!busy || !count} onClick={generate}>
              {gigs.length ? "Generate again" : "Generate"}
            </Button>
            {busy && !gigs.length && <><Button variant="ghost" size="sm" onClick={() => { stopRef.current = true; }}>Stop</Button><span className="wb-note">{busy}</span></>}
            {!HAS_GOOGLE_KEY && !busy && <span className="wb-note">Test mode (OpenStreetMap): about 1 address per second, so try 5–20 gigs.</span>}
          </div>
          {/* On the map page the simulation sets the schedules (SIM_SCHEDULE). */}
          {!mapCtx && (
          <div className="gg-row">
            <label>Flexible <input type="range" min={0} max={100} step={5} value={flexiblePct} disabled={!!busy}
              onChange={(e) => setFlexiblePct(Number(e.target.value))} style={{ width: 110, verticalAlign: "middle" }} /> {flexiblePct}% of gigs</label>
            <label>Dated gigs within
              <select className="wb-sort" style={{ marginLeft: 6 }} value={daysAhead} disabled={!!busy || flexiblePct === 100} onChange={(e) => setDaysAhead(Number(e.target.value))}>
                <option value={14}>the next 2 weeks</option>
                <option value={30}>the next month</option>
                <option value={60}>the next 2 months</option>
                <option value={90}>the next 3 months</option>
              </select>
            </label>
          </div>
          )}
          <div className="gg-row" style={{ marginTop: 4 }}>
            <span className="wb-note">Gigs go to the chosen hosts in {COUNTRIES[country]} (hosts can only post in their own country), each at a random real street address in {drawn ? "the area drawn on the map, spaced to fit it" : <>{area}, at least {MIN_APART_M} m apart</>}.</span>
            {unverified.length > 0 && (
              <span className="wb-note">
                {plural(unverified.length - blocked.length, "unverified host")}: pay kept under their limit
                {blocked.length > 0 && <> · {plural(blocked.length, "host")} left out (limit reached)</>}.
              </span>
            )}
            {hosts.length > 0 && !located.length && <span className="wb-note">None of the chosen hosts is in {COUNTRIES[country]}. Choose hosts there in step 1.</span>}
            {skills && !usable.length && <span className="wb-note">No skill in the library matches a kind of work the generator knows.</span>}
          </div>

          {gigs.length > 0 && (
            <>
              <div className="gg-sum">
                <span className="wb-chip new">{plural(gigs.length, "gig")}</span>
                <span className="wb-chip">{plural(hostsUsed, "host")}</span>
                <span className="wb-chip">{plural(groups.length, "skill")}</span>
                <span className="wb-chip">{withPhotos} with photos</span>
                {!busy && gigs.some((g) => !hasPhoto(g.id) && status.get(g.id)?.state !== "posted") && (
                  <button type="button" className="dh-link" onClick={() => makeImages(gigs.filter((g) => !hasPhoto(g.id) && status.get(g.id)?.state !== "posted")).finally(() => setBusy(""))}>
                    <Sparkles size={12} style={{ verticalAlign: -2 }} /> Get images ({gigs.filter((g) => !hasPhoto(g.id) && status.get(g.id)?.state !== "posted").length} without)
                  </button>
                )}
                {counts.posted > 0 && <span className="wb-chip" style={{ color: "var(--green)" }}><CheckCircle size={12} /> {counts.posted} posted</span>}
                {counts.duplicate > 0 && <span className="wb-chip chg">{counts.duplicate} already posted</span>}
                {counts.failed > 0 && <span className="wb-chip err"><AlertTriangle size={12} /> {counts.failed} failed</span>}
              </div>
              <p className="wb-note" style={{ margin: "4px 0 0" }}>Add photos to a skill and each photo goes to one random gig of that skill, never repeated. Add as many photos as gigs to cover them all; the rest post without a photo.</p>

              {groups.map(([skill, list]) => {
                const isOpen = open.has(skill);
                const shown = showAll.has(skill) ? list : list.slice(0, SHOWN);
                const pics = photos.get(skill) ?? [];
                return (
                  <div key={skill} className="gg-group">
                    <div className="gg-gh">
                      <button type="button" className="nm" onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(skill)) n.delete(skill); else n.add(skill); return n; })}>
                        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {skill}
                      </button>
                      <span className="wb-note">{plural(list.length, "gig")}{pics.length ? ` · ${list.filter((g) => photosFor.has(g.id)).length} with photos` : ""}</span>
                      <span className="sp">
                        <span className="gg-thumbs">
                          {pics.map((p, i) => (
                            <span key={p.url} className="gg-thumb" title={p.file.name}>
                              <img src={p.url} alt={p.file.name} />
                              {!busy && <button type="button" aria-label={`Remove ${p.file.name}`} onClick={() => removePhoto(skill, i)}><X size={10} /></button>}
                            </span>
                          ))}
                        </span>
                        <button type="button" className="gg-add" disabled={!!busy || pics.length >= MAX_PHOTOS_PER_SKILL}
                          onClick={() => { pickFor.current = skill; photoInput.current?.click(); }}
                          onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add("over"); }}
                          onDragLeave={(e) => e.currentTarget.classList.remove("over")}
                          onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); if (!busy) addPhotos(skill, Array.from(e.dataTransfer.files ?? [])); }}>
                          <ImagePlus size={13} /> Add photos
                        </button>
                        {!busy && <button type="button" className="gg-x" title="Remove this skill's gigs" aria-label={`Remove ${skill} gigs`} onClick={() => removeSkill(skill)}><Trash2 size={14} /></button>}
                      </span>
                    </div>
                    {isOpen && (
                      <>
                        <div className="wb-scroll">
                          <table className="wb-table">
                            <thead><tr><th>Gig</th><th>Host</th><th>Pay</th><th>When</th><th>Location</th><th>Photos</th><th>Status</th><th /></tr></thead>
                            <tbody>
                              {shown.map((g) => {
                                const st = status.get(g.id);
                                return (
                                  <tr key={g.id} id={`gg-row-${g.id}`} className={`gg-tr${mapCtx?.focus === g.id ? " on" : ""}`}
                                    onClick={() => mapCtx?.setFocus(mapCtx.focus === g.id ? null : g.id)} title={mapCtx ? "Show on the map" : undefined}>
                                    <td style={{ minWidth: 220 }}>{g.title}<div className="bg-sub">{g.description}</div></td>
                                    <td>{g.hostName || g.hostEmail}<div className="bg-sub">{g.hostEmail}</div></td>
                                    <td>{money(g)}<div className="bg-sub">{plural(g.workers, "worker")} · {g.experience}</div>
                                      {g.capped && <div className="bg-sub" style={{ color: "var(--amber, #d97706)" }} title="Lowered to fit the host's unverified limit">Unverified limit</div>}</td>
                                    <td style={{ whiteSpace: "nowrap" }}>{when(g.scheduledAt)}<div className="bg-sub">~{g.hours}h</div></td>
                                    <td style={{ maxWidth: 200 }}>{g.address}</td>
                                    <td>{thumbOf(g.id) ? <img src={thumbOf(g.id)} alt="" title={aiPhotos.get(g.id)?.made ? "New photo (saved in the library)" : aiPhotos.has(g.id) ? "From the image library" : "Added by hand"} style={{ width: 44, height: 44, objectFit: "cover", borderRadius: 6, display: "block" }} /> : <span className="bg-sub">—</span>}</td>
                                    <td style={{ minWidth: 150 }}>
                                      {st?.state === "ready" && <span className="wb-muted">Ready</span>}
                                      {st?.state === "posting" && <span className="wb-muted"><Loader2 size={13} className="wb-spin" /> Posting</span>}
                                      {st?.state === "posted" && <span className="wb-ok"><CheckCircle size={13} /> Posted</span>}
                                      {st?.state === "duplicate" && <span className="wb-warn"><AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} /> {st.message}</span>}
                                      {st?.state === "failed" && st.errors.map((e, i) => <div key={i} className="dh-err"><AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} /> {e}</div>)}
                                    </td>
                                    <td>{!busy && st?.state !== "posted" && <button type="button" className="gg-x" aria-label="Remove gig" onClick={() => removeGig(g.id)}><X size={14} /></button>}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        {list.length > SHOWN && (
                          <button type="button" className="gg-more" onClick={() => setShowAll((s) => { const n = new Set(s); if (n.has(skill)) n.delete(skill); else n.add(skill); return n; })}>
                            {showAll.has(skill) ? "Show fewer" : `Show all ${list.length}`}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}

              <div className="dh-foot" style={{ marginTop: 14 }}>
                <div className="sum">
                  {busy ? <span><Loader2 size={13} className="wb-spin" /> {busy}</span>
                    : toPost.length ? <span><b>{plural(toPost.length, "gig")}</b> to post{withPhotos ? ` · ${withPhotos} with photos` : ""}</span>
                    : <span style={{ color: "var(--text-secondary)" }}>All done.</span>}
                  <small>Each place is looked up on the map once; gigs then post {PARALLEL} at a time.</small>
                </div>
                {busy ? (
                  <Button variant="ghost" onClick={() => { stopRef.current = true; }}>Stop</Button>
                ) : (
                  <Button variant="primary" disabled={!toPost.length} onClick={() => setConfirm(true)}>
                    Post {plural(toPost.length, "gig")}
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={post}
        title={`Post ${plural(toPost.length, "gig")}?`}
        confirmLabel="Post"
        message={`${plural(toPost.length, "gig")} for ${plural(new Set(toPost.map((g) => g.hostId)).size, "host")} will be posted as Open Gigs${withPhotos ? `, ${withPhotos} with photos` : ""}. ${IS_PROD ? "Workers on the live app will see them right away." : ""}`}
      />
    </section>
  );
}
