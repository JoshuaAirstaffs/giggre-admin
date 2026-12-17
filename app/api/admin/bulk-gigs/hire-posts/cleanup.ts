// Deleting Post to Hire posts, and the daily cleanup of the expired ones we made.
//
// The app only hides a post after its expiresAt (14 days); nothing deletes it, so it
// keeps status "active", takes one of the first 100 the app's Workers for Hire list
// reads, and holds one of its account's 10 slots. The simulations tick
// (../simulations/tick) calls cleanExpiredHirePosts every minute; it does the work at
// most once a day. It only touches posts listed on our cards
// (gig_simulations_config/hire/batches), never a real worker's post.

import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";

export const HIRE_COL = "hire_posts";
export const HIRE_BATCHES = "gig_simulations_config/hire/batches";
const CLEANUP_DOC = "gig_simulations_config/hire";
const DAY_MS = 24 * 60 * 60 * 1000;
/** Most posts deleted in one go; the rest go on the next tick. */
const MAX_PER_RUN = 200;

/** Takes deleted posts off every card that lists them. */
export async function offCards(ids: string[]) {
  for (const id of ids) {
    const cards = await adminDb.collection(HIRE_BATCHES).where("postIds", "array-contains", id).get();
    await Promise.all(cards.docs.map((c) => c.ref.update({ postIds: FieldValue.arrayRemove(id) })));
  }
}

/** Deletes one post and its views. */
export async function deletePost(id: string) {
  const ref = adminDb.doc(`${HIRE_COL}/${id}`);
  const views = await ref.collection("views").limit(450).get();
  const batch = adminDb.batch();
  views.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(ref);
  await batch.commit();
}

/**
 * Once a day: deletes our posts whose expiresAt has passed, takes them (and posts
 * already gone) off their cards, and deletes cards left with no posts.
 * Returns null when it isn't due yet.
 */
export async function cleanExpiredHirePosts(now = Date.now()): Promise<{ deleted: number; cards: number; more: boolean } | null> {
  const meta = adminDb.doc(CLEANUP_DOC);
  const last = ((await meta.get()).data()?.cleanedAt as Timestamp | undefined)?.toMillis?.() ?? 0;
  if (now - last < DAY_MS) return null;

  const cards = await adminDb.collection(HIRE_BATCHES).get();
  let deleted = 0, emptied = 0, more = false;
  for (const card of cards.docs) {
    const ids = ((card.data().postIds as string[] | undefined) ?? []).filter((x) => typeof x === "string" && x);
    const snaps = ids.length ? await adminDb.getAll(...ids.map((id) => adminDb.doc(`${HIRE_COL}/${id}`))) : [];
    const gone: string[] = [];
    for (const s of snaps) {
      if (!s.exists) { gone.push(s.id); continue; }
      const exp = (s.data()?.expiresAt as Timestamp | undefined)?.toMillis?.();
      if (exp == null || exp > now) continue;
      if (deleted >= MAX_PER_RUN) { more = true; continue; }
      await deletePost(s.id);
      deleted++;
      gone.push(s.id);
    }
    if (!gone.length) continue;
    if (gone.length === ids.length) { await card.ref.delete(); emptied++; }
    else await card.ref.update({ postIds: FieldValue.arrayRemove(...gone) });
  }
  // Not done (too many at once): leave cleanedAt so the next tick goes on.
  if (!more) await meta.set({ cleanedAt: Timestamp.fromMillis(now), cleanedLast: { deleted, cards: emptied } }, { merge: true });
  return { deleted, cards: emptied, more };
}
