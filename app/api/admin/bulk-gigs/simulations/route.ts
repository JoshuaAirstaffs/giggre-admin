// Gig simulations (Bulk Open Gigs map): an area with hosts and the Open Gigs
// posted in it, which the page keeps "alive" (some gigs go, new ones come).
// Stored in `gig_simulations` through the Admin SDK, so no Firestore rules
// change is needed; only admins with Bulk Open Gigs access can use it.
//
//   POST { action: "list" }                         → { sims }
//   POST { action: "create", sim }                  → { sim }
//   POST { action: "update", id, patch }            → { sim }
//   POST { action: "addGigs" | "removeGigs", id, gigIds } → { sim }
//   POST { action: "delete", id }                   → { ok }   (the gigs stay; delete them first if wanted)
//   POST { action: "gigs", id }                     → { gigs } (live state of the simulation's gigs)
//   POST { action: "runnerInfo" }                   → { runner } (is the 24/7 runner set up, when it last ran)
//   POST { action: "runnerKey" }                    → { key }  (super admin: a new 24/7 runner key, shown once)
//   POST { action: "claim", id }                    → { claimed } (a running simulation that is due is
//                                                     taken for one change, so the page and the server
//                                                     runner never make the same change twice)
//   POST { action: "expire", id }                   → { sim, expired } (dated gigs whose time is over and
//                                                     nobody took: status "expired", like lib/runExpiry.ts)
//   POST { action: "crowdGet" | "crowdSet", id, crowd } → { crowd } | { ok } (where people are in the
//                                                     area, gig_simulations/{id}/cache/crowd; see crowd.ts)
//
// The gigs themselves are created and deleted through the existing Bulk Open
// Gigs routes (/api/admin/bulk-gigs, host-gigs "delete"), with their checks.
import { NextRequest, NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { SYSTEM_ACTOR, isSystemCall, newRunnerKey, runnerInfo } from "./system";
import { isDue } from "@/app/bulk-gigs/simTiming";

const COL = "gig_simulations";
const MAX_POINTS = 200;
const MAX_GIGS = 2000;

export interface SimSettings {
  /** Number of gigs the simulation keeps near. */
  target: number;
  /** The interval, in minutes: each one draws new go / come numbers (e.g. 1440 = 24 h). */
  everyMin: number;
  /** How the card shows the interval. */
  everyUnit: "min" | "hr";
  /** Gigs that go (as if taken) in one interval: random between these. */
  goMin: number;
  goMax: number;
  /** Gigs that come in one interval: random between these. */
  comeMin: number;
  comeMax: number;
  /** Minutes between small steps (1–60, default 2). */
  stepMin: number;
  /** Gigs that go / come per step (default 2 / 2; bigger only if the interval would end first). */
  stepGo: number;
  stepCome: number;
  /**
   * Night pause (US simulations): no gigs change from nightStart to nightEnd
   * o'clock, US Central time. Unset = on for US (22 → 6), off elsewhere.
   */
  nightPause?: boolean;
  nightStart?: number;
  nightEnd?: number;
}

/** This interval's numbers and how far the steps got. */
export interface SimCycle {
  /** ms */
  startedAt: number;
  go: number;
  come: number;
  gone: number;
  came: number;
}

export interface Simulation {
  id: string;
  /** Simulation #1, #2, … in the order they were made (kept when others are deleted). */
  number: number | null;
  name: string;
  country: "PH" | "US";
  area: { lat: number; lng: number }[];
  hostIds: string[];
  gigIds: string[];
  settings: SimSettings;
  running: boolean;
  /** ms */
  lastTickAt: number | null;
  /** What the last change did, e.g. "-4" or "+3". */
  lastChange: string | null;
  /** The interval now under way (null: a new one starts at the next step). */
  cycle: SimCycle | null;
  createdAt: number | null;
  createdBy: { uid: string; name: string };
}

export interface SimGig {
  id: string;
  exists: boolean;
  status: string;
  title: string;
  hostId: string;
  hostName: string;
  amount: number;
  currencyCode: string;
  payType: string;
  /** ms, null for Flexible */
  scheduledAt: number | null;
  address: string;
  lat: number | null;
  lng: number | null;
  applicants: number;
  filled: number;
  /** When a dated gig's work is over (ms): its date + its hours (a full day without hours). Null for Flexible. */
  endsAt: number | null;
}

const DAY_MS = 86_400_000;
/** When a dated gig is over: scheduledDate + workDurationHours (or the whole day). */
function endsAtOf(g: FirebaseFirestore.DocumentData): number | null {
  const t = g.scheduledDate;
  const start = t && typeof t.toMillis === "function" ? t.toMillis() : typeof t === "number" ? t : null;
  if (start == null) return null;
  const h = Number(g.workDurationHours);
  return start + (Number.isFinite(h) && h > 0 ? h * 3_600_000 : DAY_MS);
}

async function authorize(req: NextRequest) {
  // The server's simulation runner (tick) comes as System (system.ts).
  if (isSystemCall(req)) return SYSTEM_ACTOR;
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return { error: NextResponse.json({ error: "Unauthenticated" }, { status: 401 }) };
  const decoded = await adminAuth.verifyIdToken(authHeader.split("Bearer ")[1]);
  const admin = (await adminDb.doc(`admins/${decoded.uid}`).get()).data();
  const allowed =
    admin && admin.isActive !== false && admin.isPending !== true &&
    (admin.role === "super_admin" || (Array.isArray(admin.permissions) && admin.permissions.includes("bulk-gigs")));
  if (!allowed) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { uid: decoded.uid, name: String(admin.name ?? decoded.email ?? "Admin"), email: decoded.email ?? null, superAdmin: admin.role === "super_admin" };
}

const num = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : dflt;
};
const ids = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(x)))] : [];

