"use client";

// Gig simulation cards over the Bulk Open Gigs map. Posting from Generate
// gigs makes a new simulation (or adds to the open one). Each card can be
// opened (its area, hosts and gigs on the map), run / paused, stepped once,
// tuned (target, how often, how many), have gigs added or removed, take a
// new area (gigs outside it are moved in), or be deleted.
// While a simulation runs, this page makes its changes on schedule (simEngine).

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, FastForward, Settings2, Loader2, MapPinned, Minus, Pause, Play, Plus, Trash2, X } from "lucide-react";
import { toast } from "@/components/ui/Toaster";
import { ConfirmDialog } from "@/components/ui/Modal";
import { GEN_COUNTRIES } from "@/lib/genAreas";
import { addGigs, isLive, prepare, readyCount, removeGigs, simApi, tick, type SimGig, type Simulation } from "./simEngine";
import { inPolygon, useMapArea } from "./mapArea";

/** How often the page checks whether a running simulation is due (and redraws the countdown). */
const CHECK_MS = 1000;

const ago = (ms: number | null) => {
  if (!ms) return "never";
  const s = Math.round((Date.now() - ms) / 1000);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

export default function SimCards() {
  const ctx = useMapArea();
  const [sims, setSims] = useState<Simulation[] | null>(null);
  const [live, setLive] = useState<Map<string, SimGig[]>>(new Map());
  const [busy, setBusy] = useState<Map<string, string>>(new Map());
  const [collapsed, setCollapsed] = useState(false);
  /** Cards with their settings shown (each card has its own; several can be open). */
  const [editing, setEditing] = useState<Set<string>>(new Set());
  const toggleEdit = (id: string) => setEditing((e) => { const n = new Set(e); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [confirmDel, setConfirmDel] = useState<Simulation | null>(null);
  const [, setNow] = useState(0);
  /** Gigs that just came or went, for the map's glow (~2 s). */
  const [flash, setFlash] = useState<Map<string, { kind: "new" | "gone"; gig: SimGig }>>(new Map());
  /** New gigs glow 2 s; gone ones fly up red (~1.2 s). */
  const FLASH_MS = 2000;
  // Next changes got ready in the background: which simulation is being prepared.
  const [preparing, setPreparing] = useState<string | null>(null);
  const prepRef = useRef(false);
  const prepNext = async (s: Simulation) => {
    if (prepRef.current) return;
    prepRef.current = true; setPreparing(s.id);
    try { await prepare(s, liveRef.current.get(s.id) ?? []); } catch { /* tried again later */ }
    finally { prepRef.current = false; setPreparing(null); }
  };
  const running = useRef(false);

  const setBusyFor = (id: string, msg: string) => setBusy((m) => { const n = new Map(m); if (msg) n.set(id, msg); else n.delete(id); return n; });
  const putSim = (s: Simulation) => setSims((xs) => (xs ?? []).map((x) => (x.id === s.id ? s : x)));
  // What the map last showed per simulation (to see what came and went).
  const liveRef = useRef<Map<string, SimGig[]>>(new Map());
  const loadGigs = async (id: string) => {
    const g = await simApi.gigs(id);
    const before = liveRef.current.get(id);
    liveRef.current = new Map(liveRef.current).set(id, g);
    setLive(liveRef.current);
    // New gigs glow, gone ones glow red and fade (not on the first load).
    if (before) {
      const was = new Map(before.filter(isLive).map((x) => [x.id, x]));
      const now = new Set(g.filter(isLive).map((x) => x.id));
      const changes = new Map<string, { kind: "new" | "gone"; gig: SimGig }>();
      for (const x of g) if (isLive(x) && !was.has(x.id)) changes.set(x.id, { kind: "new", gig: x });
      for (const x of was.values()) if (!now.has(x.id)) changes.set(x.id, { kind: "gone", gig: x });
      if (changes.size) {
        setFlash((f) => new Map([...f, ...changes]));
        setTimeout(() => setFlash((f) => { const n = new Map(f); for (const k of changes.keys()) n.delete(k); return n; }), FLASH_MS);
      }
    }
    return g;
  };
  const reload = async () => {
    try {
      const list = await simApi.list();
      setSims(list);
      for (const s of list) loadGigs(s.id).catch(() => {});
    } catch (e: any) { toast.error("Couldn't load the simulations", e.message); setSims([]); }
  };
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Posted gigs: into the open simulation, or a new one for the drawn area.
  useEffect(() => {
    ctx?.posted$.on(async (ids, places) => {
      try {
        // Into the open simulation only if it's still its own area; a new area
        // (a new circle / drawing) always makes a separate simulation.
        const openSim = sims?.find((x) => x.id === ctx.activeSimId);
        const openId = openSim && ctx.area && JSON.stringify(ctx.area) === JSON.stringify(openSim.area) ? openSim.id : null;
        if (openId) {
          const s = await simApi.addGigs(openId, ids);
          putSim(s); await loadGigs(s.id);
          toast.success(`${ids.length} gigs added to "${s.name}"`);
          return;
        }
        if (!ctx.area) return;
        const tally = new Map<string, number>();
        for (const p of places) { const k = [p.city, p.province ?? p.region].filter(Boolean).join(", "); if (k) tally.set(k, (tally.get(k) ?? 0) + 1); }
        const name = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] || `Simulation ${new Date().toLocaleDateString()}`;
        const s = await simApi.create({ name, country: ctx.country, area: ctx.area, hostIds: ctx.chosenHosts, gigIds: ids, settings: { target: ids.length, everyMin: 10, changeMin: 1, changeMax: Math.max(2, Math.round(ids.length / 6)) } });
        setSims((xs) => [s, ...(xs ?? [])]);
        await loadGigs(s.id);
        ctx.setActiveSimId(null);
        toast.success("Gig simulation saved", `"${s.name}" · ${ids.length} gigs. Run it from its card.`);
      } catch (e: any) { toast.error("Couldn't save the simulation", e.message); }
    });
  });

  // Every simulation's area outlined on the map.
  useEffect(() => {
    ctx?.setSimAreas((sims ?? []).filter((s) => s.area?.length >= 3).map((s) => ({ id: s.id, name: s.name, area: s.area })));
  }, [sims]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every simulation's live gigs on the map (straight from the database), plus
  // the ones that just went, briefly, so each change shows on the map.
  useEffect(() => {
    if (!ctx) return;
    const pin = (g: SimGig, f?: "new" | "gone") => ({
      id: `sim:${g.id}`, lat: g.lat!, lng: g.lng!, title: g.title, host: g.hostId, address: g.address,
      state: "posted" as const, gigId: g.id, flash: f,
      note: f === "gone" ? "Gone (taken)" : g.applicants ? `${g.applicants} applicant${g.applicants === 1 ? "" : "s"}` : undefined,
    });
    const out = [...live.values()].flat().filter((g) => isLive(g) && g.lat != null && g.lng != null).map((g) => pin(g, flash.get(g.id)?.kind));
    for (const [, f] of flash) if (f.kind === "gone" && f.gig.lat != null && f.gig.lng != null) out.push(pin(f.gig, "gone"));
    ctx.setSimPins(out);
  }, [live, flash]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Running: each due simulation makes one change, one at a time ──────────
  const step = async (s: Simulation) => {
    setBusyFor(s.id, "Changing…");
    try {
      const change = await tick(s);
      const fresh = await simApi.list();
      setSims(fresh);
      await loadGigs(s.id);
      return change;
    } finally { setBusyFor(s.id, ""); }
  };
  useEffect(() => {
    const t = setInterval(async () => {
      setNow(Date.now());
      if (running.current || !sims) return;
      const due = sims.find((s) => s.running && !busy.has(s.id) && (!s.lastTickAt || Date.now() - s.lastTickAt >= s.settings.everyMin * 60_000));
      if (!due) {
        // Meanwhile, get the next change of a running simulation ready.
        const todo = sims.find((s) => s.running && !busy.has(s.id) && readyCount(s) < s.settings.changeMax * 2);
        if (todo && !prepRef.current) prepNext(todo);
        return;
      }
      running.current = true;
      try { await step(due); } catch (e: any) { toast.error(`Simulation "${due.name}" couldn't change`, e.message); }
      finally { running.current = false; }
    }, CHECK_MS);
    return () => clearInterval(t);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ctx) return null;

  const open = (s: Simulation) => {
    if (ctx.activeSimId === s.id) { ctx.setActiveSimId(null); ctx.setArea(null); return; }
    ctx.setActiveSimId(s.id);
    ctx.setCountry(s.country);
    ctx.setArea(s.area);
    if (s.hostIds.length) ctx.hostApi.use(s.hostIds);
    loadGigs(s.id).catch(() => {});
  };
  const setRunning = async (s: Simulation, on: boolean) => {
    try { putSim(await simApi.update(s.id, { running: on })); } catch (e: any) { toast.error("Couldn't change the simulation", e.message); }
  };
  const saveSettings = async (s: Simulation, patch: Partial<Simulation["settings"]>) => {
    try { putSim(await simApi.update(s.id, { settings: { ...s.settings, ...patch } })); } catch (e: any) { toast.error("Couldn't save", e.message); }
  };
  const more = async (s: Simulation, n: number) => {
    setBusyFor(s.id, `Adding ${n}…`);
    try { const made = await addGigs(s, live.get(s.id) ?? (await loadGigs(s.id)), n); toast.success(`${made.length} gigs added`); putSim(await simApi.list().then((l) => l.find((x) => x.id === s.id)!)); await loadGigs(s.id); }
    catch (e: any) { toast.error("Couldn't add gigs", e.message); } finally { setBusyFor(s.id, ""); }
  };
  const fewer = async (s: Simulation, n: number) => {
    setBusyFor(s.id, `Removing ${n}…`);
    try { const k = await removeGigs(s, live.get(s.id) ?? (await loadGigs(s.id)), n); toast.success(`${k} gigs removed`, k < n ? "Gigs with applicants or workers stay." : undefined); await loadGigs(s.id); }
    catch (e: any) { toast.error("Couldn't remove gigs", e.message); } finally { setBusyFor(s.id, ""); }
  };
  /** A new area for the open simulation: save it, and move the gigs now outside it inside. */
  const takeArea = async (s: Simulation) => {
    if (!ctx.area) return;
    if (ctx.country !== s.country) { toast.error("Same country only", `This simulation stays in ${GEN_COUNTRIES[s.country]}.`); return; }
    setBusyFor(s.id, "Moving gigs into the new area…");
    try {
      const updated = await simApi.update(s.id, { area: ctx.area });
      putSim(updated);
      const gigs = await loadGigs(s.id);
      const outside = gigs.filter((g) => isLive(g) && g.lat != null && g.lng != null && !inPolygon({ lat: g.lat, lng: g.lng }, updated.area));
      let moved = 0;
      if (outside.length) {
        const gone = await removeGigs(updated, outside, outside.length);
        moved = gone ? (await addGigs(updated, await loadGigs(s.id), gone)).length : 0;
      }
      await loadGigs(s.id);
      toast.success("Area saved", outside.length ? `${moved} of ${outside.length} gigs outside it were moved inside (gigs with applicants stay where they are).` : "All its gigs are inside it.");
    } catch (e: any) { toast.error("Couldn't change the area", e.message); } finally { setBusyFor(s.id, ""); }
  };
  const del = async (s: Simulation) => {
    setConfirmDel(null);
    setBusyFor(s.id, "Deleting…");
    try {
      const gigs = await loadGigs(s.id);
      const left = gigs.filter(isLive);
      const removed = left.length ? await removeGigs(s, gigs, left.length) : 0;
      await simApi.remove(s.id);
      setSims((xs) => (xs ?? []).filter((x) => x.id !== s.id));
      if (ctx.activeSimId === s.id) { ctx.setActiveSimId(null); ctx.setArea(null); }
      toast.success("Simulation deleted", `${removed} gigs deleted${left.length > removed ? `; ${left.length - removed} with applicants or workers stay` : ""}.`);
    } catch (e: any) { toast.error("Couldn't delete", e.message); } finally { setBusyFor(s.id, ""); }
  };
  const areaChanged = (s: Simulation) => !!ctx.area && JSON.stringify(ctx.area) !== JSON.stringify(s.area);

  return (
    <div className="sc-wrap">
      <style>{`
        .sc-wrap { position: absolute; left: 14px; bottom: 14px; z-index: 5; max-width: min(760px, calc(100% - 28px)); }
        .sc-head { display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: 12.5px; font-weight: 600; padding: 7px 11px; border-radius: 10px 10px 0 0; border: 1px solid var(--border); border-bottom: 0; background: var(--bg-surface); color: var(--text-primary); cursor: pointer; }
        .sc-list { display: flex; gap: 10px; overflow-x: auto; padding: 10px; background: var(--bg-surface); border: 1px solid var(--border); border-radius: 0 12px 12px 12px; box-shadow: 0 6px 24px rgba(0,0,0,.16); }
        .sc-card { flex: 0 0 250px; border: 1px solid var(--border); border-radius: 10px; padding: 10px; background: var(--bg-elevated); display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--text-secondary); }
        .sc-card.on { border-color: var(--blue); box-shadow: 0 0 0 1px var(--blue); }
        .sc-card h4 { margin: 0; font-size: 13px; color: var(--text-primary); display: flex; align-items: center; gap: 6px; }
        .sc-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
        .sc-row { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; }
        .sc-btn { display: inline-flex; align-items: center; gap: 4px; font: inherit; font-size: 11.5px; padding: 4px 8px; border-radius: 7px; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-primary); cursor: pointer; }
        .sc-btn:disabled { opacity: .5; cursor: default; }
        .sc-btn.go { background: var(--green, #16a34a); border-color: var(--green, #16a34a); color: #fff; }
        .sc-btn.blue { background: var(--blue); border-color: var(--blue); color: #fff; }
        .sc-num { width: 52px; font: inherit; font-size: 11.5px; padding: 3px 5px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-primary); }
        .sc-empty { font-size: 12px; color: var(--text-secondary); padding: 4px 2px; max-width: 320px; }
      `}</style>
      <button type="button" className="sc-head" onClick={() => setCollapsed((c) => !c)}>
        {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Gig simulations {sims ? `(${sims.length})` : ""}
      </button>
      {!collapsed && (
        <div className="sc-list">
          {!sims ? <span className="sc-empty"><Loader2 size={12} className="wb-spin" /> Loading…</span>
            : !sims.length ? <span className="sc-empty">None yet. Draw an area, click <b>Create gig simulation</b>, generate and post: the posted gigs become a simulation card here.</span>
            : sims.map((s) => {
              const gigs = live.get(s.id);
              const count = gigs?.filter(isLive).length;
              const taken = gigs?.filter((g) => isLive(g) && (g.applicants || g.filled)).length ?? 0;
              const b = busy.get(s.id);
              const isOpen = ctx.activeSimId === s.id;
              const next = s.running && s.lastTickAt ? Math.max(0, Math.round((s.lastTickAt + s.settings.everyMin * 60_000 - Date.now()) / 1000)) : null;
              return (
                <div key={s.id} className={`sc-card${isOpen ? " on" : ""}`}>
                  <h4><span className="sc-dot" style={{ background: s.running ? "#16a34a" : "#94a3b8" }} />
                    {editing.has(s.id)
                      ? <input className="sc-num" style={{ width: "100%", fontWeight: 600 }} defaultValue={s.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== s.name) simApi.update(s.id, { name: v }).then(putSim).catch((er) => toast.error("Couldn't rename", er.message)); }} />
                      : s.name}</h4>
                  <span>{GEN_COUNTRIES[s.country]} · <b style={{ color: "var(--text-primary)" }}>{count ?? "…"}</b> / {s.settings.target} gigs{taken ? ` · ${taken} with applicants` : ""}</span>
                  <span>{s.running ? <>Running · next change {next == null ? "soon" : next > 60 ? `in ${Math.round(next / 60)} min` : `in ${next}s`}</> : "Paused"} · last {s.lastChange ?? "—"} {ago(s.lastTickAt)}</span>
                  {b && <span style={{ color: "var(--blue)" }}><Loader2 size={11} className="wb-spin" /> {b}</span>}
                  {s.running && !b && (preparing === s.id
                    ? <span><Loader2 size={11} className="wb-spin" /> Getting the next change ready…</span>
                    : readyCount(s) > 0 && <span style={{ color: "var(--green, #16a34a)" }}>Next change ready ({readyCount(s)} spots)</span>)}
                  <div className="sc-row">
                    {s.running
                      ? <button type="button" className="sc-btn" disabled={!!b} onClick={() => setRunning(s, false)}><Pause size={12} /> Pause</button>
                      : <button type="button" className="sc-btn go" disabled={!!b} onClick={() => setRunning(s, true)}><Play size={12} /> Run</button>}
                    <button type="button" className="sc-btn" disabled={!!b} title="Make one change now" onClick={() => step(s).then((c) => toast.info(`"${s.name}": ${c}`)).catch((e) => toast.error("Couldn't change", e.message))}><FastForward size={12} /> Step</button>
                    <button type="button" className={`sc-btn${isOpen ? " blue" : ""}`} onClick={() => open(s)}>{isOpen ? <><X size={12} /> Close</> : <><MapPinned size={12} /> Open</>}</button>
                    <button type="button" className={`sc-btn${editing.has(s.id) ? " blue" : ""}`} title="This simulation's settings" onClick={() => toggleEdit(s.id)}><Settings2 size={12} /></button>
                    <button type="button" className="sc-btn" disabled={!!b} title="Delete the simulation and its gigs" onClick={() => setConfirmDel(s)}><Trash2 size={12} /></button>
                  </div>
                  {editing.has(s.id) && (
                    <>
                      <div className="sc-row">
                        Target <input className="sc-num" type="number" min={1} defaultValue={s.settings.target} onBlur={(e) => saveSettings(s, { target: Number(e.target.value) })} />
                        every <input className="sc-num" type="number" min={1} defaultValue={s.settings.everyMin} onBlur={(e) => saveSettings(s, { everyMin: Number(e.target.value) })} /> min
                      </div>
                      <div className="sc-row">
                        Change by <input className="sc-num" type="number" min={1} defaultValue={s.settings.changeMin} onBlur={(e) => saveSettings(s, { changeMin: Number(e.target.value) })} />
                        to <input className="sc-num" type="number" min={1} defaultValue={s.settings.changeMax} onBlur={(e) => saveSettings(s, { changeMax: Number(e.target.value) })} /> gigs
                      </div>
                      <div className="sc-row">
                        <button type="button" className="sc-btn" disabled={!!b} onClick={() => more(s, 5)}><Plus size={12} /> 5 gigs</button>
                        <button type="button" className="sc-btn" disabled={!!b} onClick={() => fewer(s, 5)}><Minus size={12} /> 5 gigs</button>
                        {isOpen && areaChanged(s) && <button type="button" className="sc-btn blue" disabled={!!b} onClick={() => takeArea(s)}>Use the new area</button>}
                      </div>
                      <span style={{ fontSize: 11 }}>Saved for this simulation only. To change its area: <b>Open</b> it, draw the new area (same country), then <b>Use the new area</b>.</span>
                    </>
                  )}
                </div>
              );
            })}
        </div>
      )}
      <ConfirmDialog
        open={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        onConfirm={() => confirmDel && del(confirmDel)}
        title={`Delete "${confirmDel?.name}"?`}
        confirmLabel="Delete"
        message="Its gigs nobody has applied to are deleted too. Gigs with applicants or workers stay in the app."
      />
    </div>
  );
}
