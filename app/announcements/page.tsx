"use client";

// Notifications — admins send an advertisement push notification to app
// users' phones: now, or scheduled for a date and time, optionally repeating
// every day / week / month. Server: app/api/admin/announcements (sending now,
// saving schedules) and giggre_app functions/src/announcements.ts
// (sendScheduledAnnouncements, which sends the scheduled ones when due).

import { useCallback, useEffect, useState } from "react";
import { BellRing, CalendarClock, ChevronDown, ChevronUp, RefreshCw, Send, Smartphone } from "lucide-react";
import AdminLayout from "@/components/layout/AdminLayout";
import Button from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toaster";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { useAuthGuard } from "@/hooks/useAuthGuard";
import { auth } from "@/lib/firebase";
import { readApiJson } from "@/lib/apiResponse";
import { GP_STYLES } from "../gig-points/styles";
import { ZONES, formatIn, wallTimeIn, zoneLabel, zonedToUtc, type ZoneId } from "@/lib/timeZones";
import AreaPicker, { type Area } from "./AreaPicker";

type Country = "ALL" | "PH" | "US" | "AREA";
type Repeat = "none" | "daily" | "weekly" | "monthly";

interface Item {
  id: string; title: string; body: string; audience: string;
  users: number; devices: number; success: number; failure: number; test: boolean;
  status: string; stuck: boolean; repeat: Repeat; timeZone: string | null; sendAt: string | null; until: string | null; lastSentAt: string | null;
  sendCount: number; error: string | null; sentBy: string; createdAt: string | null;
}

const MAX_TITLE = 65;
const MAX_BODY = 240;
const COUNTRIES: [Country, string][] = [["ALL", "Everyone"], ["PH", "Philippines"], ["US", "United States"], ["AREA", "Specific area"]];
const REPEAT_LABEL: Record<Repeat, string> = { none: "Once", daily: "Every day", weekly: "Every week", monthly: "Every month" };

async function api<T extends object>(method: "GET" | "POST", body?: object) {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin/announcements", {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await readApiJson<T & { ok?: boolean }>(res);
  if (!res.ok || data.error) throw new Error(data.error ?? `Request failed (HTTP ${res.status}).`);
  return data;
}

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
const num = (n: number) => n.toLocaleString("en-US");
/** "Sends in 1 hr 5 min" — so a wrong hour or day is obvious before scheduling. */
function untilText(at: Date, now: number) {
  const min = Math.round((at.getTime() - now) / 60000);
  if (min < 1) return "That time has passed";
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  return `Sends in ${[d && `${d} day${d === 1 ? "" : "s"}`, h && `${h} hr`, m && `${m} min`].filter(Boolean).join(" ")}`;
}
/** Where a scheduled notification arrives, shown under the picker. */
const ARRIVES: Record<Country, ZoneId[]> = {
  ALL: ["Asia/Manila", "America/New_York", "America/Los_Angeles"],
  PH: ["Asia/Manila"],
  US: ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"],
  AREA: [],
};

