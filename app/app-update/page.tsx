"use client";

// App Update — whether users on old versions must update (a full screen
// they can't get past) or just see the dismissible "Update available"
// prompt. Writes general_config/app_update { minVersion, message }, read by
// giggre_app lib/core/widgets/required_update_gate.dart (app 3.0.12+; older
// versions only ever show the optional prompt). Super admins only (rules).

import { useCallback, useEffect, useState } from "react";
import { doc, getDoc, setDoc, deleteField, serverTimestamp, Timestamp } from "firebase/firestore";
import { AlertCircle, RefreshCw, Save, ShieldAlert, Smartphone } from "lucide-react";
import AdminLayout from "@/components/layout/AdminLayout";
import Button from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toaster";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { useAuthGuard } from "@/hooks/useAuthGuard";
import { useAuth } from "@/context/AuthContext";
import { db } from "@/lib/firebase";
import { writeLog, buildDescription } from "@/lib/activitylog";
import { GP_STYLES } from "../gig-points/styles";

type Mode = "optional" | "required";
const REF = doc(db, "general_config", "app_update");
// 1 km gig location on / off (giggre_app gig_location_privacy.dart isEnabled).
const PRIVACY_REF = doc(db, "general_config", "location_privacy");
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const DEFAULT_MESSAGE = "This version of Giggre is no longer supported. Update to the latest version to keep posting and working gigs.";

