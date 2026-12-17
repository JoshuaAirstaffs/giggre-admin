"use client";

// Create Post to Hire: gigworkers' "I'm available" posts (the app's Hire Me
// posts) in the area drawn on the map, for hosts to see under Workers for Hire.
// Each post gets a made-up name for the area's country (PH or US), a short
// message and up to 3 skills (genHirePosts.ts); the account behind it is one
// of the hosts chosen in step 1, which gets the hosts' offers and messages.
// Posts go where people are (crowd.ts), rounded to ~1 km like the app.
// Saved through api/admin/bulk-gigs/hire-posts, which keeps the app's rules.

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, Loader2, Megaphone, Shuffle, Trash2, X } from "lucide-react";
import Button from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toaster";
import { writeLog } from "@/lib/activitylog";
import { useAuth } from "@/context/AuthContext";
import { auth } from "@/lib/firebase";
import { readApiJson } from "@/lib/apiResponse";
import { GEN_COUNTRIES } from "@/lib/genAreas";
import { usableSkills } from "@/lib/genGigs";
import type { HostGigsResult } from "@/app/api/admin/bulk-gigs/host-gigs/route";
import type { HireInfo, HirePostIn } from "@/app/api/admin/bulk-gigs/hire-posts/route";
import { hostsFromFound } from "./genHosts";
import { areaCenter, inPolygon, polygonKm2, recommendedHirePosts, useMapArea, type HirePin } from "./mapArea";
import { crowdOf, crowdedPoints } from "./crowd";
import { approx, generateHirePosts, type GenHirePost } from "./genHirePosts";
import { HIRE, hireContactIn } from "./hireRules";
import { HAS_GOOGLE_KEY, osmAddressesAt } from "./osmFallback";
import type { GenPlace } from "@/app/api/admin/bulk-gigs/places/route";

const IS_PROD = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === "giggre-prod";
const MAX_POSTS = 300;
/** Posts saved at the same time (never two for one account at once). */
const PARALLEL = 4;

type St = { state: "ready" } | { state: "posting" } | { state: "posted"; postId: string } | { state: "failed"; error: string };

