// The gig image library from the page (api/admin/bulk-gigs/image-library):
// photos per GSIN skill that generated gigs take their photo from.

import { auth } from "@/lib/firebase";
import { readApiJson } from "@/lib/apiResponse";
import type { LibraryItem } from "@/app/api/admin/bulk-gigs/image-library/route";

export type { LibraryItem };
export interface LibrarySkill { skill: string; count: number; ai: number; uploaded: number }
/** A library photo picked for a gig (not yet copied to the host). */
export interface LibPick { id: string; url: string; made: boolean }

const URL_ = "/api/admin/bulk-gigs/image-library";

async function call<T>(body: object): Promise<T> {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(URL_, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const data = await readApiJson<T & { error?: string }>(res);
  if (!res.ok) throw new Error(data.error ?? `Image library failed (HTTP ${res.status}).`);
  return data;
}

/** The city a gig is in, as the library counts it (a photo repeats only in other cities). */
export const cityOf = (place?: Record<string, string> | null) =>
  [place?.city, place?.province ?? place?.state ?? place?.region, place?.countryCode].filter(Boolean).join(", ");

export const libraryApi = {
  list: () => call<{ skills: LibrarySkill[]; min: number; max: number }>({ action: "list" }),
  items: (skill: string) => call<{ items: LibraryItem[] }>({ action: "items", skill }).then((r) => r.items),
  /** A photo for one gig: from the library, or a new one made (and saved) when needed. */
  pick: async (g: { skill: string; title: string; description: string; place?: Record<string, string> | null }): Promise<LibPick | null> => {
    const r = await call<{ item: { id: string; url: string } | null; made: boolean; error?: string }>({ action: "pick", skill: g.skill, title: g.title, description: g.description, city: cityOf(g.place) });
    if (!r.item) { if (r.error) throw new Error(r.error); return null; }
    return { ...r.item, made: r.made };
  },
  /** The gig's own copy of a library photo, in the host's folder. */
  use: (id: string, hostId: string) => call<{ url: string; path: string }>({ action: "use", id, hostId }),
  /** Open simulation gigs that were posted without a photo. */
  postedWithout: () => call<{ gigIds: string[] }>({ action: "postedWithout" }).then((r) => r.gigIds),
  /** Gives one of those a photo from the library (made new while the skill's library is small). */
  attach: (gigId: string) => call<{ ok: boolean; made?: boolean; skipped?: boolean; error?: string }>({ action: "attach", gigId }),
  remove: (id: string) => call<{ ok: true }>({ action: "delete", id }),
  upload: async (skill: string, photo: Blob): Promise<LibraryItem> => {
    const token = await auth.currentUser?.getIdToken();
    const res = await fetch(`${URL_}?action=upload&skill=${encodeURIComponent(skill)}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": photo.type || "image/jpeg" }, body: photo });
    const data = await readApiJson<{ item: LibraryItem }>(res);
    if (!res.ok) throw new Error(data.error ?? `Upload failed (HTTP ${res.status}).`);
    return data.item;
  },
};
