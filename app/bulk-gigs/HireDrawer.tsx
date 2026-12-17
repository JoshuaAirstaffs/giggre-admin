"use client";

// The right-side Post to Hire panel of the map: click a teal megaphone badge
// to see the post, edit it (name, message, up to 3 skills, live or hidden) or
// delete it. Saved through api/admin/bulk-gigs/hire-posts, which keeps the
// app's rules (hireRules.ts). Uses the gig panel's styles (gd-*, GigDrawer.tsx,
// always on this page).

import { useEffect, useState } from "react";
import { Loader2, Pencil, Trash2, X } from "lucide-react";
import { toast } from "@/components/ui/Toaster";
import { ConfirmDialog } from "@/components/ui/Modal";
import { writeLog } from "@/lib/activitylog";
import { useAuth } from "@/context/AuthContext";
import { loadSkillNames } from "@/lib/bulkGigs";
import type { HirePostView } from "@/app/api/admin/bulk-gigs/hire-posts/route";
import { HIRE_COLOR, useMapArea } from "./mapArea";
import { HIRE, hireContactIn } from "./hireRules";
import { hireApi } from "./HireCards";

interface Loaded { post: HirePostView; account: { id: string; name: string; email: string } | null }
type Form = { name: string; message: string; skills: string[]; live: boolean };