const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function hireApi<T>(body: object): Promise<T> {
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

/** A short name for the card: the town at the middle of the area (best effort). */
async function placeName(area: { lat: number; lng: number }[], spots: { lat: number; lng: number }[]): Promise<string | null> {
  // The middle of the area may be fields or water: the posts' own spots (where people are) are tried too.
  const points = [areaCenter(area), ...spots.slice(0, 3)];
  try {
    let places: (GenPlace | null)[] = [];
    if (!HAS_GOOGLE_KEY) places = await osmAddressesAt(points);
    else {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/admin/bulk-gigs/places", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ points }) });
      places = (await readApiJson<{ places?: (GenPlace | null)[] }>(res)).places ?? [];
    }
    for (const pl of places) {
      const p = pl?.place as { city?: string; province?: string; region?: string } | undefined;
      const name = p?.city || p?.province || p?.region;
      if (name) return name;
    }
    return null;
  } catch { return null; }
}

/** Why a post can't be saved as it is, or null (same checks as the route). */
function problemOf(p: GenHirePost): string | null {
  const m = p.message.trim();
  if (!p.name.trim()) return "Add a name.";
  if (m.length < HIRE.messageMin) return `At least ${HIRE.messageMin} characters.`;
  if (m.length > HIRE.messageMax) return `At most ${HIRE.messageMax} characters.`;
  if (hireContactIn(m)) return "No phone numbers, emails, links or social accounts.";
  return null;
}

export default function GenerateHirePosts({ found, skills }: { found: HostGigsResult | null; skills: string[] | null }) {
  const { user } = useAuth();
  const mapCtx = useMapArea();
  const country = mapCtx?.country ?? "PH";
  const drawn = mapCtx?.area ?? null;
  const [count, setCount] = useState<number | null>(null);
  const [tagalogPct, setTagalogPct] = useState(70);
  const [posts, setPosts] = useState<GenHirePost[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<Map<string, St>>(new Map());
  const [info, setInfo] = useState<HireInfo | null>(null);
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState<"post" | "delete" | null>(null);
  const stopRef = useRef(false);
  const boxRef = useRef<HTMLElement>(null);

  // A new area: the workers are picked again by hand (Use … recommended) before Generate.
  const picked = mapCtx?.hirePicked ?? true;
  const areaKey = drawn ? JSON.stringify(drawn) : "";
  useEffect(() => { mapCtx?.setHirePicked(false); }, [areaKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Create Post to Hire" on the map opens the panel here.
  useEffect(() => { if (mapCtx?.hireOpen) setTimeout(() => boxRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 250); }, [mapCtx?.hireOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // The accounts: step 1's hosts in the map's country.
  const accounts = useMemo(() => hostsFromFound(found).filter((h) => h.countryCode === country), [found, country]);
  const accountKey = accounts.map((a) => a.id).join(",");
  // Each account's posts (slots used, live) and the live posts in the app.
  useEffect(() => {
    setInfo(null);
    if (!accounts.length) return;
    let off = false;
    hireApi<HireInfo>({ action: "info", workerIds: accounts.map((a) => a.id) }).then((r) => { if (!off) setInfo(r); }).catch((e) => toast.error("Couldn't load the accounts' posts", e.message));
    return () => { off = true; };
  }, [accountKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const roomOf = (id: string) => {
    const w = info?.workers.find((x) => x.id === id);
    return w ? Math.max(0, Math.min(HIRE.maxLive - w.live, HIRE.slots - w.used)) : 0;
  };
  const capacity = info ? accounts.reduce((n, a) => n + roomOf(a.id), 0) : null;
  const appRoom = info ? Math.max(0, HIRE.appReads - info.activeInApp) : null;
  const recommended = drawn && capacity != null
    ? Math.max(0, Math.min(capacity, recommendedHirePosts(polygonKm2(drawn))))
    : null;
  useEffect(() => { if (recommended != null) setCount(recommended); }, [recommended]);
  const usable = useMemo(() => usableSkills(skills ?? []), [skills]);

  // ── Map pins ─────────────────────────────────────────────────────────────
  const pinOf = (p: GenHirePost, st?: St): HirePin => ({
    id: p.id, lat: p.lat, lng: p.lng, name: p.name, message: p.message, skills: p.skills, account: p.workerLabel,
    state: st?.state === "posted" ? "posted" : st?.state === "posting" ? "posting" : st?.state === "failed" ? "failed" : "ready",
    note: st?.state === "failed" ? st.error : undefined,
    postId: st?.state === "posted" ? st.postId : undefined,
    unchecked: !checked.has(p.id) && st?.state !== "posted",
  });
  // Drafts (dashed) until posted; posted ones turn solid (live).
  useEffect(() => { mapCtx?.setHirePins(posts.map((p) => pinOf(p, status.get(p.id)))); }, [posts, status, checked]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Generate ─────────────────────────────────────────────────────────────
  const generate = async () => {
    if (busy) return;
    stopRef.current = false;
    try {
      if (!drawn) throw new Error("Draw a circle or an area on the map first.");
      if (!count) throw new Error("Enter how many posts to make.");
      setBusy("Checking the accounts' posts…");
      const fresh = await hireApi<HireInfo>({ action: "info", workerIds: accounts.map((a) => a.id) });
      setInfo(fresh);
      const room = (id: string) => { const w = fresh.workers.find((x) => x.id === id); return w ? Math.max(0, Math.min(HIRE.maxLive - w.live, HIRE.slots - w.used)) : 0; };
      const accs = accounts.map((a) => ({ id: a.id, label: a.name || a.email, room: room(a.id) })).filter((a) => a.room > 0);
      if (!accs.length) throw new Error(`Every chosen account already has ${HIRE.maxLive} live posts (or ${HIRE.slots} saved). Use more accounts above.`);
      const n = Math.min(MAX_POSTS, count, accs.reduce((s, a) => s + a.room, 0));

      // Where people are in the area, rounded to ~1 km like the app.
      setBusy("Finding where people are in the drawn area (up to a minute)…");
      const crowd = await crowdOf(drawn).catch(() => null);
      // Rounding puts nearby spots on one ~1 km point, so the posts first spread
      // over as many different ~1 km parts of the area as have people, then repeat them.
      const byCell = new Map<string, { lat: number; lng: number }[]>();
      for (const pt of crowdedPoints(crowd, drawn, Math.max(n * 6, 80))) {
        const r = approx(pt);
        // Rounded spots outside a small area stay where they were found (still within ~1 km).
        const spot = inPolygon(r, drawn) ? r : pt;
        const key = `${r.lat},${r.lng}`;
        byCell.set(key, [...(byCell.get(key) ?? []), spot]);
      }
      const cells = [...byCell.values()].sort(() => Math.random() - 0.5);
      const spots: { lat: number; lng: number }[] = [];
      for (let round = 0; spots.length < n && cells.length; round++) {
        for (const c of cells) { if (spots.length >= n) break; spots.push(c[round % c.length]); }
      }
      if (!spots.length) throw new Error("No spots were found in the drawn area. Draw it again.");

      const list = generateHirePosts(n, accs, skills ?? [], spots, { country, tagalogPct: country === "PH" ? tagalogPct : 0, takenNames: fresh.names });
      setPosts(list);
      setChecked(new Set(list.map((p) => p.id)));
      setStatus(new Map(list.map((p) => [p.id, { state: "ready" }])));
      if (list.length < count) toast.warning(`Only ${plural(list.length, "post")} made`, `The chosen accounts have room for ${plural(list.length, "more live post")} (${HIRE.maxLive} live each). Use more accounts above for more.`);
    } catch (e: any) {
      toast.error("Couldn't make posts", e.message);
    } finally {
      setBusy("");
    }
  };

  const edit = (id: string, patch: Partial<GenHirePost>) => setPosts((xs) => xs.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const remove = (id: string) => { setPosts((xs) => xs.filter((p) => p.id !== id)); setChecked((s) => { const n = new Set(s); n.delete(id); return n; }); };
  const setSt = (id: string, st: St) => setStatus((m) => new Map(m).set(id, st));
  const toggle = (id: string) => setChecked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const toPost = posts.filter((p) => checked.has(p.id) && ["ready", "failed"].includes(status.get(p.id)?.state ?? "ready"));
  const bad = toPost.filter((p) => problemOf(p));
  const postedIds = posts.flatMap((p) => { const st = status.get(p.id); return st?.state === "posted" ? [st.postId] : []; });

  // ── Post ─────────────────────────────────────────────────────────────────
  const post = async () => {
    setConfirm(null);
    if (busy || !toPost.length || bad.length) return;
    stopRef.current = false;
    const queue = [...toPost];
    const total = queue.length;
    const accBusy = new Set<string>();
    let done = 0, ok = 0, failed = 0;
    const newIds: string[] = [];
    // Where each post was put in the area (the post itself keeps only ~1 km).
    const spots: Record<string, { lat: number; lng: number }> = {};
    setBusy(`Posting 0/${total}…`);
    try {
      await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
        while (queue.length && !stopRef.current) {
          const i = queue.findIndex((p) => !accBusy.has(p.workerId));
          if (i < 0) { await sleep(120); continue; }
          const [p] = queue.splice(i, 1);
          accBusy.add(p.workerId);
          setSt(p.id, { state: "posting" });
          try {
            const body: HirePostIn = { workerId: p.workerId, name: p.name.trim(), message: p.message.trim(), skills: p.skills, lat: p.lat, lng: p.lng };
            const r = await hireApi<{ ok: boolean; id?: string; error?: string }>({ action: "create", post: body });
            if (r.ok && r.id) { ok++; newIds.push(r.id); spots[r.id] = { lat: p.lat, lng: p.lng }; setSt(p.id, { state: "posted", postId: r.id }); }
            else { failed++; setSt(p.id, { state: "failed", error: r.error ?? "Couldn't post." }); }
          } catch (e: any) {
            failed++; setSt(p.id, { state: "failed", error: e.message ?? "Couldn't post." });
          } finally {
            accBusy.delete(p.workerId);
            setBusy(`Posting ${++done}/${total}…`);
          }
        }
      }));
    } finally {
      setBusy("");
    }
    hireApi<HireInfo>({ action: "info", workerIds: accounts.map((a) => a.id) }).then(setInfo).catch(() => {});
    // The posts just made become a card on the left (Post to Hire).
    if (newIds.length && drawn) {
      const town = await placeName(drawn, toPost.map((p) => ({ lat: p.lat, lng: p.lng })));
      await hireApi({ action: "batchCreate", batch: { name: `${town ?? "Post to Hire"} · ${plural(newIds.length, "post")}`, country, area: drawn, postIds: newIds, spots } })
        .catch((e) => toast.error("Posted, but the card wasn't saved", e.message));
    }
    mapCtx?.hireChange();
    if (user && ok) {
      await writeLog({
        actorId: user.uid, actorName: user.displayName ?? user.email ?? "Admin", actorEmail: user.email ?? undefined, module: "gig_management",
        action: "gig_created", description: `Posted ${plural(ok, "Post to Hire")} (gigworker posts) in ${GEN_COUNTRIES[country]} from the Bulk Open Gigs map`, targetName: "Create Post to Hire",
      }).catch(() => {});
    }
    if (ok) toast.success(`${plural(ok, "post")} posted`, failed ? `${failed} failed` : "Hosts nearby see them under Workers for Hire.");
    else toast.error("Nothing was posted", failed ? `${failed} failed` : undefined);
  };

  // Delete the posts made here (e.g. after testing).
  const removePosted = async () => {
    setConfirm(null);
    if (busy || !postedIds.length) return;
    setBusy("Deleting posts…");
    try {
      const r = await hireApi<{ deleted: string[] }>({ action: "delete", ids: postedIds });
      const gone = new Set(r.deleted);
      setPosts((xs) => xs.filter((p) => { const st = status.get(p.id); return !(st?.state === "posted" && gone.has(st.postId)); }));
      if (user && r.deleted.length) {
        await writeLog({
          actorId: user.uid, actorName: user.displayName ?? user.email ?? "Admin", actorEmail: user.email ?? undefined, module: "gig_management",
          action: "gig_deleted", description: `Deleted ${plural(r.deleted.length, "Post to Hire")} made from the Bulk Open Gigs map`, targetName: "Create Post to Hire",
        }).catch(() => {});
      }
      toast.success(`${plural(r.deleted.length, "post")} deleted`);
      mapCtx?.hireChange();
      hireApi<HireInfo>({ action: "info", workerIds: accounts.map((a) => a.id) }).then(setInfo).catch(() => {});
    } catch (e: any) {
      toast.error("Couldn't delete the posts", e.message);
    } finally {
      setBusy("");
    }
  };

  // ── View ─────────────────────────────────────────────────────────────────
  const counts = { posted: 0, failed: 0 };
  for (const p of posts) { const s = status.get(p.id)?.state; if (s === "posted" || s === "failed") counts[s]++; }

  return (
    <section className="dh-step" ref={boxRef} id="hire-posts">
      <style>{`
        .hp-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 10px; font-size: 12.5px; color: var(--text-secondary); }
        .hp-row input[type=number] { width: 90px; font: inherit; font-size: 13px; padding: 6px 8px; border-radius: var(--radius-sm, 8px); border: 1px solid var(--border); background: var(--bg-elevated); color: var(--text-primary); }
        .hp-list { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
        .hp-card { display: grid; grid-template-columns: auto 1fr auto; gap: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg-surface); }
        .hp-card.off { opacity: .55; }
        .hp-card.on { border-color: #2563eb; }
        .hp-card input[type=text], .hp-card textarea { width: 100%; font: inherit; font-size: 12.5px; padding: 5px 7px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-elevated); color: var(--text-primary); }
        .hp-card textarea { resize: vertical; min-height: 54px; margin-top: 6px; }
        .hp-name { font-weight: 600; }
        .hp-meta { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; font-size: 11.5px; color: var(--text-secondary); align-items: center; }
        .hp-chip { padding: 2px 8px; border-radius: 20px; background: color-mix(in srgb, #2563eb 14%, transparent); color: #1d4ed8; font-weight: 600; }
        .hp-x { display: inline-flex; padding: 3px; border-radius: 6px; color: var(--text-muted); background: none; border: 0; cursor: pointer; align-self: start; }
        .hp-x:hover { color: var(--red); }
      `}</style>

      <div className="dh-head">
        <span className="dh-num" style={{ background: "#2563eb" }}><Megaphone size={14} /></span>
        <div className="txt">
          <h3>Create Post to Hire</h3>
          <p>
            Gigworkers&apos; &quot;I&apos;m available&quot; posts in the area drawn on the map, for hosts nearby to see under <b>Workers for Hire</b> in the app.
            Each gets a made-up name for {GEN_COUNTRIES[country]}, a short message and up to {HIRE.maxSkills} skills. The account behind each post is one of the hosts picked above: hosts&apos; offers and messages go to it.
          </p>
        </div>
      </div>

      {!found || !accounts.length ? (
        <p className="wb-note" style={{ marginTop: 10 }}>Draw a circle or an area on the map above, then pick the accounts for the posts (<b>Use … recommended</b>): hosts in {GEN_COUNTRIES[country]}, whose accounts carry the posts.</p>
      ) : (
        <>
          {IS_PROD && (
            <div className="wb-warn" style={{ marginTop: 10 }}><AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
              This is the live app: hosts nearby will see these posts and can offer gigs or message the accounts behind them.</div>
          )}
          <div className="hp-row">
            <span>{plural(accounts.length, "account")} in {GEN_COUNTRIES[country]}
              {capacity != null && <> · room for <b>{plural(capacity, "live post")}</b> ({HIRE.maxLive} each)</>}
              {capacity == null && <> · <Loader2 size={12} className="wb-spin" /> checking their posts…</>}
            </span>
            {drawn ? <span className="wb-chip new">Area drawn on the map</span> : <span className="wb-note">Draw a circle or an area on the map.</span>}
            {country === "PH" && (
              <label>Tagalog <input type="range" min={0} max={100} step={10} value={tagalogPct} disabled={!!busy}
                onChange={(e) => setTagalogPct(Number(e.target.value))} style={{ width: 110, verticalAlign: "middle" }} /> {tagalogPct}% of posts</label>
            )}
          </div>
          <div className="hp-row">
            <label>Posts <input type="number" min={1} max={MAX_POSTS} value={count ?? ""} disabled={!!busy}
              onChange={(e) => setCount(e.target.value === "" ? null : Math.min(MAX_POSTS, Math.max(1, Math.round(Number(e.target.value) || 1))))} /></label>
            {recommended != null && (
              <span className="wb-note">Recommended for the drawn area: <b>{plural(recommended, "worker")}</b>
                {count != null && count !== recommended && <> <button type="button" className="dh-link" onClick={() => setCount(recommended)}>Use {recommended}</button></>}
              </span>
            )}
            <Button variant={posts.length ? "secondary" : "primary"} size="sm" icon={posts.length ? Shuffle : Megaphone}
              disabled={!!busy || !drawn || !picked || !count || !usable.length || capacity === 0} onClick={generate}>
              {posts.length ? "Generate again" : "Generate Post to Hire"}
            </Button>
            {busy && !posts.length && <><Button variant="ghost" size="sm" onClick={() => { stopRef.current = true; }}>Stop</Button><span className="wb-note">{busy}</span></>}
          </div>
          {drawn && !picked && (
            <div className="wb-warn" style={{ marginTop: 8 }}><AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
              Pick the workers first: click <b>Use … recommended</b> (or Use all) under the area above. Then Generate.</div>
          )}
          {appRoom != null && count != null && count > appRoom && (
            <div className="wb-warn" style={{ marginTop: 8 }}><AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
              The app has {plural(info!.activeInApp, "active post")} now{info!.expiredInApp ? <> ({info!.expiredInApp} of them expired but not deleted yet)</> : null} and its Workers for Hire list reads only the first {HIRE.appReads} (in no set order).
              More than {appRoom} new posts means some posts, maybe real workers&apos;, won&apos;t show to hosts.</div>
          )}
          {capacity === 0 && <p className="wb-note" style={{ marginTop: 6 }}>Every chosen account already has {HIRE.maxLive} live posts. Use more accounts above.</p>}
          {skills && !usable.length && <p className="wb-note">No skill in the library matches a kind of work the generator knows.</p>}

          {posts.length > 0 && (
            <>
              <div className="gg-sum" style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "12px 0 0" }}>
                <span className="wb-chip new">{plural(posts.length, "post")}</span>
                <span className="wb-chip">{checked.size} checked</span>
                <span className="wb-chip">{plural(new Set(posts.map((p) => p.workerId)).size, "account")}</span>
                {counts.posted > 0 && <span className="wb-chip" style={{ color: "var(--green)" }}><CheckCircle size={12} /> {counts.posted} posted</span>}
                {counts.failed > 0 && <span className="wb-chip err"><AlertTriangle size={12} /> {counts.failed} failed</span>}
                {!busy && <button type="button" className="dh-link" onClick={() => setChecked(checked.size === posts.length ? new Set() : new Set(posts.map((p) => p.id)))}>{checked.size === posts.length ? "Uncheck all" : "Check all"}</button>}
              </div>
              <p className="wb-note" style={{ margin: "6px 0 0" }}>Check the posts to keep; you can change a name or a message before posting. On the map they are draft badges (white, dashed) until posted; posted ones turn solid blue (live). Unticked drafts fade.</p>
              <div className="hp-list">
                {posts.map((p) => {
                  const st = status.get(p.id);
                  const locked = !!busy || st?.state === "posted" || st?.state === "posting";
                  const why = st?.state !== "posted" ? problemOf(p) : null;
                  return (
                    <div key={p.id} className={`hp-card${checked.has(p.id) ? "" : " off"}${mapCtx?.focus === p.id ? " on" : ""}`}
                      onMouseEnter={() => mapCtx?.setFocus(p.id)} onMouseLeave={() => mapCtx?.setFocus(null)}>
                      <input type="checkbox" checked={checked.has(p.id)} disabled={locked} onChange={() => toggle(p.id)} aria-label={`Keep ${p.name}'s post`} />
                      <div>
                        <input type="text" className="hp-name" value={p.name} disabled={locked} maxLength={60} onChange={(e) => edit(p.id, { name: e.target.value })} aria-label="Name" />
                        <textarea value={p.message} disabled={locked} maxLength={HIRE.messageMax} onChange={(e) => edit(p.id, { message: e.target.value })} aria-label="Message" />
                        <div className="hp-meta">
                          {p.skills.map((s) => <span key={s} className="hp-chip">{s}</span>)}
                          <span>· account: {p.workerLabel}</span>
                          <span>· {p.lat.toFixed(2)}, {p.lng.toFixed(2)}</span>
                          <span>· {p.message.trim().length}/{HIRE.messageMax}</span>
                        </div>
                        {why && <div className="dh-err" style={{ marginTop: 4 }}><AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} /> {why}</div>}
                        {st?.state === "posting" && <div className="wb-muted" style={{ marginTop: 4 }}><Loader2 size={13} className="wb-spin" /> Posting</div>}
                        {st?.state === "posted" && <div className="wb-ok" style={{ marginTop: 4 }}><CheckCircle size={13} /> Posted · {st.postId}</div>}
                        {st?.state === "failed" && <div className="dh-err" style={{ marginTop: 4 }}><AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} /> {st.error}</div>}
                      </div>
                      {!locked ? <button type="button" className="hp-x" aria-label="Remove post" onClick={() => remove(p.id)}><X size={14} /></button> : <span />}
                    </div>
                  );
                })}
              </div>

              <div className="dh-foot" style={{ marginTop: 14 }}>
                <div className="sum">
                  {busy ? <span><Loader2 size={13} className="wb-spin" /> {busy}</span>
                    : toPost.length ? <span><b>{plural(toPost.length, "post")}</b> to post{bad.length ? <span style={{ color: "var(--red)" }}> · fix {bad.length} first</span> : ""}</span>
                    : <span style={{ color: "var(--text-secondary)" }}>Nothing checked to post.</span>}
                  <small>Live for {HIRE.days} days · {HIRE.maxLive} live per account · location rounded to ~1 km, like the app.</small>
                </div>
                {busy ? (
                  <Button variant="ghost" onClick={() => { stopRef.current = true; }}>Stop</Button>
                ) : (
                  <span style={{ display: "inline-flex", gap: 8 }}>
                    {postedIds.length > 0 && <Button variant="ghost" icon={Trash2} onClick={() => setConfirm("delete")}>Delete {plural(postedIds.length, "posted")}</Button>}
                    <Button variant="primary" disabled={!toPost.length || bad.length > 0} onClick={() => setConfirm("post")}>Post {plural(toPost.length, "post")}</Button>
                  </span>
                )}
              </div>
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirm === "post"}
        onClose={() => setConfirm(null)}
        onConfirm={post}
        title={`Post ${plural(toPost.length, "Post to Hire")}?`}
        confirmLabel="Post"
        message={`${plural(toPost.length, "post")} on ${plural(new Set(toPost.map((p) => p.workerId)).size, "account")} will be live for ${HIRE.days} days. ${IS_PROD ? "Hosts on the live app nearby will see them right away." : ""}`}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onClose={() => setConfirm(null)}
        onConfirm={removePosted}
        title={`Delete ${plural(postedIds.length, "post")}?`}
        confirmLabel="Delete"
        message="The Post to Hire posts made here will be deleted from the app. Hosts will no longer see them."
      />
    </section>
  );
}
