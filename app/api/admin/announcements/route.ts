// Announcements (Notifications page): admins send an advertisement push
// notification to app users' phones.
//
//   GET                         → the last 50 sends (history)
//   POST { action: "count", country, area? }  → how many users / devices it would reach
//
// country "AREA" + area { lat, lng, radiusKm, label } targets users whose
// saved location (users/{uid}.location, ~1 km precision) is within radiusKm;
// users with no saved location are left out. Works for count, send and
// schedule (the function reads the saved `area`).
//   POST { action: "send", title, body, country }   → sends to everyone
//                                            (or one country)
//   POST { action: "test", title, body, user }      → sends to one
//                                            user only (email, id or userId)
//   POST { action: "schedule", title, body, country, sendAt, repeat, timeZone, until? }
//                                          → saved as status "scheduled"; the
//                                            sendScheduledAnnouncements Cloud
//                                            Function (giggre_app
//                                            functions/src/announcements.ts) sends
//                                            it when due, and again every
//                                            day / week / month if it repeats
//   POST { action: "cancel", id }          → stops a scheduled one (or a stuck one)
//   POST { action: "retry", id }           → puts a stuck one back to "scheduled"
//
// Stuck: the function marks a doc "sending" while it sends and keeps the due
// `sendAt` until it finishes. If it crashed or timed out mid-send, the doc
// stays "sending" and the function never picks it up again. Still "sending"
// STUCK_MS after it was due means stuck; admins can then retry or cancel it.
//
// A scheduled doc keeps `sendAt` (the next send) only while it's active, so
// the function finds due ones with a single-field query.
//
// Delivery is the same as the app's own pushes (giggre_app functions/src/push.ts):
// every token in users/{uid}.fcmTokens, 500 per FCM call, and tokens FCM
// reports as dead are removed. Banned users and accounts being deleted are
// skipped. Each send is recorded in `announcements` (written here with
// firebase-admin, so no Firestore rules change is needed).

import { NextRequest, NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminAuth, adminDb, adminMessaging } from "@/lib/firebase-admin";
import { findHost } from "@/lib/findHost.server";
import { isZone } from "@/lib/timeZones";

export const maxDuration = 300;

const MAX_TITLE = 65;
const MAX_BODY = 240;
const FCM_LIMIT = 500;
/** Android channel for these pushes ("Announcements", created by the app; older app versions fall back to Gig Chat). */
const CHANNEL_ID = "announcements_v1";

type Country = "ALL" | "PH" | "US" | "AREA";
type Area = { lat: number; lng: number; radiusKm: number; label: string };
const MAX_RADIUS_KM = 200;
type Repeat = "none" | "daily" | "weekly" | "monthly";
const REPEATS: Repeat[] = ["none", "daily", "weekly", "monthly"];
const AUDIENCE: Record<Exclude<Country, "AREA">, string> = { ALL: "Everyone", PH: "Philippines", US: "United States" };
const audienceOf = (country: Country, area: Area | null) =>
  country === "AREA" && area ? `Within ${area.radiusKm} km of ${area.label}` : AUDIENCE[country === "AREA" ? "ALL" : country];

