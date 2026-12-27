// Gig image library: AI-made and uploaded photos, kept per GSIN skill, that
// generated gigs (Generate panel and gig simulations) take their photo from.
//
// Rules (pick):
//   - A skill with fewer than MIN_IMAGES photos: a NEW photo is made (Gemini,
//     from the gig's title and description) and saved in the library.
//   - From MIN_IMAGES on: a random library photo not used yet in the gig's
//     within 50 miles of the gig. Every photo of the skill already used that
//     close: a new one is made, up to MAX_IMAGES per skill; past that the
//     least-used photos may repeat even close by.
//   - A photo may repeat, but only more than 50 miles (REUSE_RADIUS_M) away
//     from every gig that already has it.
//   - Nothing is thrown away: every photo made is saved in the library.
//   - The library keeps the original; a gig gets its own COPY in the host's
//     gig_images folder (the gig create route only takes those, and deleting
//     a gig's photo never touches the library or other gigs).
//
//   POST JSON { action: "list" }                         → { skills: [{ skill, count, ai, uploaded }] }
//   POST JSON { action: "items", skill }                 → { items: [...] }
//   POST JSON { action: "pick", skill, lat, lng, title, description, generate? }
//                                                        → { item: { id, url } | null, made: boolean }
//   POST JSON { action: "use", id, hostId }              → { url, path } (copy for one gig)
//   POST JSON { action: "delete", id }                   → { ok } (gigs keep their copies)
//   POST JSON { action: "postedWithout" }                → { gigIds } open simulation gigs posted without a photo
//   POST JSON { action: "attach", gigId }                → { ok, made?, skipped? } gives one of those a library photo
//                                                          (only while it has none and nobody applied / was hired)
//   POST ?action=upload&skill=…  body: image bytes        → { item }
//
// Admin (bulk-gigs permission) or the simulation runner (System).

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb, adminStorage } from "@/lib/firebase-admin";
import { skillsByName } from "@/lib/bulkGigs.server";
import { SYSTEM_ACTOR, isSystemCall } from "@/app/api/admin/bulk-gigs/simulations/system";

export const maxDuration = 60;

const MIN_IMAGES = 100;
const MAX_IMAGES = 200;
const COL = "gig_image_library";
const MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_UPLOAD = 8 * 1024 * 1024;

/** Where a library photo was used (a gig's spot). */
type Spot = { lat: number; lng: number };
export interface LibraryItem { id: string; skill: string; url: string; source: "ai" | "upload"; spots: Spot[]; uses: number; title?: string; createdAt: number | null }

/** No two gigs within this distance share a photo: 50 miles. */
const REUSE_RADIUS_M = 50 * 1609.344;
const distM = (a: Spot, b: Spot) => {
  const r = 6_371_000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
};
/** Whether a photo was used within 50 miles of this spot already. */
const usedNear = (spots: Spot[], at: Spot | null) => !!at && spots.some((s) => distM(s, at) < REUSE_RADIUS_M);
const spotOf = (lat: unknown, lng: unknown): Spot | null => {
  const a = Number(lat), b = Number(lng);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && (a || b) ? { lat: Math.round(a * 1e4) / 1e4, lng: Math.round(b * 1e4) / 1e4 } : null;
};

async function authorize(req: NextRequest): Promise<{ uid: string } | { error: NextResponse }> {
  if (isSystemCall(req)) return { uid: SYSTEM_ACTOR.uid };
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return { error: NextResponse.json({ error: "Unauthenticated" }, { status: 401 }) };
  const decoded = await adminAuth.verifyIdToken(authHeader.split("Bearer ")[1]).catch(() => null);
  if (!decoded) return { error: NextResponse.json({ error: "Unauthenticated" }, { status: 401 }) };
  const admin = (await adminDb.doc(`admins/${decoded.uid}`).get()).data();
  const allowed =
    admin && admin.isActive !== false && admin.isPending !== true &&
    (admin.role === "super_admin" || (Array.isArray(admin.permissions) && admin.permissions.includes("bulk-gigs")));
  if (!allowed) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { uid: decoded.uid };
}

