"use client";

// Gig simulations in a sidebar on the left of the Bulk Open Gigs map (one
// short row per simulation; the selected one shows its details and tools).
// Opening it collapses the admin's main sidebar to icons. Posting from Generate
// gigs makes a new simulation (or adds to the open one). Each card can be
// opened (its area, hosts and gigs on the map), run / paused, stepped once,
// tuned (target, how often, how many), have gigs added or removed, take a
// new area (gigs outside it are moved in), or be deleted.
// While a simulation runs, this page makes its changes on schedule (simEngine).

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, Copy, FastForward, KeyRound, Layers, Search, Settings2, Loader2, MapPinned, Minus, Pause, Play, Plus, Trash2, X } from "lucide-react";
import { toast } from "@/components/ui/Toaster";
import { ConfirmDialog } from "@/components/ui/Modal";
import { GEN_COUNTRIES } from "@/lib/genAreas";
import { addGigs, isLive, prepare, readyCount, removeGigs, simApi, simWeather, simZone, tick, type RunnerInfo, type SimGig, type Simulation } from "./simEngine";
import { hourLabel, isDue, isNight, nextStepAt, nightOf, NIGHT_END_H, NIGHT_START_H, zoneLabel } from "./simTiming";
import { inPolygon, payText, useMapArea, whenText } from "./mapArea";
import { Flag } from "./flags";
import HireCards from "./HireCards";

/** How often the page checks whether a running simulation is due (and redraws the countdown). */
const CHECK_MS = 1000;

