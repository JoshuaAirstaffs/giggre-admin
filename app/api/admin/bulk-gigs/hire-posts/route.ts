// Post to Hire (the app's "Hire Me" posts, giggre_app lib/features/hire_posts)
// made from the Bulk Open Gigs map: a gigworker's "I'm available" post that
// hosts see under Workers for Hire.
//
//   { action: "info",   workerIds }  → each account's posts (slots used, live),
//                                      active posts in the whole app (expired
//                                      included), names in use
//   { action: "create", post }       → one post, checked like the app does
//   { action: "delete", ids }        → deletes posts (and their views), and takes
//                                      them off their cards
//   { action: "get", id }            → one post, with the account behind it
//   { action: "update", id, patch }  → name, message, skills, live / hidden
//   { action: "batches" }            → the cards: each Create Post to Hire batch
//                                      with its posts
//   { action: "batchCreate", batch } → a card for posts just made
//   { action: "batchDelete", id }    → a card and its posts
//
// Cards are kept in gig_simulations_config/hire/batches (admin only; the app
// never reads them), so the posts carry only the app's own fields. Our expired
// posts are deleted once a day by the simulations tick (cleanup.ts).
//
// The admin SDK skips firestore.rules, so this route keeps the same rules
// (giggre_app firestore.rules → hire_posts, hire_post.dart):
//   - doc id is a slot, {uid}_{1..10}; at most 3 live (active, not expired)
//   - only the rules' fields: workerId, name, photoUrl, message, location,
//     skills, status, createdAt, updatedAt, expiresAt (never viewCount: the
//     app's function keeps it)
//   - message 20–500 characters, no phone, email, link or social account,
//     and the word filter
//   - skills: up to 3; location rounded to ~1 km (2 decimals)
//   - expiresAt 14 days after posting
// The name on the post is the one chosen here (a made-up name for the area);
// the account behind it (workerId) gets the hosts' offers and messages.
import { NextRequest, NextResponse } from "next/server";
import { FieldValue, GeoPoint, Timestamp } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { hasBlockedTerm } from "@/lib/bulkGigs.server";
import { HIRE, hireContactIn, hireSlotIds } from "@/app/bulk-gigs/hireRules";
import { HIRE_BATCHES, HIRE_COL, deletePost, offCards } from "./cleanup";

export const maxDuration = 60;

const COL = HIRE_COL;
const BATCHES = HIRE_BATCHES;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const POST_ID_RE = /^[A-Za-z0-9_-]{1,128}_(10|[1-9])$/;
const MAX_WORKERS = 300;

async function authorize(req: NextRequest) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return { error: NextResponse.json({ error: "Unauthenticated" }, { status: 401 }) };
  const decoded = await adminAuth.verifyIdToken(authHeader.split("Bearer ")[1]);
  const admin = (await adminDb.doc(`admins/${decoded.uid}`).get()).data();
  const allowed =
    admin && admin.isActive !== false && admin.isPending !== true &&
    (admin.role === "super_admin" || (Array.isArray(admin.permissions) && admin.permissions.includes("bulk-gigs")));
  if (!allowed) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { uid: decoded.uid };
}

/** Same as the app's hirePostIsLive. */
function isLive(d: FirebaseFirestore.DocumentData, now = Date.now()): boolean {
  if ((d.status ?? "active") !== "active") return false;
  const exp = (d.expiresAt as Timestamp | undefined)?.toMillis?.();
  return exp == null || exp > now;
}

export interface HireInfo {
  workers: { id: string; used: number; live: number }[];
  /**
   * Posts with status "active" in the whole app, expired ones included: the app's
   * Workers for Hire list reads the first 100 of these (in no set order) and only
   * then drops the expired ones.
   */
  activeInApp: number;
  /** How many of those have expired (still read by the app until deleted). */
  expiredInApp: number;
  /** Names on live posts, so new ones don't repeat them. */
  names: string[];
}

/** A post as the map's cards and post panel show it. */
export interface HirePostView {
  id: string;
  exists: boolean;
  workerId: string;
  name: string;
  message: string;
  skills: string[];
  lat: number | null;
  lng: number | null;
  status: string;
  /** Active and not expired (what hosts see). */
  live: boolean;
  createdAt: number | null;
  updatedAt: number | null;
  expiresAt: number | null;
  views: number;
  /** Cards only: where the post was put in the area (the post keeps ~1 km). */
  spot?: { lat: number; lng: number };
}

