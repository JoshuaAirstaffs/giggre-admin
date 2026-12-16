"use client";

// The right-side gig panel of the Bulk Open Gigs map: click a posted gig's
// pin to see the gig, and edit it. Saving goes through the bulk edit route
// (/api/admin/bulk-gigs/edit, check then save), so the same rules apply as
// the Excel bulk edit and the app's edit screen: only while the gig is open
// and nobody applied or was hired; skill and workers can't change.

import { useEffect, useState } from "react";
import { Loader2, MapPin, Pencil, X } from "lucide-react";
import { toast } from "@/components/ui/Toaster";
import { auth } from "@/lib/firebase";
import { readApiJson } from "@/lib/apiResponse";
import { writeLog } from "@/lib/activitylog";
import { useAuth } from "@/context/AuthContext";
import type { EditCheck, EditRow, EditableGig } from "@/lib/bulkEdit";
import { payText, useMapArea, whenText } from "./mapArea";
import { zoneOffsetMin } from "./simEngine";
import { HAS_GOOGLE_KEY, osmAddressesAt } from "./osmFallback";
import type { GenPlace } from "@/app/api/admin/bulk-gigs/places/route";

interface Loaded {
  gig: EditableGig;
  status: string;
  applicants: number;
  filled: number;
  createdAt: number | null;
  /** Why it can't be edited, or null. */
  locked: string | null;
}

/** The gig's time zone: Manila for pesos, else US Central (like the simulations). */
const zoneOf = (g: EditableGig) => (g.currencyCode === "PHP" ? "Asia/Manila" : "America/Chicago");
const zoneName = (z: string) => (z === "Asia/Manila" ? "Philippine time" : "US Central time");

/** ms → "2026-12-20T09:30" in the zone (for a datetime-local input). */
function toInput(ms: number, zone: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** "2026-12-20T09:30" in the zone → ms. */
function fromInput(v: string, zone: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let ms = wall - zoneOffsetMin(zone, wall) * 60_000;
  ms = wall - zoneOffsetMin(zone, ms) * 60_000; // right side of a clock change
  return ms;
}

async function call<T extends object>(body: object, zone?: string): Promise<T> {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin/bulk-gigs/edit", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...body, timeZone: zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone }),
  });
  const data = await readApiJson<T>(res);
  if (!res.ok) throw new Error(data.error ?? `Request failed (HTTP ${res.status}).`);
  return data;
}

type Form = { title: string; description: string; experience: string; payType: string; amount: string; hours: string; flexible: boolean; when: string; address: string;
  /** The new spot, after Move on map (null: the gig's own spot). */
  lat: number | null; lng: number | null };

/** The street address at a spot (Google through the places route, or OpenStreetMap on the test map); null if none. */
async function addressAt(pt: { lat: number; lng: number }): Promise<string | null> {
  if (!HAS_GOOGLE_KEY) return (await osmAddressesAt([pt]))[0]?.address ?? null;
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin/bulk-gigs/places", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ points: [pt] }),
  });
  const data = await readApiJson<{ places?: (GenPlace | null)[] }>(res);
  return res.ok ? data.places?.[0]?.address ?? null : null;
}