export default function HireDrawer() {
  const ctx = useMapArea();
  const { user } = useAuth();
  const id = ctx?.openHirePost ?? null;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [skills, setSkills] = useState<string[] | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    setData(null); setForm(null); setProblem(null); setError(null);
    if (!id) return;
    hireApi<Loaded>({ action: "get", id }).then(setData).catch((e) => setError(e.message));
  }, [id]);
  // The skills library, for the skill picker (loaded once, when editing first).
  useEffect(() => { if (form && !skills) loadSkillNames().then(setSkills).catch(() => setSkills([])); }, [form]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ctx) return null;
  const close = () => ctx.setOpenHirePost(null);
  const p = data?.post;
  const log = (action: "gig_updated" | "gig_deleted", description: string) => user && writeLog({
    actorId: user.uid, actorName: user.displayName ?? user.email ?? "Admin", actorEmail: user.email ?? undefined, module: "gig_management",
    action, description, targetId: p?.id, targetName: p?.name,
  }).catch(() => {});

  const formProblem = (f: Form): string | null => {
    const m = f.message.trim();
    if (!f.name.trim()) return "Add a name.";
    if (m.length < HIRE.messageMin) return `The message needs at least ${HIRE.messageMin} characters.`;
    if (m.length > HIRE.messageMax) return `The message can have at most ${HIRE.messageMax} characters.`;
    if (hireContactIn(m)) return "Remove phone numbers, emails, links and social accounts: hosts message them in the app.";
    return null;
  };

  const save = async () => {
    if (!form || !p) return;
    const bad = formProblem(form);
    if (bad) { setProblem(bad); return; }
    setSaving(true); setProblem(null);
    try {
      const r = await hireApi<{ ok: boolean; error?: string; post?: HirePostView }>({
        action: "update", id: p.id, patch: { name: form.name.trim(), message: form.message.trim(), skills: form.skills, status: form.live ? "active" : "paused" },
      });
      if (!r.ok || !r.post) { setProblem(r.error ?? "Couldn't save."); return; }
      const what = [form.name.trim() !== p.name && "name", form.message.trim() !== p.message && "message", form.skills.join() !== p.skills.join() && "skills",
        form.live !== (p.status === "active") && (form.live ? "shown" : "hidden")].filter(Boolean).join(", ");
      await log("gig_updated", `Edited the Post to Hire "${r.post.name}" (${p.id}) from the Bulk Open Gigs map${what ? `: ${what}` : ""}`);
      setData((d) => (d ? { ...d, post: r.post! } : d));
      setForm(null);
      toast.success("Post saved");
      ctx.hireChange();
    } catch (e: any) {
      setProblem(e.message);
    } finally { setSaving(false); }
  };

  const del = async () => {
    setConfirmDel(false);
    if (!p) return;
    setSaving(true);
    try {
      await hireApi({ action: "delete", ids: [p.id] });
      await log("gig_deleted", `Deleted the Post to Hire "${p.name}" (${p.id}) from the Bulk Open Gigs map`);
      toast.success("Post deleted");
      ctx.hireChange();
      close();
    } catch (e: any) {
      toast.error("Couldn't delete the post", e.message);
    } finally { setSaving(false); }
  };

  const statusText = !p ? "" : !p.exists ? "Deleted" : p.live ? "Live" : p.status === "paused" ? "Hidden from hosts" : "Ended (past 14 days)";
  const toggleSkill = (s: string) => setForm((f) => !f ? f : f.skills.includes(s) ? { ...f, skills: f.skills.filter((x) => x !== s) }
    : f.skills.length >= HIRE.maxSkills ? f : { ...f, skills: [...f.skills, s] });

  return (
    <aside className={`gd-panel${id ? "" : " closed"}`} aria-hidden={!id} style={{ zIndex: 9 }}>
      <div className="gd-head">
        <b>{form ? "Edit Post to Hire" : "Post to Hire"}</b>
        <button type="button" className="gd-x" onClick={close} aria-label="Close"><X size={18} /></button>
      </div>
      <div className="gd-body">
        {error ? <p className="gd-note" style={{ color: "var(--red)" }}>{error}</p>
          : !p ? <span><Loader2 size={13} className="wb-spin" /> Loading the post…</span>
          : !p.exists ? <p className="gd-note">This post was deleted.</p>
          : form ? (
            <div className="gd-form">
              <label>Name (shown on the post)<input value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label>Message
                <textarea value={form.message} maxLength={HIRE.messageMax} onChange={(e) => setForm({ ...form, message: e.target.value })} />
                <span style={{ fontWeight: 400, fontSize: 11.5 }}>{form.message.trim().length}/{HIRE.messageMax} · at least {HIRE.messageMin} · no phone, email, links or social accounts</span>
              </label>
              <label>Skills (up to {HIRE.maxSkills})
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                  {form.skills.map((s) => <button key={s} type="button" className="gd-btn" style={{ padding: "3px 9px", fontSize: 12, borderColor: HIRE_COLOR, color: HIRE_COLOR }} onClick={() => toggleSkill(s)}>{s} <X size={11} /></button>)}
                </div>
                {form.skills.length < HIRE.maxSkills && (
                  <select value="" onChange={(e) => e.target.value && toggleSkill(e.target.value)}>
                    <option value="">{skills ? "Add a skill…" : "Loading skills…"}</option>
                    {(skills ?? []).filter((s) => !form.skills.includes(s)).map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                )}
              </label>
              <label className="gd-check"><input type="checkbox" checked={form.live} onChange={(e) => setForm({ ...form, live: e.target.checked })} /> Live (hosts see it). Unticked: hidden from hosts.</label>
              <span style={{ fontSize: 11.5 }}>Like the app: changing the name, message or skills keeps the post up another {HIRE.days} days. An account can have {HIRE.maxLive} live posts.</span>
              {problem && <p className="gd-note" style={{ color: "var(--red)" }}>{problem}</p>}
            </div>
          ) : (
            <>
              <span className="gd-badge" style={{ textTransform: "none" }}><i style={{ background: p.live ? HIRE_COLOR : "#94a3b8" }} />{statusText}</span>
              <h3 className="gd-title">{p.name}</h3>
              <div className="gd-desc">{p.message}</div>
              <dl className="gd-grid">
                <dt>Skills</dt><dd>{p.skills.length ? p.skills.join(", ") : "—"}</dd>
                <dt>Ends</dt><dd>{p.expiresAt ? new Date(p.expiresAt).toLocaleString() : "—"}</dd>
                <dt>Views</dt><dd>{p.views.toLocaleString()} host{p.views === 1 ? "" : "s"}</dd>
                <dt>Account</dt><dd>{data?.account ? <>{data.account.name || "(no name)"}<br /><span style={{ color: "var(--text-secondary)" }}>{data.account.email}</span></> : p.workerId}</dd>
                <dt>Location</dt><dd>{p.lat?.toFixed(2)}, {p.lng?.toFixed(2)} (~1 km, like the app)</dd>
                <dt>Posted</dt><dd>{p.createdAt ? new Date(p.createdAt).toLocaleString() : "—"}</dd>
                <dt>Post ID</dt><dd style={{ fontFamily: "monospace", fontSize: 12 }}>{p.id}</dd>
              </dl>
              <p className="gd-note">Hosts&apos; offers and messages go to the account above (its own name shows on its profile and in chat).</p>
            </>
          )}
      </div>
      {p?.exists && (
        <div className="gd-foot">
          {form ? (
            <>
              <button type="button" className="gd-btn primary" disabled={saving} onClick={save}>{saving ? <Loader2 size={13} className="wb-spin" /> : null} Save</button>
              <button type="button" className="gd-btn" disabled={saving} onClick={() => { setForm(null); setProblem(null); }}>Cancel</button>
            </>
          ) : (
            <>
              <button type="button" className="gd-btn primary" style={{ background: HIRE_COLOR, borderColor: HIRE_COLOR }} disabled={saving}
                onClick={() => setForm({ name: p.name, message: p.message, skills: [...p.skills], live: p.status === "active" })}><Pencil size={13} /> Edit</button>
              <button type="button" className="gd-btn" disabled={saving} onClick={() => setConfirmDel(true)}>{saving ? <Loader2 size={13} className="wb-spin" /> : <Trash2 size={13} />} Delete</button>
            </>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirmDel}
        onClose={() => setConfirmDel(false)}
        onConfirm={del}
        title={`Delete ${p?.name ?? "this"}'s post?`}
        confirmLabel="Delete"
        message="It's deleted from the app. Hosts will no longer see it."
      />
    </aside>
  );
}
