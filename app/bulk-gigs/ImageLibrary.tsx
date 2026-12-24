"use client";

// Image library window (button on the Bulk Open Gigs map): the photos kept per
// GSIN skill that generated gigs and gig simulations take their photo from.
// AI-made photos land here by themselves; admins can upload more, and delete
// bad ones (gigs that already use a photo keep their own copy).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImagePlus, Images, Loader2, Trash2 } from "lucide-react";
import Modal from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toaster";
import { shrinkPhoto } from "@/lib/gigPhotos";
import { libraryApi, type LibraryItem, type LibrarySkill } from "./libraryApi";

export default function ImageLibrary({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [skills, setSkills] = useState<LibrarySkill[] | null>(null);
  const [limits, setLimits] = useState({ min: 100, max: 200 });
  const [skill, setSkill] = useState<string | null>(null);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [onlyWith, setOnlyWith] = useState(true);
  const [busy, setBusy] = useState("");
  const [find, setFind] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  // Simulation gigs posted before the library existed (no photo yet).
  const [without, setWithout] = useState<string[] | null>(null);
  const [fill, setFill] = useState("");
  const stopFill = useRef(false);
  const loadWithout = () => libraryApi.postedWithout().then(setWithout).catch(() => setWithout(null));
  const fillPosted = async () => {
    const ids = [...(without ?? [])];
    if (!ids.length) return;
    stopFill.current = false;
    let done = 0, ok = 0, made = 0, failed = 0, lastError = "";
    const total = ids.length;
    const label = () => setFill(`Adding photos ${done}/${total}… (${made} new, ${ok - made} from the library)`);
    label();
    await Promise.all(Array.from({ length: Math.min(3, ids.length) }, async () => {
      while (ids.length && !stopFill.current) {
        const id = ids.shift()!;
        try {
          const r = await libraryApi.attach(id);
          if (r.ok) { ok++; if (r.made) made++; }
          else if (!r.skipped) { failed++; lastError = r.error ?? ""; }
        } catch (e: any) { failed++; lastError = String(e?.message ?? e); }
        finally { done++; label(); }
      }
    }));
    setFill("");
    toast.success(`${ok} posted gig${ok === 1 ? "" : "s"} got a photo`, made ? `${made} new photos were made and saved in the library.` : undefined);
    if (failed) toast.warning(`${failed} without a photo`, lastError);
    loadWithout(); loadSkills(); if (skill) loadItems(skill);
  };

  const loadSkills = () => libraryApi.list().then((r) => {
    setSkills(r.skills); setLimits({ min: r.min, max: r.max });
    // An empty library: show every skill (GSIN), so photos can be uploaded to one.
    if (!r.skills.some((s) => s.count > 0)) setOnlyWith(false);
  }).catch((e) => toast.error("Couldn't load the image library", e.message));
  const loadItems = (s: string) => { setItems(null); libraryApi.items(s).then(setItems).catch((e) => { toast.error("Couldn't load the photos", e.message); setItems([]); }); };
  useEffect(() => { if (open) { loadSkills(); loadWithout(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open && skill) loadItems(skill); }, [open, skill]); // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (files: File[]) => {
    if (!skill) return;
    const imgs = files.filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type));
    if (imgs.length < files.length) toast.warning("Some files skipped", "Use JPG, PNG or WebP photos.");
    let ok = 0;
    for (let i = 0; i < imgs.length; i++) {
      setBusy(`Uploading ${i + 1}/${imgs.length}…`);
      try { await libraryApi.upload(skill, await shrinkPhoto(imgs[i])); ok++; } catch (e: any) { toast.error(`Couldn't upload ${imgs[i].name}`, e.message); }
    }
    setBusy("");
    if (ok) { toast.success(`${ok} photo${ok === 1 ? "" : "s"} added to ${skill}`); loadItems(skill); loadSkills(); }
  };
  const remove = async (it: LibraryItem) => {
    if (!confirm("Delete this photo from the library? Gigs that already use it keep their own copy.")) return;
    try { await libraryApi.remove(it.id); setItems((xs) => xs?.filter((x) => x.id !== it.id) ?? null); loadSkills(); }
    catch (e: any) { toast.error("Couldn't delete", e.message); }
  };

  const shown = (skills ?? []).filter((s) => (!onlyWith || s.count > 0) && s.skill.toLowerCase().includes(find.trim().toLowerCase()));
  const cur = skills?.find((s) => s.skill === skill);

  // On document.body: the map's top bar is transformed, which would trap a fixed overlay inside it.
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <Modal open={open} onClose={onClose} title="Gig image library" size="xl">
      <style>{`
        .il { display: grid; grid-template-columns: 240px 1fr; gap: 14px; min-height: 420px; }
        .il-side { border-right: 1px solid var(--border); padding-right: 10px; display: flex; flex-direction: column; gap: 6px; max-height: 64vh; overflow: auto; }
        .il-sk { display: flex; justify-content: space-between; gap: 8px; padding: 6px 8px; border-radius: 8px; cursor: pointer; font-size: 13px; border: 1px solid transparent; background: none; color: var(--text-primary); text-align: left; }
        .il-sk:hover { background: var(--bg-hover, rgba(0,0,0,.04)); }
        .il-sk.on { border-color: var(--accent, #f97316); background: var(--bg-hover, rgba(0,0,0,.04)); }
        .il-n { color: var(--text-secondary); font-variant-numeric: tabular-nums; }
        .il-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; max-height: 58vh; overflow: auto; }
        .il-item { position: relative; border-radius: 8px; overflow: hidden; border: 1px solid var(--border); aspect-ratio: 1; }
        .il-item img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .il-tag { position: absolute; left: 4px; bottom: 4px; font-size: 10.5px; padding: 1px 6px; border-radius: 6px; background: rgba(0,0,0,.6); color: #fff; }
        .il-del { position: absolute; right: 4px; top: 4px; border: none; border-radius: 6px; background: rgba(0,0,0,.6); color: #fff; padding: 3px; cursor: pointer; display: none; }
        .il-item:hover .il-del { display: block; }
        .il-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; font-size: 13px; }
        .il-note { font-size: 12px; color: var(--text-secondary); }
      `}</style>
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; upload(fs); }} />
      <p className="il-note" style={{ marginTop: 0 }}>
        Generated gigs and gig simulations take their photo from here. While a skill has under {limits.min} photos, new ones are made with AI and saved here; after that a photo not used within 50 miles of the gig is picked (new ones only when every photo was used that close, up to {limits.max}). No two gigs within 50 miles share a photo.
      </p>
      <div className="il-head" style={{ padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 10 }}>
        <span>Gig simulation gigs posted without a photo: <b>{without == null ? "…" : without.length}</b></span>
        {fill ? <><span className="il-note"><Loader2 size={12} className="wb-spin" /> {fill}</span><button type="button" className="bm-btn" onClick={() => { stopFill.current = true; }}>Stop</button></>
          : <button type="button" className="bm-btn primary" disabled={!without?.length} onClick={fillPosted} title="Each gets a photo from the image library of its skill (same rules as new gigs). Gigs someone applied to or was hired for are left as they are.">
              <Images size={13} /> Add photos from library
            </button>}
      </div>
      <div className="il">
        <div className="il-side">
          <input className="wb-sort" placeholder="Find a skill (GSIN)…" value={find} onChange={(e) => setFind(e.target.value)} />
          <label className="il-note"><input type="checkbox" checked={onlyWith} onChange={(e) => setOnlyWith(e.target.checked)} /> Only skills with photos</label>
          {!skills ? <span className="il-note"><Loader2 size={12} className="wb-spin" /> Loading…</span>
            : !shown.length ? <span className="il-note">{onlyWith ? "No skill has photos yet. Untick to add photos to one." : "No skill named like that."}</span>
            : shown.map((s) => (
              <button key={s.skill} type="button" className={`il-sk${skill === s.skill ? " on" : ""}`} onClick={() => setSkill(s.skill)}>
                <span>{s.skill}</span><span className="il-n">{s.count}</span>
              </button>
            ))}
        </div>
        <div>
          {!skill ? <p className="il-note">Choose a skill to see its photos or upload more.</p> : (
            <>
              <div className="il-head">
                <b>{skill}</b>
                <span className="il-note">{cur ? `${cur.count} photos · ${cur.ai} AI · ${cur.uploaded} uploaded` : ""}{cur && cur.count < limits.min ? ` · still making new ones until ${limits.min}` : ""}</span>
                <button type="button" className="bm-btn primary" disabled={!!busy} onClick={() => fileRef.current?.click()}><ImagePlus size={13} /> Upload photos</button>
                {busy && <span className="il-note"><Loader2 size={12} className="wb-spin" /> {busy}</span>}
              </div>
              {!items ? <span className="il-note"><Loader2 size={12} className="wb-spin" /> Loading photos…</span>
                : !items.length ? <p className="il-note">No photos for {skill} yet. Upload some, or they're made with AI the next time a {skill} gig is generated.</p>
                : (
                  <div className="il-grid">
                    {items.map((it) => (
                      <div key={it.id} className="il-item" title={[it.title, it.spots.length ? `Used by ${it.uses} gig${it.uses === 1 ? "" : "s"} in ${it.spots.length} spot${it.spots.length === 1 ? "" : "s"} (never two within 50 miles)` : "Not used yet"].filter(Boolean).join("\n")}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={it.url} alt={it.title ?? skill} loading="lazy" />
                        <span className="il-tag">{it.source === "upload" ? "Uploaded" : "AI"} · {it.uses} {it.uses === 1 ? "gig" : "gigs"}</span>
                        <button type="button" className="il-del" aria-label="Delete photo" onClick={() => remove(it)}><Trash2 size={13} /></button>
                      </div>
                    ))}
                  </div>
                )}
            </>
          )}
        </div>
      </div>
    </Modal>,
    document.body,
  );
}

/** The map button that opens the library. */
export function ImageLibraryButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="bm-btn" onClick={() => setOpen(true)} title="Photos per skill (GSIN) that generated gigs use"><Images size={13} /> Image library</button>
      <ImageLibrary open={open} onClose={() => setOpen(false)} />
    </>
  );
}