function cleanArea(v: unknown): { lat: number; lng: number }[] | null {
  if (!Array.isArray(v) || v.length < 3 || v.length > MAX_POINTS) return null;
  const out = v.map((p: any) => ({ lat: Number(p?.lat), lng: Number(p?.lng) }));
  return out.every((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180) ? out : null;
}

const DEFAULT_SETTINGS: SimSettings = { target: 30, everyMin: 24 * 60, everyUnit: "hr", goMin: 5, goMax: 15, comeMin: 5, comeMax: 15, stepMin: 2, stepGo: 2, stepCome: 2 };

function cleanSettings(v: any, base?: SimSettings): SimSettings {
  // Simulations made before gradual steps had one "change by min–max" range: it becomes both ranges.
  const old = v && v.goMin == null && v.changeMin != null ? { goMin: v.changeMin, goMax: v.changeMax, comeMin: v.changeMin, comeMax: v.changeMax } : {};
  v = { ...old, ...v };
  const b = base ?? DEFAULT_SETTINGS;
  const goMin = num(v.goMin, 0, MAX_GIGS, b.goMin);
  const comeMin = num(v.comeMin, 0, MAX_GIGS, b.comeMin);
  return {
    target: num(v.target, 1, MAX_GIGS, b.target),
    everyMin: num(v.everyMin, 1, 30 * 24 * 60, b.everyMin),
    everyUnit: v.everyUnit === "min" || v.everyUnit === "hr" ? v.everyUnit : v.everyMin != null && v.everyMin % 60 ? "min" : b.everyUnit,
    goMin, goMax: Math.max(goMin, num(v.goMax, 0, MAX_GIGS, b.goMax)),
    comeMin, comeMax: Math.max(comeMin, num(v.comeMax, 0, MAX_GIGS, b.comeMax)),
    stepMin: num(v.stepMin, 1, 60, b.stepMin),
    stepGo: num(v.stepGo, 0, 500, b.stepGo),
    stepCome: num(v.stepCome, 0, 500, b.stepCome),
    ...(typeof v.nightPause === "boolean" ? { nightPause: v.nightPause } : b.nightPause != null ? { nightPause: b.nightPause } : {}),
    nightStart: num(v.nightStart, 0, 23, b.nightStart ?? 22),
    nightEnd: num(v.nightEnd, 0, 23, b.nightEnd ?? 6),
  };
}

function cleanCycle(v: any): SimCycle | null {
  if (!v || typeof v !== "object") return null;
  const n = (x: unknown) => num(x, 0, 100_000, 0);
  const startedAt = Number(v.startedAt);
  return Number.isFinite(startedAt) && startedAt > 0 ? { startedAt, go: n(v.go), come: n(v.come), gone: n(v.gone), came: n(v.came) } : null;
}

/** Where a simulation keeps its crowded-places map (crowd.ts), apart from the doc the list reads. */
const crowdDoc = (id: string) => adminDb.doc(`${COL}/${id}/cache/crowd`);

function toSim(id: string, d: FirebaseFirestore.DocumentData): Simulation {
  const ms = (t: any) => (t && typeof t.toMillis === "function" ? t.toMillis() : typeof t === "number" ? t : null);
  return {
    id,
    number: typeof d.number === "number" ? d.number : null,
    name: String(d.name ?? ""),
    country: d.country === "US" ? "US" : "PH",
    area: Array.isArray(d.area) ? d.area : [],
    hostIds: Array.isArray(d.hostIds) ? d.hostIds : [],
    gigIds: Array.isArray(d.gigIds) ? d.gigIds : [],
    settings: cleanSettings(d.settings),
    running: d.running === true,
    lastTickAt: ms(d.lastTickAt),
    lastChange: d.lastChange ?? null,
    cycle: cleanCycle(d.cycle),
    createdAt: ms(d.createdAt),
    createdBy: { uid: String(d.createdBy?.uid ?? ""), name: String(d.createdBy?.name ?? "") },
  };
}

export async function POST(req: NextRequest) {
  try {
    const who = await authorize(req);
    if ("error" in who) return who.error;
    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    const ref = (id: unknown) => (typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? adminDb.collection(COL).doc(id) : null);

    if (action === "list") {
      const snap = await adminDb.collection(COL).orderBy("createdAt", "desc").limit(200).get();
      return NextResponse.json({ sims: snap.docs.map((d) => toSim(d.id, d.data())) });
    }

    if (action === "runnerInfo") return NextResponse.json({ runner: await runnerInfo() });
    if (action === "runnerKey") {
      if (!("superAdmin" in who) || !who.superAdmin) return NextResponse.json({ error: "Only a super admin can make the 24/7 runner key." }, { status: 403 });
      const key = await newRunnerKey({ uid: who.uid, name: who.name });
      await adminDb.collection("activityLogs").add({
        actorId: who.uid, actorName: who.name, actorEmail: who.email,
        module: "gig_management", action: "settings_updated",
        description: "Made a new 24/7 runner key for gig simulations (the old one no longer works).",
        targetSection: null, targetId: null, targetName: null, affectedFiles: ["gig_simulations_config/runner"],
        meta: { from: null, to: null, other: {} },
        createdAt: FieldValue.serverTimestamp(),
      });
      return NextResponse.json({ key });
    }

    if (action === "create") {
      const s = body?.sim ?? {};
      const area = cleanArea(s.area);
      if (!area) return NextResponse.json({ error: "The simulation needs an area." }, { status: 400 });
      const country = s.country === "US" ? "US" : s.country === "PH" ? "PH" : null;
      if (!country) return NextResponse.json({ error: "The simulation needs a country (PH or US)." }, { status: 400 });
      const doc = adminDb.collection(COL).doc();
      // The next number after the highest one so far (in one transaction, so two creates don't share it).
      await adminDb.runTransaction(async (tx) => {
        const top = await tx.get(adminDb.collection(COL).orderBy("number", "desc").limit(1));
        const number = ((top.docs[0]?.data().number as number) ?? 0) + 1;
        tx.set(doc, {
        number,
        name: String(s.name ?? "").slice(0, 120) || "Gig simulation",
        country, area,
        hostIds: ids(s.hostIds).slice(0, 300),
        gigIds: ids(s.gigIds).slice(0, MAX_GIGS),
        settings: cleanSettings(s.settings),
        running: false, lastTickAt: null, lastChange: null, cycle: null,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        createdBy: { uid: who.uid, name: who.name },
        });
      });
      return NextResponse.json({ sim: toSim(doc.id, (await doc.get()).data()!) });
    }

    const doc = ref(body?.id);
    if (!doc) return NextResponse.json({ error: "Missing simulation." }, { status: 400 });

    if (action === "update") {
      const p = body?.patch ?? {};
      const cur = await doc.get();
      if (!cur.exists) return NextResponse.json({ error: "Simulation not found." }, { status: 404 });
      const upd: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
      if (typeof p.name === "string") upd.name = p.name.slice(0, 120) || "Gig simulation";
      if (p.area !== undefined) {
        const area = cleanArea(p.area);
        if (!area) return NextResponse.json({ error: "Invalid area." }, { status: 400 });
        upd.area = area; // the country never changes
      }
      if (p.hostIds !== undefined) upd.hostIds = ids(p.hostIds).slice(0, 300);
      // New settings: a new interval starts at the next step, with the new numbers.
      // (Only the night pause changed: the interval and its numbers stay.)
      if (p.settings !== undefined) {
        const before = toSim(cur.id, cur.data()!).settings;
        const after = cleanSettings(p.settings, before);
        upd.settings = after;
        const strip = ({ nightPause, nightStart, nightEnd, ...rest }: SimSettings) => JSON.stringify(rest);
        if (strip(after) !== strip(before)) upd.cycle = null;
      }
      if (p.cycle !== undefined) upd.cycle = cleanCycle(p.cycle);
      if (typeof p.running === "boolean") upd.running = p.running;
      if (p.tick === true) upd.lastTickAt = FieldValue.serverTimestamp();
      if (typeof p.lastChange === "string") upd.lastChange = p.lastChange.slice(0, 40);
      await doc.update(upd);
      return NextResponse.json({ sim: toSim(doc.id, (await doc.get()).data()!) });
    }

    if (action === "addGigs" || action === "removeGigs") {
      const list = ids(body?.gigIds).slice(0, MAX_GIGS);
      if (!list.length) return NextResponse.json({ error: "No gigs." }, { status: 400 });
      await doc.update({
        gigIds: action === "addGigs" ? FieldValue.arrayUnion(...list) : FieldValue.arrayRemove(...list),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return NextResponse.json({ sim: toSim(doc.id, (await doc.get()).data()!) });
    }

    if (action === "delete") {
      await crowdDoc(doc.id).delete().catch(() => {});
      await doc.delete();
      return NextResponse.json({ ok: true });
    }

    if (action === "claim") {
      const claimed = await adminDb.runTransaction(async (tx) => {
        const cur = await tx.get(doc);
        if (!cur.exists) return false;
        const sim = toSim(cur.id, cur.data()!);
        const due = isDue(sim);
        if (due) tx.update(doc, { lastTickAt: Timestamp.now() });
        return due;
      });
      return NextResponse.json({ claimed });
    }

    if (action === "expire") {
      const cur = await doc.get();
      if (!cur.exists) return NextResponse.json({ error: "Simulation not found." }, { status: 404 });
      const sim = toSim(cur.id, cur.data()!);
      const now = Date.now();
      const over: { id: string; title: string }[] = [];
      for (let i = 0; i < sim.gigIds.length; i += 100) {
        const part = sim.gigIds.slice(i, i + 100);
        const snaps = await adminDb.getAll(...part.map((id) => adminDb.doc(`open_gigs/${id}`)));
        for (const s of snaps) {
          const g = s.data();
          if (!g || g.status !== "open") continue;
          // Gigs someone applied to or was hired for stay (real workers).
          if ((Array.isArray(g.applicants) && g.applicants.length) || Number(g.filledSlotCount ?? 0) > 0) continue;
          const end = endsAtOf(g);
          if (end != null && end <= now) over.push({ id: s.id, title: String(g.title ?? "Untitled") });
        }
      }
      if (!over.length) return NextResponse.json({ sim, expired: [] });
      // Same as the daily expiry (lib/runExpiry.ts): status "expired" + expiredAt, and one activity log.
      for (let i = 0; i < over.length; i += 400) {
        const batch = adminDb.batch();
        for (const g of over.slice(i, i + 400)) batch.update(adminDb.doc(`open_gigs/${g.id}`), { status: "expired", expiredAt: FieldValue.serverTimestamp() });
        await batch.commit();
      }
      await doc.update({ gigIds: FieldValue.arrayRemove(...over.map((g) => g.id)), updatedAt: FieldValue.serverTimestamp() });
      await adminDb.collection("activityLogs").add({
        actorId: who.uid, actorName: who.name, actorEmail: who.email,
        module: "gig_management", action: "gig_updated",
        description: `Gig simulation "${sim.name}": expired ${over.length} dated gig${over.length === 1 ? "" : "s"} whose time is over and nobody took:\n${over.map((g) => `• [open] "${g.title}" (ID: ${g.id})`).join("\n")}`,
        targetSection: null, targetId: null, targetName: null,
        affectedFiles: over.map((g) => `open_gigs/${g.id}`),
        meta: { from: "open", to: "expired", other: { count: over.length, simulationId: sim.id, tickets: over.map((g) => ({ id: g.id, title: g.title, gigType: "open", collection: "open_gigs" })) } },
        createdAt: FieldValue.serverTimestamp(),
      });
      return NextResponse.json({ sim: toSim(doc.id, (await doc.get()).data()!), expired: over.map((g) => g.id) });
    }

    // The crowded-places map of the area (where people are), so the runner doesn't look it up every time.
    if (action === "crowdGet") {
      const c = (await crowdDoc(doc.id).get()).data();
      return NextResponse.json({ crowd: c?.crowd ?? null });
    }
    if (action === "crowdSet") {
      const c = body?.crowd;
      if (!c || typeof c.areaKey !== "string" || !Array.isArray(c.cells) || c.cells.length > 400) return NextResponse.json({ error: "Invalid crowd map." }, { status: 400 });
      const cells = c.cells.slice(0, 400).map((x: any) => ({
        n: num(x?.n, 0, 10_000_000, 0),
        p: Array.isArray(x?.p) ? x.p.slice(0, 80).map(Number).filter(Number.isFinite) : [],
      }));
      await crowdDoc(doc.id).set({ crowd: { areaKey: c.areaKey.slice(0, 20_000), at: Date.now(), from: c.from === "landmarks" ? "landmarks" : "buildings", cells } });
      return NextResponse.json({ ok: true });
    }

    if (action === "gigs") {
      const cur = await doc.get();
      if (!cur.exists) return NextResponse.json({ error: "Simulation not found." }, { status: 404 });
      const gigIds = toSim(cur.id, cur.data()!).gigIds;
      const gigs: SimGig[] = [];
      for (let i = 0; i < gigIds.length; i += 100) {
        const part = gigIds.slice(i, i + 100);
        const snaps = await adminDb.getAll(...part.map((id) => adminDb.doc(`open_gigs/${id}`)));
        // The exact spot (gigs with location privacy keep it in private/location).
        const exact = await adminDb.getAll(...part.map((id) => adminDb.doc(`open_gigs/${id}/private/location`)));
        for (const [k, s] of snaps.entries()) {
          const g = s.data() ?? {};
          const x = exact[k]?.data();
          const loc = x?.location ?? g.location;
          gigs.push({
            id: s.id, exists: s.exists, status: String(g.status ?? ""), title: String(g.title ?? ""), hostId: String(g.hostId ?? ""),
            hostName: String(g.hostName ?? ""),
            amount: Number(g.ratePerSlot ?? g.budget ?? 0) || 0, currencyCode: String(g.currencyCode ?? ""), payType: String(g.payType ?? "flat"),
            scheduledAt: typeof g.scheduledDate?.toMillis === "function" ? g.scheduledDate.toMillis() : null,
            address: String(x?.address ?? g.address ?? ""),
            lat: typeof loc?.latitude === "number" ? loc.latitude : null,
            lng: typeof loc?.longitude === "number" ? loc.longitude : null,
            applicants: Array.isArray(g.applicants) ? g.applicants.length : 0,
            filled: Number(g.filledSlotCount ?? 0) || 0,
            endsAt: endsAtOf(g),
          });
        }
      }
      return NextResponse.json({ gigs });
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Unexpected error." }, { status: 500 });
  }
}