function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The picked area, or null when it's missing or not a real point / radius. */
function toArea(v: unknown): Area | null {
  if (!v || typeof v !== "object") return null;
  const a = v as Record<string, unknown>;
  const lat = Number(a.lat), lng = Number(a.lng), radiusKm = Number(a.radiusKm);
  if (![lat, lng, radiusKm].every(Number.isFinite)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || radiusKm <= 0 || radiusKm > MAX_RADIUS_KM) return null;
  const label = (typeof a.label === "string" ? a.label.trim() : "").slice(0, 120) || `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
  return { lat, lng, radiusKm, label };
}
const iso = (v: unknown) => (v instanceof Timestamp ? v.toDate().toISOString() : null);
const STUCK_MS = 15 * 60 * 1000;
const isStuck = (a: FirebaseFirestore.DocumentData | undefined) =>
  a?.status === "sending" && a.sendAt instanceof Timestamp && Date.now() - a.sendAt.toMillis() > STUCK_MS;

async function authorize(req: NextRequest) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return { error: NextResponse.json({ error: "Unauthenticated" }, { status: 401 }) };
  const decoded = await adminAuth.verifyIdToken(authHeader.split("Bearer ")[1]);
  const admin = (await adminDb.doc(`admins/${decoded.uid}`).get()).data();
  const allowed =
    admin && admin.isActive !== false && admin.isPending !== true &&
    (admin.role === "super_admin" || (Array.isArray(admin.permissions) && admin.permissions.includes("announcements")));
  if (!allowed) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { uid: decoded.uid, name: String(admin.name ?? admin.email ?? "Admin") };
}

/** Each reachable user's tokens, for everyone or one country. */
async function recipients(country: Country, area: Area | null = null) {
  const snap = await adminDb.collection("users").select("fcmTokens", "countryCode", "isBanned", "pendingDeletion", "location").get();
  const byToken = new Map<string, string>(); // token → uid (a device counts once)
  let users = 0;
  for (const d of snap.docs) {
    const u = d.data();
    if (u.isBanned === true || u.pendingDeletion === true) continue;
    if (country === "AREA") {
      // No area, or no saved location: can't be placed, so not included.
      const loc = u.location;
      if (!area || !loc || typeof loc.latitude !== "number") continue;
      if (distanceKm(area.lat, area.lng, loc.latitude, loc.longitude) > area.radiusKm) continue;
    } else if (country !== "ALL" && String(u.countryCode ?? "").toUpperCase() !== country) continue;
    const tokens = Array.isArray(u.fcmTokens) ? u.fcmTokens.filter((t: unknown): t is string => typeof t === "string" && !!t) : [];
    if (!tokens.length) continue;
    users++;
    for (const t of tokens) if (!byToken.has(t)) byToken.set(t, d.id);
  }
  return { users, byToken };
}

async function deliver(byToken: Map<string, string>, title: string, body: string, id: string) {
  const tokens = [...byToken.keys()];
  let success = 0, failure = 0;
  const stale = new Map<string, string[]>(); // uid → dead tokens
  for (let i = 0; i < tokens.length; i += FCM_LIMIT) {
    const batch = tokens.slice(i, i + FCM_LIMIT);
    const res = await adminMessaging.sendEachForMulticast({
      tokens: batch,
      notification: { title, body },
      data: { type: "announcement", announcementId: id, channelId: CHANNEL_ID },
      android: { priority: "high", notification: { channelId: CHANNEL_ID, sound: "default" } },
      apns: { payload: { aps: { sound: "default" } } },
    });
    success += res.successCount;
    failure += res.failureCount;
    res.responses.forEach((r, j) => {
      const code = r.error?.code;
      if (!r.success && (code === "messaging/invalid-registration-token" || code === "messaging/registration-token-not-registered")) {
        const uid = byToken.get(batch[j])!;
        stale.set(uid, [...(stale.get(uid) ?? []), batch[j]]);
      }
    });
  }
  await Promise.all([...stale].map(([uid, dead]) =>
    adminDb.doc(`users/${uid}`).update({ fcmTokens: FieldValue.arrayRemove(...dead) }).catch(() => undefined)));
  return { success, failure, removed: [...stale.values()].reduce((n, d) => n + d.length, 0) };
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const toCountry = (v: unknown): Country => (v === "PH" || v === "US" || v === "AREA" ? v : "ALL");
/** Country + area from a request; an "AREA" request without a valid area is rejected. */
function audienceFrom(b: any): { country: Country; area: Area | null } | { error: string } {
  const country = toCountry(b?.country);
  if (country !== "AREA") return { country, area: null };
  const area = toArea(b?.area);
  if (!area) return { error: `Pick a spot on the map and a radius up to ${MAX_RADIUS_KM} km.` };
  return { country, area };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authorize(req);
    if ("error" in auth) return auth.error;
    const snap = await adminDb.collection("announcements").orderBy("createdAt", "desc").limit(50).get();
    const items = snap.docs.map((d) => {
      const a = d.data();
      return {
        id: d.id,
        title: String(a.title ?? ""),
        body: String(a.body ?? ""),
        audience: String(a.audience ?? ""),
        area: a.area && typeof a.area === "object" ? { lat: Number(a.area.lat), lng: Number(a.area.lng), radiusKm: Number(a.area.radiusKm), label: String(a.area.label ?? "") } : null,
        users: Number(a.users ?? 0),
        devices: Number(a.devices ?? 0),
        success: Number(a.success ?? 0),
        failure: Number(a.failure ?? 0),
        test: a.test === true,
        status: String(a.status ?? "sent"),
        stuck: isStuck(a),
        repeat: String(a.repeat ?? "none"),
        timeZone: a.timeZone ? String(a.timeZone) : null,
        sendAt: iso(a.sendAt),
        until: iso(a.until),
        lastSentAt: iso(a.lastSentAt),
        sendCount: Number(a.sendCount ?? (a.status === "scheduled" ? 0 : 1)),
        error: a.error ? String(a.error) : null,
        sentBy: String(a.sentBy?.name ?? ""),
        createdAt: iso(a.createdAt),
      };
    });
    return NextResponse.json({ ok: true, items });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Unexpected error." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authorize(req);
    if ("error" in auth) return auth.error;
    const b = await req.json().catch(() => ({}));
    const action = str(b?.action);

    if (action === "count") {
      const aud = audienceFrom(b);
      if ("error" in aud) return NextResponse.json({ ok: true, users: 0, devices: 0 });
      const { users, byToken } = await recipients(aud.country, aud.area);
      return NextResponse.json({ ok: true, users, devices: byToken.size });
    }

    if (action === "cancel") {
      const ref = adminDb.doc(`announcements/${str(b?.id) || "_"}`);
      const ok = await adminDb.runTransaction(async (tx) => {
        const d = await tx.get(ref);
        if (!d.exists || (d.data()?.status !== "scheduled" && !isStuck(d.data()))) return false;
        tx.update(ref, { status: "cancelled", sendAt: FieldValue.delete(), cancelledBy: { uid: auth.uid, name: auth.name }, cancelledAt: Timestamp.now() });
        return true;
      });
      if (!ok) return NextResponse.json({ error: "It isn't scheduled any more (already sent or cancelled)." }, { status: 409 });
      return NextResponse.json({ ok: true });
    }

    if (action === "retry") {
      // sendAt is still the missed (past) time, so the function sends it on
      // its next run (within 5 minutes) and then schedules the next repeat.
      const ref = adminDb.doc(`announcements/${str(b?.id) || "_"}`);
      const ok = await adminDb.runTransaction(async (tx) => {
        const d = await tx.get(ref);
        if (!d.exists || !isStuck(d.data())) return false;
        tx.update(ref, { status: "scheduled", retriedBy: { uid: auth.uid, name: auth.name }, retriedAt: Timestamp.now() });
        return true;
      });
      if (!ok) return NextResponse.json({ error: "It isn't stuck any more (it finished, or was cancelled)." }, { status: 409 });
      return NextResponse.json({ ok: true });
    }

    if (action !== "send" && action !== "test" && action !== "schedule") return NextResponse.json({ error: "Unknown action." }, { status: 400 });

    const title = str(b?.title), body = str(b?.body);
    if (!title) return NextResponse.json({ error: "Title is required." }, { status: 400 });
    if (!body) return NextResponse.json({ error: "Message is required." }, { status: 400 });
    if (title.length > MAX_TITLE) return NextResponse.json({ error: `Title is longer than ${MAX_TITLE} characters.` }, { status: 400 });
    if (body.length > MAX_BODY) return NextResponse.json({ error: `Message is longer than ${MAX_BODY} characters.` }, { status: 400 });

    if (action === "schedule") {
      const sendAt = new Date(str(b?.sendAt));
      if (Number.isNaN(sendAt.getTime())) return NextResponse.json({ error: "Pick a date and time." }, { status: 400 });
      if (sendAt.getTime() < Date.now() + 60_000) return NextResponse.json({ error: "Pick a time at least a minute from now." }, { status: 400 });
      const repeat = REPEATS.includes(b?.repeat) ? (b.repeat as Repeat) : "none";
      let until: Date | null = null;
      if (repeat !== "none" && str(b?.until)) {
        until = new Date(str(b.until));
        if (Number.isNaN(until.getTime())) return NextResponse.json({ error: "The end date couldn't be read." }, { status: 400 });
        if (until < sendAt) return NextResponse.json({ error: "The end date is before the first send." }, { status: 400 });
      }
      // The zone the admin picked the time in; repeats keep that wall-clock time.
      const timeZone = isZone(b?.timeZone) ? b.timeZone : "Asia/Manila";
      const aud = audienceFrom(b);
      if ("error" in aud) return NextResponse.json({ error: aud.error }, { status: 400 });
      const { country, area } = aud;
      const ref = adminDb.collection("announcements").doc();
      await ref.set({
        title, body, country, audience: audienceOf(country, area), ...(area ? { area } : {}),
        status: "scheduled", sendAt: Timestamp.fromDate(sendAt), firstSendAt: Timestamp.fromDate(sendAt), repeat, timeZone,
        ...(until ? { until: Timestamp.fromDate(until) } : {}),
        sendCount: 0, users: 0, devices: 0, success: 0, failure: 0, removed: 0,
        sentBy: { uid: auth.uid, name: auth.name },
        createdAt: Timestamp.now(),
      });
      return NextResponse.json({ ok: true, id: ref.id });
    }

    let audience: string, users: number, byToken: Map<string, string>;
    if (action === "test") {
      const user = await findHost(str(b?.user));
      if (!user) return NextResponse.json({ error: "No user found with that email or ID." }, { status: 404 });
      const tokens: string[] = Array.isArray(user.data()?.fcmTokens) ? user.data()!.fcmTokens : [];
      if (!tokens.length) return NextResponse.json({ error: "That user has no phone registered for notifications (they need to sign in on the app and allow notifications)." }, { status: 400 });
      byToken = new Map(tokens.map((t) => [t, user.id]));
      users = 1;
      audience = `Test: ${String(user.data()?.name ?? user.data()?.email ?? user.id)}`;
    } else {
      const aud = audienceFrom(b);
      if ("error" in aud) return NextResponse.json({ error: aud.error }, { status: 400 });
      ({ users, byToken } = await recipients(aud.country, aud.area));
      if (!byToken.size) return NextResponse.json({ error: "No users with notifications turned on in that audience." }, { status: 400 });
      audience = audienceOf(aud.country, aud.area);
    }

    const ref = adminDb.collection("announcements").doc();
    const result = await deliver(byToken, title, body, ref.id);
    await ref.set({
      title, body, audience, users, devices: byToken.size, ...result,
      test: action === "test",
      status: "sent", repeat: "none", sendCount: 1, lastSentAt: Timestamp.now(),
      sentBy: { uid: auth.uid, name: auth.name },
      createdAt: Timestamp.now(),
    });
    return NextResponse.json({ ok: true, users, devices: byToken.size, ...result });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Unexpected error." }, { status: 500 });
  }
}
