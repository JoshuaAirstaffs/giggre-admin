"use client";

// Post to Hire cards, in the left sidebar under the gig simulations: one card
// per Create Post to Hire batch (no simulation: posts end by themselves after
// 14 days, as in the app). Every card's posts (teal megaphone badges) and area
// (blue dashed outline) are always on the map; opening a card makes its area the map's area; hovering a badge shows the post, clicking it opens the
// post panel (HireDrawer) to edit or delete it. The cards live in
// gig_simulations_config/hire/batches (api/admin/bulk-gigs/hire-posts).

import { useEffect, useState } from "react";
import { Loader2, Megaphone, Pencil, Trash2, X } from "lucide-react";
import { toast } from "@/components/ui/Toaster";
import { ConfirmDialog } from "@/components/ui/Modal";
import { writeLog } from "@/lib/activitylog";
import { useAuth } from "@/context/AuthContext";
import { auth } from "@/lib/firebase";
import { readApiJson } from "@/lib/apiResponse";
import { GEN_COUNTRIES, type GenCountry } from "@/lib/genAreas";
import type { HireBatch, HirePostView } from "@/app/api/admin/bulk-gigs/hire-posts/route";
import { HIRE_AREA_COLOR, HIRE_COLOR, useMapArea, type HirePin } from "./mapArea";
import { Flag } from "./flags";