/** -1 / 0 / 1 for "3.0.9" vs "3.0.12" (same rule as the app). */
function compareVersions(a: string, b: string) {
  const p = (v: string) => v.split("+")[0].split(".").map((x) => parseInt(x, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

interface Saved { minVersion: string | null; message: string; updatedBy: string | null; updatedAt: Date | null }

export default function AppUpdatePage() {
  const { user } = useAuthGuard({ module: "app-update" });
  const { isSuperAdmin } = useAuth();

  const [saved, setSaved] = useState<Saved | null>(null);
  const [mode, setMode] = useState<Mode>("optional");
  const [minVersion, setMinVersion] = useState("");
  const [message, setMessage] = useState("");
  const [ios, setIos] = useState<{ version: string; url: string } | null | undefined>(undefined);
  const [playConfirmed, setPlayConfirmed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [privacyOn, setPrivacyOn] = useState<boolean | null>(null);
  const [privacyConfirm, setPrivacyConfirm] = useState(false);
  const [privacySaving, setPrivacySaving] = useState(false);

  const load = useCallback(async () => {
    const snap = await getDoc(REF);
    const d = snap.data() ?? {};
    const min = typeof d.minVersion === "string" && d.minVersion.trim() && d.minVersion !== "0.0.0" ? d.minVersion.trim() : null;
    const s: Saved = {
      minVersion: min,
      message: typeof d.message === "string" ? d.message : "",
      updatedBy: d.updatedBy?.name ?? null,
      updatedAt: d.updatedAt instanceof Timestamp ? d.updatedAt.toDate() : null,
    };
    setSaved(s);
    setMode(min ? "required" : "optional");
    setMinVersion(min ?? "");
    setMessage(s.message);
    setPlayConfirmed(false);
  }, []);

  const loadStore = useCallback(async () => {
    setIos(undefined);
    try {
      const r = await fetch("/api/admin/app-update/store", { cache: "no-store" }).then((x) => x.json());
      setIos(r?.ios ?? null);
    } catch {
      setIos(null);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    load().catch(() => toast.error("Couldn't load", "Check your connection and try again."));
    loadStore();
    getDoc(PRIVACY_REF).then((s) => setPrivacyOn(s.data()?.enabled === true)).catch(() => setPrivacyOn(false));
  }, [user, load, loadStore]);

  if (!user) return null;

  const v = minVersion.trim();
  const required = mode === "required";
  const problem = !required ? null
    : !VERSION_RE.test(v) ? "Enter a version like 3.0.12 (three numbers)."
    : ios && compareVersions(v, ios.version) > 0 ? `The App Store has ${ios.version}. Requiring ${v} would lock out every iPhone user until ${v} is live there.`
    : null;
  const needsPlay = required && !problem && !playConfirmed;
  const changed = saved !== null && (
    (required ? v : null) !== saved.minVersion || (required && message.trim() !== saved.message.trim())
  );

  const save = async () => {
    setSaving(true);
    try {
      const data = required
        ? { minVersion: v, message: message.trim() || deleteField() }
        : { minVersion: deleteField(), message: deleteField() };
      await setDoc(REF, { ...data, updatedAt: serverTimestamp(), updatedBy: { uid: user.uid, name: user.displayName ?? user.email ?? "Admin" } }, { merge: true });
      await writeLog({
        actorId: user.uid,
        actorName: user.displayName ?? user.email ?? "Unknown",
        actorEmail: user.email ?? undefined,
        module: "settings",
        action: "settings_updated",
        description: buildDescription.settingsUpdated(required ? `App Update (required ${v})` : "App Update (optional)"),
        meta: { other: { minVersion: required ? v : null } },
      });
      toast.success("Saved", required ? `Versions below ${v} must update.` : "Updates are optional again.");
      setConfirming(false);
      await load();
    } catch {
      toast.error("Save failed", "Only super admins can change this. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const togglePrivacy = async () => {
    const next = !privacyOn;
    setPrivacySaving(true);
    try {
      await setDoc(PRIVACY_REF, { enabled: next, updatedAt: serverTimestamp(), updatedBy: { uid: user.uid, name: user.displayName ?? user.email ?? "Admin" } }, { merge: true });
      await writeLog({
        actorId: user.uid,
        actorName: user.displayName ?? user.email ?? "Unknown",
        actorEmail: user.email ?? undefined,
        module: "settings",
        action: "settings_updated",
        description: buildDescription.settingsUpdated(`1 km gig location ${next ? "on" : "off"}`),
        meta: { other: { enabled: next } },
      });
      setPrivacyOn(next);
      setPrivacyConfirm(false);
      toast.success("Saved", next ? "New gigs now show a ~1 km area until the host shares the exact spot." : "New gigs show their exact location again.");
    } catch {
      toast.error("Save failed", "Only super admins can change this. Try again.");
    } finally {
      setPrivacySaving(false);
    }
  };

  return (
    <AdminLayout title="App Update" subtitle="Choose whether users on older versions must update or can skip it">
      <style>{GP_STYLES + `
        .au-wrap { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 16px; align-items: start; }
        @media (max-width: 900px) { .au-wrap { grid-template-columns: 1fr; } }
        .au-opt { display: flex; gap: 10px; padding: 12px; border: 1px solid var(--border); border-radius: 10px; cursor: pointer; text-align: left; background: transparent; color: inherit; width: 100%; }
        .au-opt.active { border-color: var(--blue); background: color-mix(in srgb, var(--blue) 8%, transparent); }
        .au-opt b { display: block; font-size: 13px; color: var(--text-primary); }
        .au-opt span { font-size: 12px; color: var(--text-secondary); line-height: 1.45; }
        .au-row { display: flex; justify-content: space-between; gap: 10px; font-size: 12.5px; padding: 6px 0; border-bottom: 1px solid var(--border); }
        .au-row:last-child { border-bottom: 0; }
        .au-row span:first-child { color: var(--text-muted); }
        .au-row b { color: var(--text-primary); }
        .au-check { display: flex; gap: 8px; align-items: flex-start; font-size: 12.5px; color: var(--text-secondary); cursor: pointer; }
      `}</style>

      {saved === null ? <SkeletonRows count={3} /> : (
        <div className="au-wrap">
          <div className="gp-card">
            <div>
              <div className="gp-title">Update mode</div>
              <div className="gp-hint">Applies to Android and iOS. Version numbers are the same on both stores.</div>
            </div>

            <button type="button" className={`au-opt${mode === "optional" ? " active" : ""}`} onClick={() => setMode("optional")} disabled={!isSuperAdmin}>
              <input type="radio" readOnly checked={mode === "optional"} />
              <div>
                <b>Optional</b>
                <span>Users on an older version see an &quot;Update available&quot; prompt they can close with &quot;Later&quot;.</span>
              </div>
            </button>
            <button type="button" className={`au-opt${mode === "required" ? " active" : ""}`} onClick={() => setMode("required")} disabled={!isSuperAdmin}>
              <input type="radio" readOnly checked={mode === "required"} />
              <div>
                <b>Required</b>
                <span>Users below the version you set see a full &quot;Update required&quot; screen with only an update button — they can&apos;t use the app until they update.</span>
              </div>
            </button>

            {required && (
              <>
                <div>
                  <label className="gp-label">Minimum version</label>
                  <input className="gp-input" style={{ maxWidth: 160 }} value={minVersion} onChange={(e) => { setMinVersion(e.target.value); setPlayConfirmed(false); }} placeholder="3.0.12" disabled={!isSuperAdmin} />
                  <div className="gp-note" style={{ marginTop: 4 }}>Anyone on a lower version must update. Users on this version or newer aren&apos;t affected.</div>
                </div>
                <div>
                  <label className="gp-label">Message on the screen (optional)</label>
                  <textarea className="gp-textarea" rows={3} maxLength={240} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={DEFAULT_MESSAGE} disabled={!isSuperAdmin} />
                </div>
                {problem && <div className="gp-error"><AlertCircle size={14} />{problem}</div>}
                {!problem && (
                  <label className="au-check">
                    <input type="checkbox" checked={playConfirmed} onChange={(e) => setPlayConfirmed(e.target.checked)} disabled={!isSuperAdmin} />
                    <span>I checked that <b>{v}</b> is live on <b>Google Play</b> (Production, 100% rollout). Play can&apos;t be checked automatically.</span>
                  </label>
                )}
              </>
            )}

            <div className="gp-warn"><ShieldAlert size={14} />Only app version 3.0.12 and newer can show the required screen. Versions 3.0.11 and older only ever get the optional prompt.</div>

            {!isSuperAdmin && <div className="gp-note">Only super admins can change this.</div>}

            <div className="gp-bar" style={{ position: "static" }}>
              <span className="gp-bar-text">
                {saved.minVersion ? `Now: required below ${saved.minVersion}` : "Now: optional"}
                {saved.updatedBy ? ` · by ${saved.updatedBy}${saved.updatedAt ? ` on ${saved.updatedAt.toLocaleDateString("en-US", { dateStyle: "medium" })}` : ""}` : ""}
              </span>
              <Button size="sm" icon={Save} disabled={!isSuperAdmin || !changed || !!problem || needsPlay || saving} onClick={() => setConfirming(true)}>Save</Button>
            </div>
          </div>

          <div className="gp-card">
            <div className="gp-title" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span><Smartphone size={15} style={{ verticalAlign: -2 }} /> Live on the stores</span>
              <Button size="sm" variant="ghost" icon={RefreshCw} onClick={loadStore}>Refresh</Button>
            </div>
            <div>
              <div className="au-row"><span>App Store</span><b>{ios === undefined ? "Checking…" : ios ? ios.version : "Couldn't check"}</b></div>
              <div className="au-row"><span>Google Play</span><b>Check Play Console</b></div>
            </div>
            <div className="gp-note">Set a required version only after it&apos;s live on both stores, or users will be sent to a store that doesn&apos;t have it yet. Apple can take a few hours to show a new version everywhere.</div>
          </div>

          <div className="gp-card">
            <div>
              <div className="gp-title">1 km gig location</div>
              <div className="gp-hint">When on, new gigs show workers only a ~1 km area until the host shares the exact spot. Needs app 3.0.12+ — workers on older versions can&apos;t ask for the exact spot, so turn it on once most users have updated.</div>
            </div>
            <div className="au-row"><span>Status</span><b>{privacyOn === null ? "Loading…" : privacyOn ? "On" : "Off"}</b></div>
            <div className="gp-note">Only affects gigs posted after the change. Gigs keep the setting they were posted with.</div>
            <Button size="sm" variant={privacyOn ? "secondary" : "primary"} disabled={!isSuperAdmin || privacyOn === null} onClick={() => setPrivacyConfirm(true)}>
              {privacyOn ? "Turn off" : "Turn on"}
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={privacyConfirm}
        onClose={() => setPrivacyConfirm(false)}
        onConfirm={togglePrivacy}
        danger={!privacyOn}
        loading={privacySaving}
        title={privacyOn ? "Turn off the 1 km location?" : "Turn on the 1 km location?"}
        confirmLabel={privacyOn ? "Turn off" : "Turn on"}
        message={privacyOn
          ? "New gigs will show their exact location to everyone again. Gigs already posted with the 1 km area keep it."
          : "New gigs will show only a ~1 km area until the host shares the exact spot. Workers still on app 3.0.11 or older won't be able to get the exact location of those gigs."}
      />
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={save}
        danger={required}
        loading={saving}
        title={required ? `Require version ${v}?` : "Make updates optional?"}
        confirmLabel={required ? "Require update" : "Make optional"}
        message={required
          ? `Everyone on a version below ${v} (3.0.12 and newer) will be blocked by an "Update required" screen until they update. It takes effect right away.`
          : "Users on older versions will only see the dismissible update prompt."}
      />
    </AdminLayout>
  );
}