export interface HireBatch {
  id: string;
  name: string;
  country: string;
  area: { lat: number; lng: number }[];
  createdAt: number | null;
  createdBy: string;
  posts: HirePostView[];
}

const ms = (t: unknown) => (t as Timestamp | undefined)?.toMillis?.() ?? null;

function viewOf(id: string, d: FirebaseFirestore.DocumentData | undefined): HirePostView {
  if (!d) return { id, exists: false, workerId: "", name: "", message: "", skills: [], lat: null, lng: null, status: "deleted", live: false, createdAt: null, updatedAt: null, expiresAt: null, views: 0 };
  const loc = d.location as GeoPoint | undefined;
  return {
    id, exists: true, workerId: String(d.workerId ?? ""), name: String(d.name ?? ""), message: String(d.message ?? ""),
    skills: Array.isArray(d.skills) ? d.skills.map(String) : [], lat: loc?.latitude ?? null, lng: loc?.longitude ?? null,
    status: String(d.status ?? "active"), live: isLive(d), createdAt: ms(d.createdAt), updatedAt: ms(d.updatedAt), expiresAt: ms(d.expiresAt),
    views: Number(d.viewCount ?? 0),
  };
}

export interface HirePostIn {
  workerId: string;
  name: string;
  message: string;
  skills: string[];
  lat: number;
  lng: number;
}