const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
/** One key per skill however it's typed: "Dishwashing " = "dishwashing". */
const skillKey = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const folderOf = (s: string) => skillKey(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "skill";

const toItem = (id: string, d: any): LibraryItem => ({
  id, skill: String(d.skill ?? ""), url: String(d.url ?? ""), source: d.source === "upload" ? "upload" : "ai",
  spots: Array.isArray(d.spots) ? d.spots.filter((s: any) => Number.isFinite(s?.lat) && Number.isFinite(s?.lng)) : [], uses: Number(d.uses ?? 0), title: d.title || undefined,
  createdAt: d.createdAt?.toMillis?.() ?? null,
});

/** Saves an image (shrunk to a 1024 px JPEG) in the library. */
async function saveItem(skill: string, bytes: Buffer, source: "ai" | "upload", extra: { title?: string; spots?: Spot[]; by: string }): Promise<LibraryItem> {
  const jpg = await sharp(bytes).rotate().resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  const ref = adminDb.collection(COL).doc();
  const path = `gig_image_library/${folderOf(skill)}/${ref.id}.jpg`;
  const token = randomUUID();
  const bucket = adminStorage.bucket();
  await bucket.file(path).save(jpg, { resumable: false, metadata: { contentType: "image/jpeg", metadata: { firebaseStorageDownloadTokens: token, uploadedBy: extra.by } } });
  const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
  const data = { skill, skillKey: skillKey(skill), url, path, source, spots: extra.spots ?? [], uses: extra.spots?.length ? 1 : 0, ...(extra.title ? { title: extra.title } : {}), createdBy: extra.by, createdAt: FieldValue.serverTimestamp() };
  await ref.set(data);
  return toItem(ref.id, { ...data, createdAt: null });
}

/** A new photo from Gemini for this job. */
async function makeImage(skill: string, title: string, description: string): Promise<Buffer> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("AI photos are off: GEMINI_API_KEY is not set on the server.");
  const prompt = [
    "A realistic, natural-looking photo for a gig / job listing in a marketplace app.",
    `Job: ${title}.`,
    description && `Details: ${description}`,
    skill && `Kind of work: ${skill}.`,
    // The gig is still looking for a worker, so the photo shows the problem
    // as the host sees it: the dirty car, the broken sink, the overgrown yard.
    "Show the problem BEFORE any work starts, as the host would photograph it while looking for someone to hire: e.g. a dirty, dusty car (not being washed), a broken or leaking sink (not being repaired), an overgrown lawn, a messy room, a pile of boxes to move.",
    "NO people at all: no workers, no hands, no one cleaning, fixing or holding tools. No work in progress and no finished result.",
    "Like a real, slightly casual phone photo taken by the owner at the place.",
    "No text, no captions, no logos, no watermarks, no brand names. Square framing.",
  ].filter(Boolean).join("\n");
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"] } }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`The image model refused: ${String(data?.error?.message ?? `HTTP ${res.status}`).slice(0, 200)}`);
  const part = (data?.candidates?.[0]?.content?.parts ?? []).find((p: any) => p?.inlineData?.data);
  if (!part) throw new Error("The image model gave no picture for this gig.");
  return Buffer.from(part.inlineData.data, "base64");
}

/** Marks a library photo as used at this spot, unless another gig within 50 miles took it first. */
async function claim(id: string, at: Spot | null, allowRepeat: boolean): Promise<boolean> {
  return adminDb.runTransaction(async (tx) => {
    const ref = adminDb.collection(COL).doc(id);
    const cur = await tx.get(ref);
    if (!cur.exists) return false;
    const spots: Spot[] = Array.isArray(cur.data()!.spots) ? cur.data()!.spots : [];
    if (usedNear(spots, at) && !allowRepeat) return false;
    tx.update(ref, { ...(at ? { spots: FieldValue.arrayUnion(at) } : {}), uses: FieldValue.increment(1) });
    return true;
  });
}

const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

type Picked = { item: { id: string; url: string } | null; made: boolean; error?: string };