export async function hireApi<T>(body: object): Promise<T> {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin/bulk-gigs/hire-posts", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await readApiJson<T & { error?: string }>(res);
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
const daysLeft = (ms: number) => Math.max(0, Math.ceil((ms - Date.now()) / 86_400_000));

/** How a saved post shows on the map. */
export const hirePinOf = (p: HirePostView, account = ""): HirePin => ({
  // Drawn where it was put in the area; older cards only have the ~1 km point.
  id: `post_${p.id}`, postId: p.id, lat: p.spot?.lat ?? p.lat ?? 0, lng: p.spot?.lng ?? p.lng ?? 0, name: p.name, message: p.message, skills: p.skills, account,
  state: "posted", off: p.live ? undefined : p.status === "paused" ? "hidden" : "expired",
});

export default function HireCards() {
  const ctx = useMapArea();
  const { user } = useAuth();
  const [batches, setBatches] = useState<HireBatch[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<HireBatch | null>(null);

  const load = async () => {
    try { setBatches((await hireApi<{ batches: HireBatch[] }>({ action: "batches" })).batches); }
    catch (e: any) { setBatches([]); toast.error("Couldn't load the Post to Hire cards", e.message); }
  };
  // Again whenever posts are made, edited or deleted on the page.
  useEffect(() => { load(); }, [ctx?.hireChanged]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every card's posts and area are always on the map (blue dashed outlines),
  // whether its card is open or not.
  useEffect(() => {
    ctx?.setHireCardPins((batches ?? []).flatMap((b) => b.posts.filter((p) => p.exists && p.lat != null).map((p) => hirePinOf(p))));
    ctx?.setHireAreas((batches ?? []).filter((b) => b.area.length >= 3).map((b) => ({ id: b.id, name: b.name, area: b.area, kind: "hire" as const })));
  }, [batches]); // eslint-disable-line react-hooks/exhaustive-deps
  // The open card's area is the map's area (drawn solid, not dashed).
  useEffect(() => { ctx?.setHireCardOpen(openId); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  // A gig simulation opened: this card closes (the area is the simulation's now).
  useEffect(() => { if (ctx?.activeSimId) setOpenId(null); }, [ctx?.activeSimId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Its area clicked on the map: open the card.
  useEffect(() => {
    const b = batches?.find((x) => x.id === ctx?.pickedHire?.id);
    if (!b) return;
    if (openId !== b.id) open(b);
    setTimeout(() => document.getElementById(`hc-${b.id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 300);
  }, [ctx?.pickedHire?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ctx) return null;

  function open(b: HireBatch) {
    if (!ctx) return;
    if (openId === b.id) { setOpenId(null); ctx.setArea(null); return; }
    setOpenId(b.id);
    ctx.setActiveSimId(null);
    ctx.setCountry(b.country as GenCountry);
    if (b.area.length >= 3) ctx.setArea(b.area);
  }

  const del = async (b: HireBatch) => {
    setConfirmDel(null);
    setBusy(b.id);
    try {
      const r = await hireApi<{ deleted: string[] }>({ action: "batchDelete", id: b.id });
      if (user) {
        await writeLog({
          actorId: user.uid, actorName: user.displayName ?? user.email ?? "Admin", actorEmail: user.email ?? undefined, module: "gig_management",
          action: "gig_deleted", description: `Deleted the Post to Hire card "${b.name}" and its ${plural(r.deleted.length, "post")} from the Bulk Open Gigs map`, targetId: b.id, targetName: b.name,
        }).catch(() => {});
      }
      if (openId === b.id) { setOpenId(null); ctx.setArea(null); }
      toast.success(`Deleted "${b.name}"`, plural(r.deleted.length, "post"));
      ctx.hireChange();
    } catch (e: any) {
      toast.error("Couldn't delete the card", e.message);
    } finally { setBusy(null); }
  };

  const rename = async (b: HireBatch, name: string) => {
    setRenaming(null);
    if (!name.trim() || name.trim() === b.name) return;
    try { await hireApi({ action: "batchRename", id: b.id, name: name.trim() }); load(); }
    catch (e: any) { toast.error("Couldn't rename", e.message); }
  };

  return (
    <>
      <div className="sc-side-head" style={{ paddingTop: 14, borderTop: "1px solid var(--border)", marginTop: 6 }}>
        <Megaphone size={15} style={{ color: HIRE_COLOR }} /><b>Post to Hire {batches ? `(${batches.length})` : ""}</b>
      </div>
      {!batches ? <span className="sc-empty"><Loader2 size={12} className="wb-spin" /> Loading…</span>
        : !batches.length ? <span className="sc-empty">None yet. Click <b>Create Post to Hire</b>, draw an area, generate and post: the posts become a card here.</span>
        : batches.map((b) => {
          const alive = b.posts.filter((p) => p.exists);
          const live = alive.filter((p) => p.live).length;
          const hidden = alive.filter((p) => p.status === "paused").length;
          const expired = alive.length - live - hidden;
          const ends = alive.filter((p) => p.live && p.expiresAt).map((p) => p.expiresAt!);
          const isOpen = openId === b.id;
          return (
            <div key={b.id} id={`hc-${b.id}`} className={`sc-item${isOpen ? " on" : ""}`} style={isOpen ? { borderColor: HIRE_AREA_COLOR } : undefined}>
              <div className="sc-line" onClick={() => open(b)} title={isOpen ? "Close it" : "Show its posts on the map"}>
                <span className="sc-dot" style={{ background: live ? HIRE_COLOR : "#94a3b8" }} title={live ? "Live" : "Nothing live"} />
                <Flag country={b.country as GenCountry} />
                <span className="nm">{b.name}</span>
                {busy === b.id ? <Loader2 size={12} className="wb-spin" /> : <span className="ct"><b style={{ color: "var(--text-primary)" }}>{live}</b>/{alive.length}</span>}
              </div>
              {isOpen && (
                <div className="sc-body">
                  {renaming === b.id && <input className="sc-num" style={{ width: "100%", fontWeight: 600 }} autoFocus defaultValue={b.name} onBlur={(e) => rename(b, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />}
                  <span>{GEN_COUNTRIES[b.country as GenCountry] ?? b.country} · <b style={{ color: "var(--text-primary)" }}>{live}</b> live{hidden ? ` · ${hidden} hidden` : ""}{expired ? ` · ${expired} ended` : ""}</span>
                  {ends.length > 0 && <span>Ends by itself in {daysLeft(Math.min(...ends))}–{daysLeft(Math.max(...ends))} days (14 days after posting or editing)</span>}
                  <span>{plural(alive.reduce((n, p) => n + p.views, 0), "view")} by hosts · made {b.createdAt ? new Date(b.createdAt).toLocaleDateString() : "—"}</span>
                  <span style={{ fontSize: 11 }}>Hover a teal badge on the map to see the post; click it to edit or delete it.</span>
                  <div style={{ display: "flex", flexDirection: "column", gap: 2, maxHeight: 220, overflowY: "auto" }}>
                    {alive.map((p) => (
                      <button key={p.id} type="button" className="sc-btn" style={{ justifyContent: "space-between", border: 0, background: ctx.openHirePost === p.id ? "var(--bg-elevated)" : "transparent", padding: "3px 4px" }}
                        onMouseEnter={() => ctx.setFocus(`post_${p.id}`)} onMouseLeave={() => ctx.setFocus(null)} onClick={() => ctx.setOpenHirePost(p.id)}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                        <span style={{ color: p.live ? HIRE_COLOR : "var(--text-secondary)", flexShrink: 0 }}>{p.live ? "Live" : p.status === "paused" ? "Hidden" : "Ended"}</span>
                      </button>
                    ))}
                  </div>
                  <div className="sc-row">
                    <button type="button" className="sc-btn" title="Rename the card" onClick={() => setRenaming(renaming === b.id ? null : b.id)}><Pencil size={12} /> Rename</button>
                    <button type="button" className="sc-btn" disabled={busy === b.id} title="Delete the card and its posts" onClick={() => setConfirmDel(b)}><Trash2 size={12} /></button>
                    <button type="button" className="sc-btn" title="Close it" onClick={() => open(b)}><X size={12} /></button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      <ConfirmDialog
        open={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        onConfirm={() => confirmDel && del(confirmDel)}
        title={`Delete "${confirmDel?.name}"?`}
        confirmLabel="Delete"
        message={`Its ${plural(confirmDel?.posts.filter((p) => p.exists).length ?? 0, "post")} are deleted from the app too. Hosts will no longer see them.`}
      />
    </>
  );
}