/** Why the post can't be made, or null. */
async function problemOf(p: HirePostIn): Promise<string | null> {
  if (!ID_RE.test(p.workerId ?? "")) return "Missing account.";
  const name = String(p.name ?? "").trim();
  if (!name || name.length > 60) return "The name must be 1–60 characters.";
  const msg = String(p.message ?? "").trim();
  if (msg.length < HIRE.messageMin) return `The message must be at least ${HIRE.messageMin} characters.`;
  if (msg.length > HIRE.messageMax) return `The message must be at most ${HIRE.messageMax} characters.`;
  if (hireContactIn(msg)) return "The message has a phone number, email, link or social account.";
  if (!Array.isArray(p.skills) || p.skills.length > HIRE.maxSkills || p.skills.some((s) => typeof s !== "string" || !s.trim() || s.length > 100))
    return `Up to ${HIRE.maxSkills} skills.`;
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return "Missing location.";
  if (await hasBlockedTerm(msg, name)) return "The message or name has a word the word filter blocks.";
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const who = await authorize(req);
    if ("error" in who) return who.error;
    const body = await req.json().catch(() => ({}));

    if (body.action === "info") {
      const ids: string[] = (Array.isArray(body.workerIds) ? body.workerIds : []).filter((x: unknown) => typeof x === "string" && ID_RE.test(x)).slice(0, MAX_WORKERS);
      const now = Date.now();
      const workers = await Promise.all(ids.map(async (id) => {
        const snap = await adminDb.collection(COL).where("workerId", "==", id).get();
        return { id, used: snap.size, live: snap.docs.filter((d) => isLive(d.data(), now)).length };
      }));
      const active = await adminDb.collection(COL).where("status", "==", "active").select("name", "expiresAt", "status").get();
      const live = active.docs.filter((d) => isLive(d.data(), now));
      const out: HireInfo = {
        workers, activeInApp: active.size, expiredInApp: active.size - live.length,
        names: live.map((d) => String(d.data().name ?? "")).filter(Boolean),
      };
      return NextResponse.json(out);
    }

    if (body.action === "create") {
      const p = body.post as HirePostIn;
      const bad = await problemOf(p);
      if (bad) return NextResponse.json({ ok: false, error: bad });
      const user = (await adminDb.doc(`users/${p.workerId}`).get()).data();
      if (!user) return NextResponse.json({ ok: false, error: "This account doesn't exist." });
      if (user.isBanned === true || user.isDeleted === true) return NextResponse.json({ ok: false, error: "This account is banned or deleted." });

      // Slot and live count in one transaction, so two posts can't take the same slot.
      const id = await adminDb.runTransaction(async (tx) => {
        const mine = await tx.get(adminDb.collection(COL).where("workerId", "==", p.workerId));
        const now = Date.now();
        if (mine.docs.filter((d) => isLive(d.data(), now)).length >= HIRE.maxLive) throw new Error(`This account already has ${HIRE.maxLive} live posts.`);
        const used = new Set(mine.docs.map((d) => d.id));
        const free = hireSlotIds(p.workerId).find((s) => !used.has(s));
        if (!free) throw new Error(`This account has ${HIRE.slots} posts saved. Delete one first.`);
        const round2 = (n: number) => Math.round(n * 100) / 100;
        tx.create(adminDb.doc(`${COL}/${free}`), {
          workerId: p.workerId,
          name: p.name.trim(),
          photoUrl: "",
          message: p.message.trim(),
          location: new GeoPoint(round2(p.lat), round2(p.lng)),
          skills: p.skills.map((s) => s.trim()),
          status: "active",
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromMillis(now + HIRE.days * 86_400_000),
        });
        return free;
      }).catch((e: Error) => ({ error: e.message }));
      if (typeof id !== "string") return NextResponse.json({ ok: false, error: id.error });
      return NextResponse.json({ ok: true, id });
    }

    if (body.action === "delete") {
      const ids: string[] = (Array.isArray(body.ids) ? body.ids : []).filter((x: unknown) => typeof x === "string" && POST_ID_RE.test(x)).slice(0, 500);
      const deleted: string[] = [];
      for (const id of ids) { await deletePost(id); deleted.push(id); }
      await offCards(deleted);
      return NextResponse.json({ deleted });
    }

    if (body.action === "get") {
      const id = String(body.id ?? "");
      if (!POST_ID_RE.test(id)) return NextResponse.json({ error: "Bad post id" }, { status: 400 });
      const post = viewOf(id, (await adminDb.doc(`${COL}/${id}`).get()).data());
      const u = post.workerId ? (await adminDb.doc(`users/${post.workerId}`).get()).data() : undefined;
      return NextResponse.json({ post, account: u ? { id: post.workerId, name: String(u.name ?? ""), email: String(u.email ?? "") } : null });
    }

    if (body.action === "update") {
      const id = String(body.id ?? "");
      if (!POST_ID_RE.test(id)) return NextResponse.json({ error: "Bad post id" }, { status: 400 });
      const patch = (body.patch ?? {}) as Partial<{ name: string; message: string; skills: string[]; status: string }>;
      const ref = adminDb.doc(`${COL}/${id}`);
      const cur = (await ref.get()).data();
      if (!cur) return NextResponse.json({ ok: false, error: "This post was deleted." });
      const next: HirePostIn = {
        workerId: String(cur.workerId), name: patch.name ?? String(cur.name ?? ""), message: patch.message ?? String(cur.message ?? ""),
        skills: patch.skills ?? (Array.isArray(cur.skills) ? cur.skills.map(String) : []),
        lat: (cur.location as GeoPoint).latitude, lng: (cur.location as GeoPoint).longitude,
      };
      const bad = await problemOf(next);
      if (bad) return NextResponse.json({ ok: false, error: bad });
      const status = patch.status ?? String(cur.status ?? "active");
      if (status !== "active" && status !== "paused") return NextResponse.json({ ok: false, error: "Status must be live or hidden." });
      // Like the app: editing the words keeps it up another 14 days; hiding / showing doesn't.
      const contentChanged = next.name.trim() !== cur.name || next.message.trim() !== cur.message ||
        JSON.stringify(next.skills.map((x) => x.trim())) !== JSON.stringify(cur.skills ?? []);
      const res = await adminDb.runTransaction(async (tx) => {
        if (status === "active" && cur.status !== "active") {
          const mine = await tx.get(adminDb.collection(COL).where("workerId", "==", next.workerId));
          const live = mine.docs.filter((d) => d.id !== id && isLive(d.data())).length;
          if (live >= HIRE.maxLive) return `This account already has ${HIRE.maxLive} live posts. Hide or delete one first.`;
        }
        tx.update(ref, {
          name: next.name.trim(), message: next.message.trim(), skills: next.skills.map((x) => x.trim()), status,
          updatedAt: FieldValue.serverTimestamp(),
          ...(contentChanged || (status === "active" && !isLive(cur)) ? { expiresAt: Timestamp.fromMillis(Date.now() + HIRE.days * 86_400_000) } : {}),
        });
        return null;
      });
      if (res) return NextResponse.json({ ok: false, error: res });
      return NextResponse.json({ ok: true, post: viewOf(id, (await ref.get()).data()) });
    }

    if (body.action === "batches") {
      const cards = await adminDb.collection(BATCHES).orderBy("createdAt", "desc").limit(200).get();
      const allIds = [...new Set(cards.docs.flatMap((c) => (c.data().postIds as string[] | undefined) ?? []))].filter((x) => POST_ID_RE.test(x));
      const docs = new Map<string, FirebaseFirestore.DocumentData | undefined>();
      for (let i = 0; i < allIds.length; i += 300) {
        const got = await adminDb.getAll(...allIds.slice(i, i + 300).map((x) => adminDb.doc(`${COL}/${x}`)));
        got.forEach((g) => docs.set(g.id, g.data()));
      }
      const batches: HireBatch[] = cards.docs.map((c) => {
        const d = c.data();
        return {
          id: c.id, name: String(d.name ?? "Post to Hire"), country: String(d.country ?? "PH"), area: Array.isArray(d.area) ? d.area : [],
          createdAt: ms(d.createdAt), createdBy: String(d.createdBy ?? ""),
          posts: ((d.postIds as string[] | undefined) ?? []).filter((x) => POST_ID_RE.test(x)).map((x) => {
            const v = viewOf(x, docs.get(x));
            const s = d.spots?.[x];
            return Number.isFinite(s?.lat) && Number.isFinite(s?.lng) ? { ...v, spot: { lat: s.lat, lng: s.lng } } : v;
          }),
        };
      });
      return NextResponse.json({ batches });
    }

    if (body.action === "batchCreate") {
      const b = body.batch ?? {};
      const postIds: string[] = (Array.isArray(b.postIds) ? b.postIds : []).filter((x: unknown) => typeof x === "string" && POST_ID_RE.test(x)).slice(0, 1000);
      const area = (Array.isArray(b.area) ? b.area : []).filter((p: any) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng)).slice(0, 200).map((p: any) => ({ lat: p.lat, lng: p.lng }));
      if (!postIds.length) return NextResponse.json({ error: "No posts" }, { status: 400 });
      // The exact spot of each post in the area, for our map only (admin-only doc;
      // the post keeps the app's ~1 km location).
      const spots: Record<string, { lat: number; lng: number }> = {};
      for (const id of postIds) {
        const s = b.spots?.[id];
        if (Number.isFinite(s?.lat) && Number.isFinite(s?.lng) && Math.abs(s.lat) <= 90 && Math.abs(s.lng) <= 180) spots[id] = { lat: s.lat, lng: s.lng };
      }
      const ref = await adminDb.collection(BATCHES).add({
        name: String(b.name ?? "Post to Hire").slice(0, 80), country: b.country === "US" ? "US" : "PH", area, postIds, spots,
        createdAt: FieldValue.serverTimestamp(), createdBy: who.uid,
      });
      return NextResponse.json({ id: ref.id });
    }

    if (body.action === "batchRename") {
      const id = String(body.id ?? "");
      const name = String(body.name ?? "").trim().slice(0, 80);
      if (!ID_RE.test(id) || !name) return NextResponse.json({ error: "Bad request" }, { status: 400 });
      await adminDb.doc(`${BATCHES}/${id}`).update({ name });
      return NextResponse.json({ ok: true });
    }

    if (body.action === "batchDelete") {
      const id = String(body.id ?? "");
      if (!ID_RE.test(id)) return NextResponse.json({ error: "Bad card id" }, { status: 400 });
      const ref = adminDb.doc(`${BATCHES}/${id}`);
      const ids = (((await ref.get()).data()?.postIds as string[] | undefined) ?? []).filter((x) => POST_ID_RE.test(x));
      for (const x of ids) await deletePost(x);
      await ref.delete();
      await offCards(ids);
      return NextResponse.json({ deleted: ids });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Server error" }, { status: 500 });
  }
}