export default function AnnouncementsPage() {
  const { user } = useAuthGuard({ module: "announcements" });

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [country, setCountry] = useState<Country>("ALL");
  const [area, setArea] = useState<Area | null>(null);
  const areaMissing = country === "AREA" && !area;
  // Sent with every count / send / schedule; only used for "Specific area".
  const audience = country === "AREA" ? { country, area } : { country };
  const [reach, setReach] = useState<{ users: number; devices: number } | null>(null);
  const [when, setWhen] = useState<"now" | "later">("now");
  const [tz, setTz] = useState<ZoneId>("Asia/Manila");
  const [sendAt, setSendAt] = useState(() => wallTimeIn(new Date(Date.now() + 10 * 60 * 1000), "Asia/Manila"));
  const [repeat, setRepeat] = useState<Repeat>("none");
  const [until, setUntil] = useState("");
  /** Switching the zone keeps the date and time as typed; they now mean that zone's clock. */
  const pickZone = (z: ZoneId) => setTz(z);
  const [testUser, setTestUser] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState<Item | null>(null);
  const [retrying, setRetrying] = useState<Item | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);

  const load = useCallback(async () => {
    try {
      setItems((await api<{ items: Item[] }>("GET")).items);
    } catch (e) {
      toast.error("Couldn't load notifications", (e as Error).message);
      setItems([]);
    }
  }, []);

  useEffect(() => { if (user) load(); }, [user, load]);

  useEffect(() => {
    if (!user) return;
    let live = true;
    setReach(null);
    if (country === "AREA" && !area) return;
    // Short wait so dragging around the map doesn't send a count per click.
    const t = setTimeout(() => {
      api<{ users: number; devices: number }>("POST", { action: "count", country, ...(country === "AREA" ? { area } : {}) })
        .then((r) => live && setReach({ users: r.users, devices: r.devices }))
        .catch(() => live && setReach(null));
    }, country === "AREA" ? 400 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [user, country, area?.lat, area?.lng, area?.radiusKm]); // eslint-disable-line react-hooks/exhaustive-deps

  const content = { title: title.trim(), body: body.trim() };
  const ready = !!content.title && !!content.body && title.length <= MAX_TITLE && body.length <= MAX_BODY;
  // Ticks every 30 s so "Sends in …" stays right while the page is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const sendAtDate = zonedToUtc(sendAt, tz);
  const untilDate = until ? zonedToUtc(`${until}T23:59`, tz) : null;
  const scheduleProblem = when === "later"
    ? Number.isNaN(sendAtDate.getTime()) ? "Pick a date and time."
      : sendAtDate.getTime() < Date.now() + 60_000 ? "Pick a time at least a minute from now."
      : repeat !== "none" && untilDate && untilDate < sendAtDate ? "The end date is before the first send."
      : null
    : null;

  const reset = () => { setTitle(""); setBody(""); setRepeat("none"); setUntil(""); };

  const sendTest = async () => {
    if (!testUser.trim()) return toast.error("Enter a user", "Their email or user ID.");
    setBusy("test");
    try {
      const r = await api<{ success: number; devices: number }>("POST", { action: "test", ...content, user: testUser.trim() });
      if (r.success) toast.success("Test sent", `Delivered to ${r.success} of ${r.devices} device${r.devices === 1 ? "" : "s"}.`);
      else toast.error("Test not delivered", "Their phone's notification token is no longer valid. They need to open the app again.");
      load();
    } catch (e) {
      toast.error("Couldn't send the test", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    setBusy("send");
    try {
      if (when === "now") {
        const r = await api<{ users: number; success: number; failure: number }>("POST", { action: "send", ...content, ...audience });
        toast.success(`Sent to ${num(r.users)} user${r.users === 1 ? "" : "s"}`,
          `${num(r.success)} device${r.success === 1 ? "" : "s"} reached${r.failure ? `, ${num(r.failure)} failed (old or signed-out phones)` : ""}.`);
      } else {
        await api("POST", {
          action: "schedule", ...content, ...audience, repeat, timeZone: tz,
          sendAt: sendAtDate.toISOString(),
          ...(repeat !== "none" && untilDate ? { until: untilDate.toISOString() } : {}),
        });
        toast.success("Scheduled", `${REPEAT_LABEL[repeat]}, first on ${formatIn(sendAtDate, tz)} ${zoneLabel(tz)}.`);
      }
      setConfirming(false);
      reset();
      load();
    } catch (e) {
      toast.error(when === "now" ? "Couldn't send" : "Couldn't schedule", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (!cancelling) return;
    setBusy(cancelling.id);
    try {
      await api("POST", { action: "cancel", id: cancelling.id });
      toast.success("Schedule cancelled");
      setCancelling(null);
      load();
    } catch (e) {
      toast.error("Couldn't cancel", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const retry = async () => {
    if (!retrying) return;
    setBusy(retrying.id);
    try {
      await api("POST", { action: "retry", id: retrying.id });
      toast.success("Retrying", "It will send within 5 minutes.");
      setRetrying(null);
      load();
    } catch (e) {
      toast.error("Couldn't retry", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!user) return null;

  const scheduled = (items ?? []).filter((i) => i.status === "scheduled" || i.status === "sending");
  const history = (items ?? []).filter((i) => i.status !== "scheduled" && i.status !== "sending");
  const audienceName = country === "AREA" && area
    ? `within ${area.radiusKm} km of ${area.label}`
    : COUNTRIES.find(([c]) => c === country)![1];
  const audiencePhrase = country === "ALL" ? "everyone" : country === "AREA" ? `users ${audienceName}` : `users in ${audienceName}`;

  return (
    <AdminLayout title="Notifications" subtitle="Send advertisement push notifications to app users' phones — now or on a schedule">
      <style>{GP_STYLES + `
        .an-wrap { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 16px; align-items: start; margin-bottom: 18px; }
        @media (max-width: 900px) { .an-wrap { grid-template-columns: 1fr; } }
        .an-count { float: right; font-size: 11px; color: var(--text-muted); }
        .an-count.over { color: var(--red); font-weight: 600; }
        /* Android lock screen / notification shade look (fixed dark, like the phone). */
        .an-phone { background: #6b6b6b; border-radius: 22px; padding: 14px 10px; display: flex; flex-direction: column; gap: 10px; }
        .an-cap { font-size: 10.5px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #e8e8e8; padding-left: 6px; }
        .an-push { background: #202124; border-radius: 22px; padding: 12px 12px 12px 10px; display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 0 10px; color: #e8eaed; }
        .an-push-icon { width: 28px; height: 28px; border-radius: 50%; border: 2px solid #2A6EB5; display: flex; align-items: center; justify-content: center; color: #8ab4f8; box-sizing: border-box; }
        .an-push-main { min-width: 0; }
        .an-push-app { font-size: 11px; color: #bdc1c6; margin-bottom: 4px; line-height: 28px; height: 28px; }
        .an-push-title { font-size: 13px; font-weight: 600; color: #e8eaed; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .an-push-body { font-size: 12.5px; color: #bdc1c6; margin-top: 2px; word-break: break-word; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; }
        .an-push.exp .an-push-body { -webkit-line-clamp: 2; }
        .an-push-side { display: flex; align-items: center; gap: 8px; }
        .an-chev { width: 24px; height: 24px; border-radius: 50%; background: #2d2e31; display: flex; align-items: center; justify-content: center; color: #e8eaed; }
        .an-collapsed { display: flex; align-items: center; gap: 10px; }
        .an-collapsed .an-push-title { flex: none; max-width: 60%; }
        .an-time { font-size: 11px; color: #bdc1c6; white-space: nowrap; }
        .an-reach { font-size: 12px; color: var(--text-secondary); }
        .an-sched { display: grid; grid-template-columns: 1.4fr 1fr 1fr 1fr; gap: 8px; }
        @media (max-width: 620px) { .an-sched { grid-template-columns: 1fr; } }
        .an-test { display: flex; gap: 8px; }
        .an-table td, .an-table th { padding: 9px 10px; text-align: left; border-bottom: 1px solid var(--border); vertical-align: top; }
        .an-table th { font-size: 11.5px; color: var(--text-muted); font-weight: 600; white-space: nowrap; }
        .an-msg-t { font-weight: 600; color: var(--text-primary); }
        .an-msg-b { color: var(--text-secondary); margin-top: 2px; max-width: 420px; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
        .an-tag { display: inline-block; font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--border); color: var(--text-muted); margin-left: 6px; }
        .an-tag.bad { color: var(--red); border-color: var(--red); }
        .an-sub { font-size: 11.5px; color: var(--text-muted); }
      `}</style>

      <div className="an-wrap">
        <div className="gp-card">
          <div>
            <div className="gp-title">New notification</div>
            <div className="gp-hint">Shows on users&apos; phones like any other Giggre notification. Tapping it opens the app.</div>
          </div>

          <div>
            <label className="gp-label">Title <span className={`an-count${title.length > MAX_TITLE ? " over" : ""}`}>{title.length}/{MAX_TITLE}</span></label>
            <input className="gp-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Need extra hands this weekend?" />
          </div>
          <div>
            <label className="gp-label">Message <span className={`an-count${body.length > MAX_BODY ? " over" : ""}`}>{body.length}/{MAX_BODY}</span></label>
            <textarea className="gp-textarea" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="e.g. Post a gig on Giggre and get workers near you in minutes." />
          </div>

          <div>
            <label className="gp-label">Send to</label>
            <div className="gp-seg">
              {COUNTRIES.map(([c, label]) => (
                <button key={c} type="button" className={country === c ? "active" : ""} onClick={() => { setCountry(c); if (c !== "AREA") pickZone(c === "US" ? "America/New_York" : "Asia/Manila"); }}>{label}</button>
              ))}
            </div>
            {country === "AREA" && (
              <div style={{ marginTop: 10 }}>
                <AreaPicker area={area} onChange={setArea} />
              </div>
            )}
            <div className="an-reach" style={{ marginTop: 6 }}>
              {areaMissing ? "Pick an area to see how many users it reaches." : reach ? `${num(reach.users)} user${reach.users === 1 ? "" : "s"} with notifications on (${num(reach.devices)} device${reach.devices === 1 ? "" : "s"}) right now` : "Counting users…"}
            </div>
          </div>

          <div>
            <label className="gp-label">When</label>
            <div className="gp-seg">
              <button type="button" className={when === "now" ? "active" : ""} onClick={() => setWhen("now")}>Send now</button>
              <button type="button" className={when === "later" ? "active" : ""} onClick={() => setWhen("later")}>Schedule</button>
            </div>
            {when === "later" && (
              <div className="an-sched" style={{ marginTop: 10 }}>
                <div>
                  <label className="gp-label">Date and time</label>
                  <input className="gp-input" type="datetime-local" value={sendAt} min={wallTimeIn(new Date(), tz)} onChange={(e) => setSendAt(e.target.value)} />
                </div>
                <div>
                  <label className="gp-label">Time zone</label>
                  <select className="gp-select" value={tz} onChange={(e) => pickZone(e.target.value as ZoneId)}>
                    {ZONES.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="gp-label">Repeat</label>
                  <select className="gp-select" value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)}>
                    {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => <option key={r} value={r}>{REPEAT_LABEL[r]}</option>)}
                  </select>
                </div>
                <div>
                  <label className="gp-label">Until (optional)</label>
                  <input className="gp-input" type="date" value={until} disabled={repeat === "none"} min={sendAt.slice(0, 10)} onChange={(e) => setUntil(e.target.value)} />
                </div>
              </div>
            )}
            {when === "later" && (
              <div className="gp-hint" style={{ marginTop: 6 }}>
                {!Number.isNaN(sendAtDate.getTime()) && (
                  <div style={{ marginBottom: 4, color: "var(--text-secondary)" }}>
                    <b style={{ color: "var(--text-primary)" }}>{untilText(sendAtDate, now)}</b> · Arrives: {(ARRIVES[country].length ? ARRIVES[country] : [tz]).map((z) => `${formatIn(sendAtDate, z)} ${zoneLabel(z)}`).join(" · ")}
                  </div>
                )}
                It goes to all users at once (not at each person&apos;s own local time), and may arrive up to 5 minutes after the time you set{repeat !== "none" ? `. It then repeats ${REPEAT_LABEL[repeat].toLowerCase()} at the same ${zoneLabel(tz)} time${until ? "" : " until you cancel it"}` : ""}.
              </div>
            )}
            {scheduleProblem && <div className="gp-error" style={{ marginTop: 6 }}>{scheduleProblem}</div>}
          </div>

          <div className="gp-bar" style={{ position: "static" }}>
            <div className="an-test">
              <input className="gp-input" style={{ width: 220 }} value={testUser} onChange={(e) => setTestUser(e.target.value)} placeholder="Test: user email or ID" />
              <Button size="sm" variant="secondary" icon={Smartphone} loading={busy === "test"} disabled={!ready || !!busy} onClick={sendTest}>Send test</Button>
            </div>
            <Button size="sm" icon={when === "now" ? Send : CalendarClock} disabled={!ready || !!busy || !!scheduleProblem || areaMissing || (when === "now" && reach?.devices === 0)} onClick={() => setConfirming(true)}>
              {when === "now" ? "Send now" : "Schedule"}
            </Button>
          </div>
        </div>

        <div className="gp-card">
          <div className="gp-title">Preview</div>
          <div className="an-phone">
            <div className="an-cap">Collapsed</div>
            <div className="an-push">
              <span className="an-push-icon"><BellRing size={13} /></span>
              <div className="an-push-main" style={{ alignSelf: "center" }}>
                <div className="an-collapsed"><span className="an-push-title">{title.trim() || "Your title"}</span><span className="an-time">· now</span></div>
                <div className="an-push-body">{body.trim() || "Your message"}</div>
              </div>
              <div className="an-push-side">
                <span className="an-chev"><ChevronDown size={14} /></span>
              </div>
            </div>
            <div className="an-cap">Expanded</div>
            <div className="an-push exp">
              <span className="an-push-icon"><BellRing size={13} /></span>
              <div className="an-push-main">
                <div className="an-push-app">Giggre · now</div>
                <div className="an-push-title" style={{ whiteSpace: "normal" }}>{title.trim() || "Your title"}</div>
                <div className="an-push-body" style={{ WebkitLineClamp: 8 }}>{body.trim() || "Your message"}</div>
              </div>
              <div className="an-push-side" style={{ alignSelf: "start" }}><span className="an-chev"><ChevronUp size={14} /></span></div>
            </div>
          </div>
          <div className="gp-note">How it looks on Android. iPhones show the same text in their own style. Use &quot;Send test&quot; to see it on a real phone first.</div>
        </div>
      </div>

      <div className="gp-card" style={{ marginBottom: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div className="gp-title">Scheduled</div>
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={load}>Refresh</Button>
        </div>
        {items === null ? <SkeletonRows count={2} /> : scheduled.length === 0 ? (
          <div className="gp-note">Nothing scheduled.</div>
        ) : (
          <div className="gp-table-wrap">
            <table className="gp-table an-table" style={{ minWidth: 720 }}>
              <thead><tr><th>Notification</th><th>To</th><th>Next send</th><th>Repeat</th><th>Sent so far</th><th /></tr></thead>
              <tbody>
                {scheduled.map((i) => (
                  <tr key={i.id}>
                    <td><div className="an-msg-t">{i.title}</div><div className="an-msg-b">{i.body}</div><div className="an-sub">by {i.sentBy}</div></td>
                    <td>{i.audience}</td>
                    <td>{i.stuck ? <><span className="an-tag bad">Stuck</span><div className="an-sub">Didn&apos;t finish sending at {fmt(i.sendAt)}</div></> : i.status === "sending" ? "Sending…" : i.sendAt && i.timeZone ? <>{formatIn(new Date(i.sendAt), i.timeZone)}<div className="an-sub">{zoneLabel(i.timeZone)}</div></> : fmt(i.sendAt)}</td>
                    <td>{REPEAT_LABEL[i.repeat] ?? i.repeat}{i.until ? <div className="an-sub">until {new Date(i.until).toLocaleDateString("en-US", { dateStyle: "medium" })}</div> : null}</td>
                    <td>{i.sendCount ? <>{i.sendCount}×<div className="an-sub">last {fmt(i.lastSentAt)}</div></> : "—"}{i.error ? <div className="an-sub" style={{ color: "var(--red)" }}>Last try failed</div> : null}</td>
                    <td>
                      {i.stuck && <Button size="sm" variant="ghost" onClick={() => setRetrying(i)}>Retry</Button>}
                      {(i.status === "scheduled" || i.stuck) && <Button size="sm" variant="ghost" onClick={() => setCancelling(i)}>Cancel</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="gp-card">
        <div className="gp-title">History</div>
        {items === null ? <SkeletonRows count={4} /> : history.length === 0 ? (
          <div className="gp-note">No notifications sent yet.</div>
        ) : (
          <div className="gp-table-wrap">
            <table className="gp-table an-table" style={{ minWidth: 720 }}>
              <thead><tr><th>Notification</th><th>To</th><th>Reached</th><th>Last sent</th><th>By</th></tr></thead>
              <tbody>
                {history.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <div className="an-msg-t">
                        {i.title}
                        {i.test && <span className="an-tag">Test</span>}
                        {i.status === "cancelled" && <span className="an-tag">Cancelled</span>}
                        {i.status === "failed" && <span className="an-tag bad" title={i.error ?? ""}>Failed</span>}
                        {i.repeat !== "none" && <span className="an-tag">{REPEAT_LABEL[i.repeat]}</span>}
                      </div>
                      <div className="an-msg-b">{i.body}</div>
                    </td>
                    <td>{i.audience}</td>
                    <td>{i.sendCount ? <>{num(i.success)} device{i.success === 1 ? "" : "s"}<div className="an-sub">{num(i.users)} user{i.users === 1 ? "" : "s"}{i.failure ? `, ${num(i.failure)} failed` : ""}{i.sendCount > 1 ? ` (last of ${i.sendCount} sends)` : ""}</div></> : "—"}</td>
                    <td>{fmt(i.lastSentAt ?? i.createdAt)}</td>
                    <td>{i.sentBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={submit}
        loading={busy === "send"}
        title={when === "now" ? "Send this notification?" : "Schedule this notification?"}
        confirmLabel={when === "now" ? "Send now" : "Schedule"}
        message={when === "now"
          ? `"${content.title}" goes to ${audiencePhrase} right away${reach ? ` (${num(reach.users)} users)` : ""}. This can't be undone.`
          : `"${content.title}" goes to ${audiencePhrase} on ${Number.isNaN(sendAtDate.getTime()) ? "" : `${formatIn(sendAtDate, tz)} ${zoneLabel(tz)}`}${repeat !== "none" ? `, then ${REPEAT_LABEL[repeat].toLowerCase()}${until ? ` until ${new Date(`${until}T00:00`).toLocaleDateString("en-US", { dateStyle: "medium" })}` : ""}` : ""}. You can cancel it before then.`}
      />
      <ConfirmDialog
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        onConfirm={cancel}
        danger
        loading={!!cancelling && busy === cancelling.id}
        title="Cancel this schedule?"
        confirmLabel="Cancel schedule"
        message={cancelling ? `"${cancelling.title}" won't be sent any more.` : ""}
      />
      <ConfirmDialog
        open={!!retrying}
        onClose={() => setRetrying(null)}
        onConfirm={retry}
        loading={!!retrying && busy === retrying.id}
        title="Retry this notification?"
        confirmLabel="Retry"
        message={retrying ? `"${retrying.title}" didn't finish sending. It will be sent again within 5 minutes${retrying.repeat !== "none" ? ", then keep its schedule" : ""}. People who already got it may get it twice.` : ""}
      />
    </AdminLayout>
  );
}
