// The server's gig simulation runner (simulations/tick) uses the Bulk Open
// Gigs routes in-process, as "System (Simulation)" instead of a signed-in
// admin: Authorization: "System <secret>".
//
// In-process calls use a random secret made per server process (or
// SIM_TICK_SECRET / CRON_SECRET when set): only code in this process knows
// it, so these routes can't be called as System from outside.
//
// The scheduler calls simulations/tick with the 24/7 runner key: made by a
// super admin on the Bulk Open Gigs page (nothing to set in Vercel), shown
// once, and only its SHA-256 hash is kept (gig_simulations_config/runner).
// SIM_TICK_SECRET / CRON_SECRET also work there when set.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";

export const SYSTEM_ACTOR = { uid: "system", name: "System (Simulation)", email: null as string | null };

const LOCAL_SECRET = randomUUID();

/** The secret a scheduler sends to simulations/tick (null when none is configured). */
export const configuredSecret = () => process.env.SIM_TICK_SECRET || process.env.CRON_SECRET || null;

/** The secret for in-process calls between the Bulk Open Gigs routes. */
export const systemSecret = () => configuredSecret() ?? LOCAL_SECRET;

/** Whether this request comes from the simulation runner. */
export function isSystemCall(req: NextRequest): boolean {
  return req.headers.get("Authorization") === `System ${systemSecret()}`;
}

// ── The 24/7 runner key ──────────────────────────────────────────────────────

const RUNNER_DOC = "gig_simulations_config/runner";
const sha256 = (t: string) => createHash("sha256").update(t).digest();
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

/**
 * The first runner key, set up before the merge so 24/7 works as soon as this
 * is live: only its SHA-256 hash is here (the key itself is in GitHub's
 * SIM_TICK_SECRET; a hash of a random 256-bit key can't be turned back into it).
 * "Make a new key" on the page turns it off for good (builtInOff).
 */
const BUILT_IN_HASH = Buffer.from("373cd156b6619929c9c590d49954f7de41506694c650a66fc7917ce5d799a9ad", "hex");

/** Whether `token` is the current runner key (or the configured secret). */
export async function isRunnerKey(token: string | null): Promise<boolean> {
  if (!token) return false;
  const secret = configuredSecret();
  if (secret && token === secret) return true;
  const d = (await adminDb.doc(RUNNER_DOC).get()).data();
  const a = sha256(token);
  if (d?.builtInOff !== true && same(a, BUILT_IN_HASH)) return true;
  return typeof d?.hash === "string" && same(a, Buffer.from(d.hash, "hex"));
}

/** Notes that the scheduler called (the page shows when it last ran). */
export const markRunnerUsed = (ran: number) =>
  adminDb.doc(RUNNER_DOC).set({ lastUsedAt: FieldValue.serverTimestamp(), lastRan: ran }, { merge: true });

/** A new key (the old one stops working). Returned once; only its hash is stored. */
export async function newRunnerKey(by: { uid: string; name: string }): Promise<string> {
  const key = `gsr_${randomBytes(32).toString("base64url")}`;
  await adminDb.doc(RUNNER_DOC).set({
    hash: sha256(key).toString("hex"),
    builtInOff: true,
    createdAt: FieldValue.serverTimestamp(), createdBy: by,
    lastUsedAt: null, lastRan: null,
  });
  return key;
}

export interface RunnerInfo { set: boolean; createdAt: number | null; createdBy: string | null; lastUsedAt: number | null; lastRan: number | null }

export async function runnerInfo(): Promise<RunnerInfo> {
  const d = (await adminDb.doc(RUNNER_DOC).get()).data();
  const ms = (t: any) => (t && typeof t.toMillis === "function" ? t.toMillis() : null);
  // Set: a key made on the page, or the built-in first key (until a new one is made).
  return { set: !!d?.hash || d?.builtInOff !== true, createdAt: ms(d?.createdAt), createdBy: d?.createdBy?.name ?? (d?.hash ? null : "the first setup"), lastUsedAt: ms(d?.lastUsedAt), lastRan: typeof d?.lastRan === "number" ? d.lastRan : null };
}
