// Post to Hire (the app's "Hire Me" posts, giggre_app lib/features/hire_posts)
// made from the Bulk Open Gigs map: a gigworker's "I'm available" post that
// hosts see under Workers for Hire.
//
//   { action: "info",   workerIds }  → each account's posts (slots used, live),
//                                      live posts in the whole app, names in use
//   { action: "create", post }       → one post, checked like the app does
//   { action: "delete", ids }        → deletes posts (and their views)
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

export const maxDuration = 60;

const COL = "hire_posts";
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
  /** Live posts in the whole app (the app's host list reads the first 100 active ones). */
  liveInApp: number;
  /** Names on live posts, so new ones don't repeat them. */
  names: string[];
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
      const out: HireInfo = { workers, liveInApp: live.length, names: live.map((d) => String(d.data().name ?? "")).filter(Boolean) };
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
      for (const id of ids) {
        const ref = adminDb.doc(`${COL}/${id}`);
        const views = await ref.collection("views").limit(450).get();
        const batch = adminDb.batch();
        views.docs.forEach((d) => batch.delete(d.ref));
        batch.delete(ref);
        await batch.commit();
        deleted.push(id);
      }
      return NextResponse.json({ deleted });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Server error" }, { status: 500 });
  }
}