export default function GigDrawer() {
  const ctx = useMapArea();
  const { user } = useAuth();
  const id = ctx?.openGig ?? null;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [looking, setLooking] = useState(false);

  // The moving pin was dropped: the form takes the new spot and looks up its address.
  const moving = ctx?.moving ?? null;
  useEffect(() => {
    if (!moving || !form || (moving.lat === form.lat && moving.lng === form.lng)) return;
    const pt = { lat: moving.lat, lng: moving.lng };
    if (form.lat == null && data?.gig.lat === pt.lat && data?.gig.lng === pt.lng) return; // not moved yet
    setForm((f) => (f ? { ...f, ...pt } : f));
    setLooking(true);
    addressAt(pt)
      .then((a) => setForm((f) => (f && f.lat === pt.lat && f.lng === pt.lng ? { ...f, address: a ?? "" } : f)))
      .catch(() => setForm((f) => (f && f.lat === pt.lat ? { ...f, address: "" } : f)))
      .finally(() => setLooking(false));
  }, [moving?.lat, moving?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = async (gigId: string) => {
    setError(null);
    try { setData(await call<Loaded>({ action: "get", gigId })); }
    catch (e: any) { setData(null); setError(e.message); }
  };
  useEffect(() => {
    setData(null); setForm(null); setProblems([]);
    ctx?.setMoving(null);
    if (id) load(id);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ctx) return null;
  const stopMoving = () => ctx.setMoving(null);
  const close = () => { stopMoving(); ctx.setOpenGig(null); };
  const g = data?.gig;
  const zone = g ? zoneOf(g) : "Asia/Manila";

  const startEdit = () => {
    if (!g) return;
    setProblems([]);
    setForm({
      title: g.title, description: g.description, experience: g.experience, payType: g.payType, amount: String(g.amount),
      hours: g.hours == null ? "" : String(g.hours), flexible: g.scheduledAt == null,
      when: g.scheduledAt == null ? "" : toInput(g.scheduledAt, zone), address: g.address, lat: null, lng: null,
    });
  };

  const save = async () => {
    if (!g || !form) return;
    const when = form.flexible ? null : fromInput(form.when, zone);
    if (!form.flexible && when == null) { setProblems(["Pick a date and time, or tick Flexible."]); return; }
    const row: EditRow = {
      row: 0, gigId: g.id, host: g.hostId, version: g.version,
      title: form.title.trim(), description: form.description.trim(), skill: g.skill, workers: String(g.workers),
      experience: form.experience, payType: form.payType, amount: form.amount.trim(), hours: form.hours.trim(),
      scheduledAt: when == null ? "" : new Date(when).toISOString(), scheduleText: form.when,
      address: form.address.trim(),
      // Moved on the map: that spot (its address as looked up, or the map's own).
      // Same address: the gig's exact spot stays. A typed new address is looked up.
      lat: form.lat != null ? String(form.lat) : form.address.trim() === g.address && g.lat != null ? String(g.lat) : "",
      lng: form.lng != null ? String(form.lng) : form.address.trim() === g.address && g.lng != null ? String(g.lng) : "",
    };
    setSaving(true); setProblems([]);
    try {
      const { check } = await call<{ check: EditCheck }>({ action: "check", row }, zone);
      if (check.errors.length) { setProblems(check.errors); return; }
      if (!check.changes.length) { toast.info("Nothing changed"); setForm(null); stopMoving(); return; }
      const res = await call<{ check: EditCheck }>({ action: "save", row, resolved: check.resolved ?? null }, zone);
      if (!res.check.saved) { setProblems(res.check.errors.length ? res.check.errors : ["Save failed."]); return; }
      toast.success("Gig saved", check.changes.map((c) => c.label).join(", "));
      if (user) {
        await writeLog({
          actorId: user.uid, actorName: user.displayName ?? user.email ?? "Admin", actorEmail: user.email ?? undefined,
          module: "gig_management", action: "gig_updated",
          description: `Edited Open Gig "${res.check.title || g.title}" (ID: ${g.id}) from the Bulk Open Gigs map: ${check.changes.map((c) => c.label).join(", ")}`,
          targetId: g.id, targetName: g.title,
          meta: { other: { source: "bulk-gigs-map", changes: check.changes } },
        }).catch(() => {});
      }
      setForm(null);
      stopMoving();
      await load(g.id);
      ctx.gigEdited(g.id);
    } catch (e: any) {
      setProblems([e.message]);
    } finally { setSaving(false); }
  };

  const set = (k: keyof Form, v: string | boolean) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const statusColor = data?.status === "open" ? "#16a34a" : data?.status === "expired" ? "#a16207" : "#64748b";

  return (
    <aside className={`gd-panel${id ? "" : " closed"}`} aria-hidden={!id}>
      <style>{`
        .gd-panel { position: absolute; top: 0; right: 0; bottom: 0; z-index: 8; width: min(420px, 100%); background: var(--bg-base); border-left: 1px solid var(--border);
          box-shadow: -10px 0 30px rgba(0,0,0,.18); display: flex; flex-direction: column; transition: transform .22s ease; }
        .gd-panel.closed { transform: translateX(105%); pointer-events: none; }
        .gd-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--border); background: var(--bg-surface); }
        .gd-head b { font-size: 14px; color: var(--text-primary); }
        .gd-x { display: inline-flex; padding: 6px; border-radius: 8px; border: 0; background: transparent; color: var(--text-secondary); cursor: pointer; }
        .gd-x:hover { background: var(--bg-elevated); color: var(--text-primary); }
        .gd-body { flex: 1; overflow: auto; padding: 16px; display: flex; flex-direction: column; gap: 12px; font-size: 13px; color: var(--text-secondary); }
        .gd-title { font-size: 17px; font-weight: 700; color: var(--text-primary); line-height: 1.3; margin: 0; }
        .gd-badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; text-transform: capitalize; }
        .gd-badge i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
        .gd-grid { display: grid; grid-template-columns: 110px 1fr; gap: 6px 10px; }
        .gd-grid dt { color: var(--text-secondary); }
        .gd-grid dd { margin: 0; color: var(--text-primary); word-break: break-word; }
        .gd-desc { white-space: pre-wrap; color: var(--text-primary); line-height: 1.5; background: var(--bg-surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; }
        .gd-photos { display: flex; gap: 6px; flex-wrap: wrap; }
        .gd-photos img { width: 72px; height: 72px; object-fit: cover; border-radius: 8px; border: 1px solid var(--border); }
        .gd-note { font-size: 12px; padding: 8px 10px; border-radius: 8px; background: var(--bg-elevated); border: 1px solid var(--border); }
        .gd-err { font-size: 12px; padding: 8px 10px; border-radius: 8px; color: var(--red); border: 1px solid var(--red); background: transparent; margin: 0; padding-left: 26px; }
        .gd-form { display: flex; flex-direction: column; gap: 10px; }
        .gd-form label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: var(--text-secondary); }
        .gd-form input, .gd-form textarea, .gd-form select { font: inherit; font-size: 13px; padding: 7px 9px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-primary); }
        .gd-form textarea { min-height: 110px; resize: vertical; }
        .gd-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .gd-check { flex-direction: row !important; align-items: center; gap: 6px !important; font-weight: 500 !important; }
        .gd-foot { display: flex; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--border); background: var(--bg-surface); }
        .gd-btn { display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: 13px; font-weight: 600; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg-elevated); color: var(--text-primary); cursor: pointer; }
        .gd-btn.primary { background: var(--blue); border-color: var(--blue); color: #fff; }
        .gd-btn:disabled { opacity: .5; cursor: default; }
      `}</style>
      <div className="gd-head">
        <b>{form ? "Edit gig" : "Gig"}</b>
        <button type="button" className="gd-x" onClick={close} aria-label="Close"><X size={18} /></button>
      </div>
      <div className="gd-body">
        {error ? <p className="gd-note" style={{ color: "var(--red)" }}>{error}</p>
          : !g || !data ? <span><Loader2 size={13} className="wb-spin" /> Loading the gig…</span>
          : form ? (
            <div className="gd-form">
              <label>Title<input value={form.title} maxLength={200} onChange={(e) => set("title", e.target.value)} /></label>
              <label>Description<textarea value={form.description} onChange={(e) => set("description", e.target.value)} /></label>
              <div className="gd-two">
                <label>Pay type
                  <select value={form.payType} onChange={(e) => set("payType", e.target.value)}><option value="flat">Flat</option><option value="hourly">Hourly</option></select>
                </label>
                <label>Amount ({g.currencyCode})<input type="number" min={1} value={form.amount} onChange={(e) => set("amount", e.target.value)} /></label>
              </div>
              <div className="gd-two">
                <label>Experience
                  <select value={form.experience} onChange={(e) => set("experience", e.target.value)}>
                    <option value="entry">Entry</option><option value="intermediate">Intermediate</option><option value="expert">Expert</option>
                  </select>
                </label>
                <label>Est. hours<input type="number" min={0} step="0.5" value={form.hours} placeholder="—" onChange={(e) => set("hours", e.target.value)} /></label>
              </div>
              <label className="gd-check"><input type="checkbox" checked={form.flexible} onChange={(e) => set("flexible", e.target.checked)} /> Flexible (no date)</label>
              {!form.flexible && <label>Date and time ({zoneName(zone)})<input type="datetime-local" value={form.when} onChange={(e) => set("when", e.target.value)} /></label>}
              <label>Address
                <div style={{ display: "flex", gap: 6 }}>
                  <input style={{ flex: 1, minWidth: 0 }} value={looking ? "Looking up the address…" : form.address} disabled={looking} onChange={(e) => set("address", e.target.value)} />
                  {moving ? (
                    <button type="button" className="gd-btn" onClick={stopMoving} title="Stop moving the pin">Done</button>
                  ) : (
                    <button type="button" className="gd-btn" disabled={g.lat == null && form.lat == null}
                      onClick={() => ctx.setMoving({ id: g.id, lat: form.lat ?? g.lat!, lng: form.lng ?? g.lng! })} title="Drag the gig's pin to a new spot on the map">
                      <MapPin size={13} /> Move on map
                    </button>
                  )}
                </div>
              </label>
              {moving && <span className="gd-note" style={{ borderColor: "#db2777" }}>Drag the <b style={{ color: "#db2777" }}>pink pin</b> on the map to the gig&apos;s new spot. The address fills in by itself.</span>}
              {form.lat != null && !moving && <span style={{ fontSize: 11.5 }}>New spot: {form.lat.toFixed(5)}, {form.lng!.toFixed(5)}</span>}
              <span style={{ fontSize: 11.5 }}>Skill ({g.skill}) and workers needed ({g.workers}) can&apos;t be changed. A new address is looked up on the map.</span>
              {problems.length > 0 && <ul className="gd-err">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
            </div>
          ) : (
            <>
              <span className="gd-badge"><i style={{ background: statusColor }} />{data.status || "unknown"}{data.applicants ? ` · ${data.applicants} applicant${data.applicants === 1 ? "" : "s"}` : ""}{data.filled ? ` · ${data.filled} hired` : ""}</span>
              <h3 className="gd-title">{g.title}</h3>
              <dl className="gd-grid">
                <dt>Pay</dt><dd>{payText(g.amount, g.currencyCode, g.payType)}{g.payType === "flat" ? " (flat)" : ""}</dd>
                <dt>When</dt><dd>{whenText(g.scheduledAt, zone)}{g.scheduledAt != null ? ` (${zoneName(zone)})` : ""}</dd>
                <dt>Est. hours</dt><dd>{g.hours ?? "—"}</dd>
                <dt>Workers</dt><dd>{g.workers}</dd>
                <dt>Experience</dt><dd style={{ textTransform: "capitalize" }}>{g.experience}</dd>
                <dt>Skill</dt><dd>{g.skill || "—"}</dd>
                <dt>Host</dt><dd>{g.hostName || "—"}{g.hostEmail ? <><br /><span style={{ color: "var(--text-secondary)" }}>{g.hostEmail}</span></> : null}</dd>
                <dt>Address</dt><dd>{g.address || "—"}</dd>
                <dt>Posted</dt><dd>{data.createdAt ? new Date(data.createdAt).toLocaleString() : "—"}</dd>
                <dt>Gig ID</dt><dd style={{ fontFamily: "monospace", fontSize: 12 }}>{g.id}</dd>
              </dl>
              <div className="gd-desc">{g.description}</div>
              {!!g.images?.length && <div className="gd-photos">{g.images.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="" /></a>)}</div>}
              {data.locked && <p className="gd-note">Can&apos;t be edited: {data.locked}</p>}
            </>
          )}
      </div>
      {g && data && (
        <div className="gd-foot">
          {form ? (
            <>
              <button type="button" className="gd-btn primary" disabled={saving || looking} onClick={save}>{saving ? <Loader2 size={13} className="wb-spin" /> : null} Save</button>
              <button type="button" className="gd-btn" disabled={saving} onClick={() => { setForm(null); setProblems([]); stopMoving(); }}>Cancel</button>
            </>
          ) : (
            <button type="button" className="gd-btn primary" disabled={!!data.locked} title={data.locked ?? "Edit this gig"} onClick={startEdit}><Pencil size={13} /> Edit</button>
          )}
        </div>
      )}
    </aside>
  );
}