/** A new simulation's settings: every 24 h, 5–25 % of the gigs go and come, 2 at a time every 2 minutes. */
const newSettings = (n: number) => {
  const lo = Math.max(1, Math.round(n * 0.05)), hi = Math.max(2, Math.round(n * 0.25));
  return { target: n, everyMin: 24 * 60, everyUnit: "hr" as const, goMin: lo, goMax: hi, comeMin: lo, comeMax: hi, stepMin: 2, stepGo: 2, stepCome: 2 };
};
/** "21 h", "35 min". */
const dur = (ms: number) => (ms >= 2 * 3_600_000 ? `${Math.round(ms / 3_600_000)} h` : ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : "under a minute");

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
  /** The simulations sidebar. */
  const [sideOpen, setSideOpen] = useState(false);
  const [find, setFind] = useState("");
  // Opening it collapses the admin's main sidebar to its icons (with the
  // sidebar's own button, so AdminLayout isn't changed); closing it expands
  // the main sidebar again only if this page collapsed it.
  const weCollapsed = useRef(false);
  useEffect(() => {
    const btn = document.querySelector<HTMLButtonElement>("aside.sidebar .sb-toggle");
    const isCollapsed = !!document.querySelector("aside.sidebar.sidebar--collapsed");
    if (sideOpen && !isCollapsed) { btn?.click(); weCollapsed.current = !!btn; }
    if (!sideOpen && weCollapsed.current) { if (isCollapsed) btn?.click(); weCollapsed.current = false; }
  }, [sideOpen]);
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
  /** Today's weather in each opened simulation's area. */
  const [weather, setWeather] = useState<Map<string, string>>(new Map());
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
        const s = await simApi.create({ name, country: ctx.country, area: ctx.area, hostIds: ctx.chosenHosts, gigIds: ids, settings: newSettings(ids.length) });
        setSims((xs) => [s, ...(xs ?? [])]);
        await loadGigs(s.id);
        ctx.setActiveSimId(null);
        setSideOpen(true);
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
    const zoneOf = new Map((sims ?? []).flatMap((s) => s.gigIds.map((id) => [id, simZone(s.country)] as const)));
    const pin = (g: SimGig, f?: "new" | "gone") => ({
      id: `sim:${g.id}`, lat: g.lat!, lng: g.lng!, title: g.title, host: g.hostName || g.hostId, address: g.address,
      pay: payText(g.amount, g.currencyCode, g.payType), when: whenText(g.scheduledAt, zoneOf.get(g.id)),
      state: "posted" as const, gigId: g.id, flash: f,
      note: f === "gone" ? "Gone (taken)" : g.applicants ? `${g.applicants} applicant${g.applicants === 1 ? "" : "s"}` : undefined,
    });
    const out = [...live.values()].flat().filter((g) => isLive(g) && g.lat != null && g.lng != null).map((g) => pin(g, flash.get(g.id)?.kind));
    for (const [, f] of flash) if (f.kind === "gone" && f.gig.lat != null && f.gig.lng != null) out.push(pin(f.gig, "gone"));
    ctx.setSimPins(out);
  }, [live, flash]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Running: each due simulation makes one change, one at a time ──────────
  /** One change: when due (taken from the server runner if it got there first), or now with Step. */
  const step = async (s: Simulation, force = false) => {
    setBusyFor(s.id, "Changing…");
    try {
      const change = await tick(s, { force });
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
      const due = sims.find((s) => !busy.has(s.id) && isDue(s));
      if (!due) {
        // Meanwhile, get the next change of a running simulation ready.
        const todo = sims.find((s) => s.running && !busy.has(s.id) && readyCount(s) < s.settings.stepCome * 2);
        if (todo && !prepRef.current) prepNext(todo);
        return;
      }
      running.current = true;
      try { await step(due); } catch (e: any) { toast.error(`Simulation "${due.name}" couldn't change`, e.message); }
      finally { running.current = false; }
    }, CHECK_MS);
    return () => clearInterval(t);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 24/7 runner (simulations/tick, called by GitHub Actions) ──────────────
  const [runner, setRunner] = useState<RunnerInfo | null>(null);
  const [runnerKey, setRunnerKey] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState(false);
  const loadRunner = () => simApi.runnerInfo().then(setRunner).catch(() => {});
  useEffect(() => {
    if (!sideOpen) return;
    loadRunner();
    const t = setInterval(loadRunner, 60_000);
    return () => clearInterval(t);
  }, [sideOpen]);
  const makeKey = async () => {
    setConfirmKey(false);
    try { setRunnerKey(await simApi.runnerKey()); loadRunner(); }
    catch (e: any) { toast.error("Couldn't make the key", e.message); }
  };
  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => toast.success("Copied")).catch(() => toast.error("Couldn't copy", "Select it and copy by hand."));

  const openRef = useRef<((s: Simulation) => void) | null>(null);
  // A simulation's area clicked on the map: open the sidebar, select it, and highlight its row.
  const [lit, setLit] = useState<string | null>(null);
  useEffect(() => {
    const id = ctx?.pickedSim?.id;
    const s = id ? sims?.find((x) => x.id === id) : null;
    if (!s) return;
    setSideOpen(true);
    setFind("");
    if (ctx?.activeSimId !== s.id) openRef.current?.(s);
    setLit(s.id);
    const t1 = setTimeout(() => document.getElementById(`sc-${s.id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 300);
    const t2 = setTimeout(() => setLit((l) => (l === s.id ? null : l)), 1800);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [ctx?.pickedSim?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // A Post to Hire area clicked on the map: the sidebar opens (HireCards opens the card).
  useEffect(() => { if (ctx?.pickedHire) setSideOpen(true); }, [ctx?.pickedHire?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // A gig edited in the gig panel: its simulation's pins get the new text.
  useEffect(() => {
    const e = ctx?.editedGig;
    if (!e) return;
    for (const s of sims ?? []) if (s.gigIds.includes(e.id)) loadGigs(s.id).catch(() => {});
  }, [ctx?.editedGig?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ctx) return null;

  const open = (s: Simulation) => {
    if (ctx.activeSimId === s.id) { ctx.setActiveSimId(null); ctx.setArea(null); return; }
    ctx.setActiveSimId(s.id);
    ctx.setCountry(s.country);
    ctx.setArea(s.area);
    if (s.hostIds.length) ctx.hostApi.use(s.hostIds);
    loadGigs(s.id).catch(() => {});
    if (!weather.has(s.id)) simWeather(s).then((w) => w && setWeather((m) => new Map(m).set(s.id, w))).catch(() => {});
  };
  openRef.current = open;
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

  const shown = (sims ?? []).filter((s) => !find.trim() || `#${s.number ?? ""} ${s.name}`.toLowerCase().includes(find.trim().toLowerCase().replace(/^(\d)/, "#$1")));
  const runningN = (sims ?? []).filter((s) => s.running).length;

  return (
    <>
      <style>{`
        .sc-open { position: absolute; left: 14px; top: 14px; z-index: 5; display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: 13px; font-weight: 600; padding: 8px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-primary); cursor: pointer; box-shadow: 0 6px 24px rgba(0,0,0,.16); }
        .sc-open:hover { border-color: var(--blue); color: var(--blue); }
        .sc-open small { font-weight: 500; color: var(--green, #16a34a); }
        .sc-side { position: absolute; left: 0; top: 0; bottom: 0; z-index: 6; width: 320px; max-width: 100%; display: flex; flex-direction: column; background: var(--bg-surface); border-right: 1px solid var(--border); box-shadow: 6px 0 24px rgba(0,0,0,.12); transition: transform .25s ease; }
        .sc-side.closed { transform: translateX(-105%); pointer-events: none; }
        .sc-side-head { display: flex; align-items: center; gap: 8px; padding: 12px 12px 8px; }
        .sc-side-head b { flex: 1; font-size: 14px; color: var(--text-primary); }
        .sc-find { display: flex; align-items: center; gap: 6px; margin: 0 12px 8px; padding: 5px 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-elevated); color: var(--text-secondary); }
        .sc-find input { flex: 1; min-width: 0; font: inherit; font-size: 12.5px; border: 0; outline: 0; background: transparent; color: var(--text-primary); }
        .sc-list { flex: 1; overflow-y: auto; padding: 0 8px 12px; display: flex; flex-direction: column; gap: 4px; }
        .sc-item { border: 1px solid transparent; border-radius: 10px; font-size: 12px; color: var(--text-secondary); }
        .sc-item.lit { animation: sc-lit 1.8s ease-out; }
        @keyframes sc-lit { 0%, 40% { box-shadow: 0 0 0 3px rgba(37,99,235,.45); } 100% { box-shadow: 0 0 0 0 rgba(37,99,235,0); } }
        .sc-item.on { border-color: var(--blue); background: var(--bg-elevated); }
        .sc-line { display: flex; align-items: center; gap: 8px; padding: 8px; cursor: pointer; border-radius: 10px; }
        .sc-item:not(.on) .sc-line:hover { background: var(--bg-elevated); }
        .sc-line .nm { flex: 1; min-width: 0; font-size: 13px; font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sc-line .no { font-weight: 500; color: var(--text-secondary); margin-right: 5px; font-variant-numeric: tabular-nums; }
        .sc-line .ct { font-variant-numeric: tabular-nums; }
        .sc-body { display: flex; flex-direction: column; gap: 6px; padding: 0 10px 10px; }
        .sc-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
        .sc-row { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; }
        .sc-btn { display: inline-flex; align-items: center; gap: 4px; font: inherit; font-size: 11.5px; padding: 4px 8px; border-radius: 7px; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-primary); cursor: pointer; }
        .sc-btn:disabled { opacity: .5; cursor: default; }
        .sc-btn.go { background: var(--green, #16a34a); border-color: var(--green, #16a34a); color: #fff; }
        .sc-btn.blue { background: var(--blue); border-color: var(--blue); color: #fff; }
        .sc-btn.icon { padding: 4px 6px; }
        .sc-num { width: 52px; font: inherit; font-size: 11.5px; padding: 3px 5px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-primary); }
        .sc-runner { border-top: 1px solid var(--border); padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; font-size: 11.5px; color: var(--text-secondary); }
        .sc-runner b { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; color: var(--text-primary); }
        .sc-key { display: flex; flex-direction: column; gap: 5px; }
        .sc-key code { font-size: 11px; padding: 1px 5px; border-radius: 4px; background: var(--bg-elevated); color: var(--text-primary); }
        .sc-empty { font-size: 12px; color: var(--text-secondary); padding: 8px 6px; line-height: 1.45; }
      `}</style>

      {!sideOpen && (
        <button type="button" className="sc-open" onClick={() => setSideOpen(true)}>
          <Layers size={15} /> Gig simulations {sims ? `(${sims.length})` : ""}{runningN > 0 && <small>· {runningN} running</small>}
        </button>
      )}

      <aside className={`sc-side${sideOpen ? "" : " closed"}`} aria-hidden={!sideOpen}>
        <div className="sc-side-head">
          <Layers size={16} /><b>Gig simulations {sims ? `(${sims.length})` : ""}</b>
          <button type="button" className="sc-btn icon" title="Close" onClick={() => setSideOpen(false)}><ChevronLeft size={14} /></button>
        </div>
        {(sims?.length ?? 0) > 5 && (
          <label className="sc-find"><Search size={13} /><input placeholder="Find a simulation" value={find} onChange={(e) => setFind(e.target.value)} /></label>
        )}
        <div className="sc-list">
          {!sims ? <span className="sc-empty"><Loader2 size={12} className="wb-spin" /> Loading…</span>
            : !sims.length ? <span className="sc-empty">None yet. Draw an area, click <b>Create gig simulation</b>, generate and post: the posted gigs become a simulation here.</span>
            : !shown.length ? <span className="sc-empty">No simulation named like that.</span>
            : shown.map((s) => {
              const gigs = live.get(s.id);
              const count = gigs?.filter(isLive).length;
              const taken = gigs?.filter((g) => isLive(g) && (g.applicants || g.filled)).length ?? 0;
              const b = busy.get(s.id);
              const isOpen = ctx.activeSimId === s.id;
              const next = s.running && s.lastTickAt ? Math.max(0, Math.round((nextStepAt(s) - Date.now()) / 1000)) : null;
              const cyc = s.cycle;
              const cycleLeft = cyc ? cyc.startedAt + s.settings.everyMin * 60_000 - Date.now() : null;
              return (
                <div key={s.id} id={`sc-${s.id}`} className={`sc-item${isOpen ? " on" : ""}${lit === s.id ? " lit" : ""}`}>
                  <div className="sc-line" onClick={() => open(s)} title={isOpen ? "Close it" : "Show it on the map"}>
                    <span className="sc-dot" style={{ background: s.running ? "#16a34a" : "#94a3b8" }} title={s.running ? "Running" : "Paused"} />
                    <Flag country={s.country} />
                    <span className="nm">{s.number != null && <span className="no">#{s.number}</span>}{s.name}</span>
                    {b ? <Loader2 size={12} className="wb-spin" /> : <span className="ct"><b style={{ color: "var(--text-primary)" }}>{count ?? "…"}</b>/{s.settings.target}</span>}
                    {s.running
                      ? <button type="button" className="sc-btn" title="Pause" disabled={!!b} onClick={(e) => { e.stopPropagation(); setRunning(s, false); }}><Pause size={12} /> Pause</button>
                      : <button type="button" className="sc-btn go" title="Run" disabled={!!b} onClick={(e) => { e.stopPropagation(); setRunning(s, true); }}><Play size={12} /> Run</button>}
                  </div>
                  {isOpen && (
                    <div className="sc-body">
                      {editing.has(s.id) && <input className="sc-num" style={{ width: "100%", fontWeight: 600 }} defaultValue={s.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== s.name) simApi.update(s.id, { name: v }).then(putSim).catch((er) => toast.error("Couldn't rename", er.message)); }} />}
                      <span>{GEN_COUNTRIES[s.country]} · <b style={{ color: "var(--text-primary)" }}>{count ?? "…"}</b> / {s.settings.target} gigs{taken ? ` · ${taken} with applicants` : ""}</span>
                      <span>{s.running && isNight(s) ? <>Night pause · resumes {hourLabel(nightOf(s)!.end)} {zoneLabel(s.area)}</> : s.running ? <>Running · next step {next == null ? "soon" : next > 60 ? `in ${Math.round(next / 60)} min` : `in ${next}s`}</> : "Paused"} · last {s.lastChange ?? "—"} {ago(s.lastTickAt)}</span>
                      {cyc && cycleLeft != null && cycleLeft > 0 && (
                        <span title="This interval's numbers, done a few gigs per step">This interval: <b style={{ color: "var(--text-primary)" }}>−{cyc.gone}</b> of {cyc.go} · <b style={{ color: "var(--text-primary)" }}>+{cyc.came}</b> of {cyc.come} · new numbers in {dur(cycleLeft)}</span>
                      )}
                      {weather.get(s.id) && <span title="Today's weather there (Open-Meteo); gigs are made to fit each day's weather">Weather: {weather.get(s.id)}</span>}
                      {b && <span style={{ color: "var(--blue)" }}><Loader2 size={11} className="wb-spin" /> {b}</span>}
                      {s.running && !b && (preparing === s.id
                        ? <span><Loader2 size={11} className="wb-spin" /> Getting the next change ready…</span>
                        : readyCount(s) > 0 && <span style={{ color: "var(--green, #16a34a)" }}>Next change ready ({readyCount(s)} spots)</span>)}
                      <div className="sc-row">
                        <button type="button" className="sc-btn" disabled={!!b || isNight(s)} title={isNight(s) ? `Night pause: no changes until ${hourLabel(nightOf(s)!.end)} ${zoneLabel(s.area)} (local time there)` : "Make one change now"} onClick={() => step(s, true).then((c) => toast.info(`"${s.name}": ${c}`)).catch((e) => toast.error("Couldn't change", e.message))}><FastForward size={12} /> Step</button>
                        <button type="button" className={`sc-btn${editing.has(s.id) ? " blue" : ""}`} title="This simulation's settings" onClick={() => toggleEdit(s.id)}><Settings2 size={12} /> Settings</button>
                        <button type="button" className="sc-btn" disabled={!!b} title="Delete the simulation and its gigs" onClick={() => setConfirmDel(s)}><Trash2 size={12} /></button>
                        <button type="button" className="sc-btn" title="Close it" onClick={() => open(s)}><X size={12} /></button>
                      </div>
                      {editing.has(s.id) && (
                        <>
                          <div className="sc-row">
                            Target <input className="sc-num" type="number" min={1} defaultValue={s.settings.target} onBlur={(e) => saveSettings(s, { target: Number(e.target.value) })} /> gigs
                          </div>
                          <div className="sc-row" title="Each interval draws new numbers of gigs that go and come">
                            Interval <input key={`ev-${s.settings.everyUnit}`} className="sc-num" type="number" min={1} defaultValue={s.settings.everyUnit === "hr" ? +(s.settings.everyMin / 60).toFixed(2) : s.settings.everyMin}
                              onBlur={(e) => saveSettings(s, { everyMin: Math.round(Number(e.target.value) * (s.settings.everyUnit === "hr" ? 60 : 1)) })} />
                            <select className="sc-num" style={{ width: 58 }} value={s.settings.everyUnit} onChange={(e) => saveSettings(s, { everyUnit: e.target.value as "min" | "hr" })}>
                              <option value="min">min</option><option value="hr">hr</option>
                            </select>
                          </div>
                          <div className="sc-row">
                            Go <input className="sc-num" type="number" min={0} defaultValue={s.settings.goMin} onBlur={(e) => saveSettings(s, { goMin: Number(e.target.value) })} />
                            to <input className="sc-num" type="number" min={0} defaultValue={s.settings.goMax} onBlur={(e) => saveSettings(s, { goMax: Number(e.target.value) })} /> per interval
                          </div>
                          <div className="sc-row">
                            Come <input className="sc-num" type="number" min={0} defaultValue={s.settings.comeMin} onBlur={(e) => saveSettings(s, { comeMin: Number(e.target.value) })} />
                            to <input className="sc-num" type="number" min={0} defaultValue={s.settings.comeMax} onBlur={(e) => saveSettings(s, { comeMax: Number(e.target.value) })} /> per interval
                          </div>
                          <div className="sc-row" title="Gigs go and come a little at a time: this many every few minutes">
                            Every <input className="sc-num" type="number" min={1} max={60} defaultValue={s.settings.stepMin} onBlur={(e) => saveSettings(s, { stepMin: Number(e.target.value) })} /> min:
                            −<input className="sc-num" type="number" min={0} defaultValue={s.settings.stepGo} onBlur={(e) => saveSettings(s, { stepGo: Number(e.target.value) })} />
                            +<input className="sc-num" type="number" min={0} defaultValue={s.settings.stepCome} onBlur={(e) => saveSettings(s, { stepCome: Number(e.target.value) })} />
                          </div>
                          {s.country === "US" && (
                            <div className="sc-row" title="Every night, no gigs go, come or expire between these hours, in the area's own local time. Resumes by itself.">
                              <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                                <input type="checkbox" checked={s.settings.nightPause !== false} onChange={(e) => saveSettings(s, { nightPause: e.target.checked })} /> Night pause
                              </label>
                              {s.settings.nightPause !== false && <>
                                <select className="sc-num" style={{ width: 68 }} value={s.settings.nightStart ?? NIGHT_START_H} onChange={(e) => saveSettings(s, { nightStart: Number(e.target.value) })}>
                                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                                </select>
                                to
                                <select className="sc-num" style={{ width: 68 }} value={s.settings.nightEnd ?? NIGHT_END_H} onChange={(e) => saveSettings(s, { nightEnd: Number(e.target.value) })}>
                                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                                </select>
                                {zoneLabel(s.area)} (local)
                              </>}
                            </div>
                          )}
                          <div className="sc-row">
                            <button type="button" className="sc-btn" disabled={!!b} onClick={() => more(s, 5)}><Plus size={12} /> 5 gigs</button>
                            <button type="button" className="sc-btn" disabled={!!b} onClick={() => fewer(s, 5)}><Minus size={12} /> 5 gigs</button>
                            {areaChanged(s) && <button type="button" className="sc-btn blue" disabled={!!b} onClick={() => takeArea(s)}>Use the new area</button>}
                          </div>
                          <span style={{ fontSize: 11 }}>Saved for this simulation only. To change its area, draw the new area (same country), then <b>Use the new area</b>.</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          <HireCards />
        </div>
        <div className="sc-runner">
          <b><KeyRound size={13} /> 24/7 runner</b>
          {!runner ? <span>…</span>
            : !runner.set ? <span>Off: simulations run only while this page is open.</span>
            : runner.lastUsedAt && Date.now() - runner.lastUsedAt < 15 * 60_000
              ? <span style={{ color: "var(--green, #16a34a)" }}>On · last ran {ago(runner.lastUsedAt)}{runner.lastRan ? ` (${runner.lastRan} changed)` : ""}</span>
              : <span style={{ color: "var(--amber, #d97706)" }}>Key made{runner.createdBy ? ` by ${runner.createdBy}` : ""}; the scheduler hasn't called {runner.lastUsedAt ? `since ${ago(runner.lastUsedAt)}` : "yet"}.</span>}
          {runnerKey ? (
            <div className="sc-key">
              <span>Copy it now: it is shown only once. In GitHub (repo → Settings → Secrets and variables → Actions) add:</span>
              <span><code>SIM_TICK_SECRET</code></span>
              <div className="sc-row"><input className="sc-num" style={{ flex: 1, width: "auto" }} readOnly value={runnerKey} onFocus={(e) => e.target.select()} /><button type="button" className="sc-btn icon" title="Copy" onClick={() => copy(runnerKey)}><Copy size={12} /></button></div>
              <span><code>ADMIN_URL</code></span>
              <div className="sc-row"><input className="sc-num" style={{ flex: 1, width: "auto" }} readOnly value={typeof window !== "undefined" ? window.location.origin : ""} onFocus={(e) => e.target.select()} /><button type="button" className="sc-btn icon" title="Copy" onClick={() => copy(window.location.origin)}><Copy size={12} /></button></div>
              <button type="button" className="sc-btn" onClick={() => setRunnerKey(null)}>Done</button>
            </div>
          ) : (
            <button type="button" className="sc-btn" style={{ alignSelf: "flex-start" }} onClick={() => (runner?.set ? setConfirmKey(true) : makeKey())}>
              <KeyRound size={12} /> {runner?.set ? "Make a new key" : "Make the runner key"}
            </button>
          )}
        </div>
      </aside>
      <ConfirmDialog
        open={confirmKey}
        onClose={() => setConfirmKey(false)}
        onConfirm={makeKey}
        title="Make a new 24/7 runner key?"
        confirmLabel="Make a new key"
        message="The current key stops working right away: put the new one in GitHub (SIM_TICK_SECRET), or simulations run only while this page is open."
      />
      <ConfirmDialog
        open={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        onConfirm={() => confirmDel && del(confirmDel)}
        title={`Delete "${confirmDel?.name}"?`}
        confirmLabel="Delete"
        message="Its gigs nobody has applied to are deleted too. Gigs with applicants or workers stay in the app."
      />
    </>
  );
}