async function pickItem(body: any, by: string): Promise<Picked> {
  const skill = clip(body?.skill, 80);
  const title = clip(body?.title, 200);
  const description = clip(body?.description, 600);
  const at = spotOf(body?.lat, body?.lng);
  const mayMake = body?.generate !== false;
  if (!skill) return { item: null, made: false, error: "No skill." };
  const snap = await adminDb.collection(COL).where("skillKey", "==", skillKey(skill)).get();
  const all = snap.docs.map((d) => toItem(d.id, d.data()));
  const unusedHere = shuffle(all.filter((x) => !usedNear(x.spots, at)));

  const make = async (): Promise<Picked> => {
    const item = await saveItem(skill, await makeImage(skill, title, description), "ai", { title, spots: at ? [at] : [], by });
    return { item: { id: item.id, url: item.url }, made: true };
  };
  const reuse = async (list: LibraryItem[], allowRepeat: boolean): Promise<Picked | null> => {
    for (const x of list) if (await claim(x.id, at, allowRepeat)) return { item: { id: x.id, url: x.url }, made: false };
    return null;
  };

  // Still filling the library: make a new one (each saved for later).
  if (all.length < MIN_IMAGES && mayMake) {
    try { return await make(); } catch (e: any) {
      // Can't make one now: a library photo still does, if there's one free here.
      return (await reuse(unusedHere, false)) ?? { item: null, made: false, error: String(e?.message ?? e) };
    }
  }
  const r = await reuse(unusedHere, false);
  if (r) return r;
  // Every photo already used within 50 miles: a new one (up to MAX_IMAGES), else a repeat.
  if (all.length < MAX_IMAGES && mayMake) {
    try { return await make(); } catch (e: any) { if (!all.length) return { item: null, made: false, error: String(e?.message ?? e) }; }
  }
  return (await reuse([...all].sort((a, b) => a.uses - b.uses).slice(0, 10), true)) ?? { item: null, made: false };
}

/** Copies a library photo into the host's gig_images folder for one gig. */
async function copyFor(id: string, hostId: string): Promise<{ url: string; path: string }> {
  if (!ID_RE.test(id) || !ID_RE.test(hostId)) throw new Error("Missing photo or host.");
  const d = (await adminDb.collection(COL).doc(id).get()).data();
  if (!d?.path) throw new Error("That library photo is gone.");
  const bucket = adminStorage.bucket();
  // "bulk_" so the photo route can delete it if the gig then can't be created.
  const path = `gig_images/${hostId}/bulk_lib_${Date.now()}_${randomUUID().slice(0, 8)}.jpg`;
  const token = randomUUID();
  await bucket.file(d.path).copy(bucket.file(path));
  await bucket.file(path).setMetadata({ contentType: "image/jpeg", metadata: { firebaseStorageDownloadTokens: token, fromLibrary: id } });
  return { url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`, path };
}

/** A posted gig may get a library photo afterwards only while nobody applied or was hired, and it has none. */
const needsPhoto = (g: any) =>
  g && g.status === "open" && !(Array.isArray(g.images) && g.images.length) &&
  !(Array.isArray(g.applicants) && g.applicants.length) && Number(g.filledSlotCount ?? 0) === 0;

/** Open gigs of the gig simulations that were posted without a photo. */
async function postedWithout(): Promise<string[]> {
  const sims = await adminDb.collection("gig_simulations").select("gigIds").get();
  const ids = [...new Set(sims.docs.flatMap((d) => (Array.isArray(d.data().gigIds) ? d.data().gigIds : [])).filter((x: unknown) => typeof x === "string" && ID_RE.test(x)))] as string[];
  const out: string[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const snaps = await adminDb.getAll(...ids.slice(i, i + 100).map((id) => adminDb.doc(`open_gigs/${id}`)));
    for (const s of snaps) if (needsPhoto(s.data())) out.push(s.id);
  }
  return out;
}

/** Gives one already-posted simulation gig a photo from the library (same rules as new gigs). */
async function attach(gigId: string, by: string) {
  if (!ID_RE.test(gigId)) return { ok: false, error: "Missing gig." };
  const ref = adminDb.doc(`open_gigs/${gigId}`);
  const g = (await ref.get()).data();
  if (!needsPhoto(g)) return { ok: false, skipped: true };
  const inSim = await adminDb.collection("gig_simulations").where("gigIds", "array-contains", gigId).limit(1).get();
  if (inSim.empty) return { ok: false, error: "Not a gig simulation gig." };
  // The public location (~1 km off) is close enough for a 50-mile rule.
  const loc = g!.location;
  const skill = String((Array.isArray(g!.requiredSkills) ? g!.requiredSkills[0] : "") ?? "");
  const picked = await pickItem({ skill, title: g!.title, description: g!.description, lat: loc?.latitude, lng: loc?.longitude }, by);
  if (!picked.item) return { ok: false, error: picked.error ?? "No photo in the library for this skill yet." };
  const copy = await copyFor(picked.item.id, String(g!.hostId ?? ""));
  // Only if it still has none and nobody applied meanwhile.
  const done = await adminDb.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data();
    if (!needsPhoto(cur)) return false;
    tx.update(ref, { images: [copy.url], updatedAt: FieldValue.serverTimestamp() });
    return true;
  });
  if (!done) { await adminStorage.bucket().file(copy.path).delete({ ignoreNotFound: true }); return { ok: false, skipped: true }; }
  return { ok: true, made: picked.made, url: copy.url };
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authorize(req);
    if ("error" in auth) return auth.error;
    const by = auth.uid === SYSTEM_ACTOR.uid ? "system" : `admin:${auth.uid}`;

    // Upload: raw image bytes.
    if (req.nextUrl.searchParams.get("action") === "upload") {
      if (by === "system") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      const skill = clip(req.nextUrl.searchParams.get("skill"), 80);
      if (!skill) return NextResponse.json({ error: "Choose a skill." }, { status: 400 });
      const type = (req.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
      if (!/^image\/(jpeg|png|webp)$/.test(type)) return NextResponse.json({ error: "Photos must be JPG, PNG or WebP." }, { status: 400 });
      const bytes = Buffer.from(await req.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_UPLOAD) return NextResponse.json({ error: "Photo is empty or larger than 8 MB." }, { status: 400 });
      const item = await saveItem(skill, bytes, "upload", { by });
      return NextResponse.json({ item });
    }

    const body = await req.json().catch(() => ({}));
    switch (body?.action) {
      case "list": {
        const [snap, names] = await Promise.all([adminDb.collection(COL).select("skill", "skillKey", "source").get(), skillsByName()]);
        const by = new Map<string, { skill: string; count: number; ai: number; uploaded: number }>();
        for (const n of names.values()) by.set(skillKey(n), { skill: n, count: 0, ai: 0, uploaded: 0 });
        for (const d of snap.docs) {
          const x = d.data(); const k = x.skillKey ?? skillKey(String(x.skill ?? ""));
          const s = by.get(k) ?? { skill: String(x.skill ?? k), count: 0, ai: 0, uploaded: 0 };
          s.count++; if (x.source === "upload") s.uploaded++; else s.ai++;
          by.set(k, s);
        }
        return NextResponse.json({ skills: [...by.values()].sort((a, b) => b.count - a.count || a.skill.localeCompare(b.skill)), min: MIN_IMAGES, max: MAX_IMAGES });
      }
      case "items": {
        const skill = clip(body?.skill, 80);
        const snap = await adminDb.collection(COL).where("skillKey", "==", skillKey(skill)).get();
        const items = snap.docs.map((d) => toItem(d.id, d.data())).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
        return NextResponse.json({ items });
      }
      case "pick": return NextResponse.json(await pickItem(body, by));
      case "use": return NextResponse.json(await copyFor(String(body?.id ?? ""), String(body?.hostId ?? "")));
      case "postedWithout": {
        if (by === "system") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        return NextResponse.json({ gigIds: await postedWithout() });
      }
      case "attach": {
        if (by === "system") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        return NextResponse.json(await attach(String(body?.gigId ?? ""), by));
      }
      case "delete": {
        if (by === "system") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        const id = String(body?.id ?? "");
        if (!ID_RE.test(id)) return NextResponse.json({ error: "Missing photo." }, { status: 400 });
        const ref = adminDb.collection(COL).doc(id);
        const d = (await ref.get()).data();
        if (d?.path) await adminStorage.bucket().file(d.path).delete({ ignoreNotFound: true });
        await ref.delete();
        return NextResponse.json({ ok: true });
      }
      default: return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Image library failed." }, { status: 500 });
  }
}
