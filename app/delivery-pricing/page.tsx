"use client";

// Suggested pay for delivery gigs — general_config/delivery_pricing.
// Read by giggre_app's lib/features/gig_shared/delivery_price_suggestion.dart
// while a host posts a pick-up → drop-off gig. Keep the formula and the
// defaults identical to that file:
//   price = max(minimum, base + perKm × road km), rounded to `step`
//   range = price × (1 ± spread), the low end never under the minimum.
// Only a suggestion: the host can use it or type their own amount.

import { useCallback, useEffect, useMemo, useState } from "react";
import { doc, getDoc, setDoc, serverTimestamp, Timestamp } from "firebase/firestore";
import { AlertCircle, RotateCcw, Save, Truck } from "lucide-react";
import AdminLayout from "@/components/layout/AdminLayout";
import Button from "@/components/ui/Button";
import { toast } from "@/components/ui/Toaster";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { useAuthGuard } from "@/hooks/useAuthGuard";
import { useAuth } from "@/context/AuthContext";
import { db } from "@/lib/firebase";
import { writeLog, buildDescription } from "@/lib/activitylog";
import { GP_STYLES } from "../gig-points/styles";

const REF = doc(db, "general_config", "delivery_pricing");

type Currency = "PHP" | "USD";
const CURRENCIES: { code: Currency; symbol: string; name: string }[] = [
  { code: "PHP", symbol: "₱", name: "Philippines (PHP)" },
  { code: "USD", symbol: "$", name: "Everywhere else (USD)" },
];
const FIELDS = [
  { key: "base", label: "Base fare", hint: "Added to every delivery" },
  { key: "perKm", label: "Per km", hint: "For each km by road" },
  { key: "minimum", label: "Minimum", hint: "Never suggest less" },
  { key: "step", label: "Round to", hint: "e.g. 5 → ₱125, ₱130" },
] as const;
type RateKey = (typeof FIELDS)[number]["key"];
type Rate = Record<RateKey, number>;

// Same as DeliveryPricing.defaults in the app.
const DEFAULTS: { enabled: boolean; spread: number; rates: Record<Currency, Rate> } = {
  enabled: true,
  spread: 0.1,
  rates: {
    PHP: { base: 50, perKm: 12, minimum: 80, step: 5 },
    USD: { base: 4, perKm: 1.2, minimum: 6, step: 0.5 },
  },
};
const PREVIEW_KM = [1, 3, 5, 10, 20];

type Form = { enabled: boolean; spread: string; rates: Record<Currency, Record<RateKey, string>> };

const toForm = (c: typeof DEFAULTS): Form => ({
  enabled: c.enabled,
  spread: String(Math.round(c.spread * 100)),
  rates: Object.fromEntries(
    CURRENCIES.map(({ code }) => [code, Object.fromEntries(FIELDS.map(({ key }) => [key, String(c.rates[code][key])]))]),
  ) as Form["rates"],
});

const num = (v: unknown, fallback: number) => (typeof v === "number" && v >= 0 ? v : fallback);

function parse(data: Record<string, unknown> | undefined): typeof DEFAULTS {
  const raw = (data?.rates ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const spread = data?.spread;
  return {
    enabled: data?.enabled !== false,
    spread: typeof spread === "number" && spread >= 0 && spread < 1 ? spread : DEFAULTS.spread,
    rates: Object.fromEntries(
      CURRENCIES.map(({ code }) => {
        const d = DEFAULTS.rates[code];
        const r = raw[code] ?? {};
        const step = num(r.step, d.step);
        return [code, { base: num(r.base, d.base), perKm: num(r.perKm, d.perKm), minimum: num(r.minimum, d.minimum), step: step > 0 ? step : d.step }];
      }),
    ) as Record<Currency, Rate>,
  };
}

function suggest(km: number, r: Rate, spread: number) {
  const price = Math.max(r.minimum, r.base + r.perKm * km);
  const round = (v: number) => Math.round(v / r.step) * r.step;
  return { low: Math.max(r.minimum, round(price * (1 - spread))), mid: round(price), high: round(price * (1 + spread)) };
}

const money = (v: number, symbol: string) =>
  `${symbol}${Number.isInteger(v) ? v.toLocaleString("en-US") : v.toFixed(2)}`;

export default function DeliveryPricingPage() {
  const { user } = useAuthGuard({ module: "delivery-pricing" });
  const { isSuperAdmin } = useAuth();

  const [saved, setSaved] = useState<Form | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [meta, setMeta] = useState<{ by: string | null; at: Date | null; exists: boolean }>({ by: null, at: null, exists: false });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const snap = await getDoc(REF);
      const data = snap.data();
      const f = toForm(parse(data));
      setSaved(f);
      setForm(f);
      const by = (data?.updatedBy as { name?: string } | undefined)?.name ?? null;
      const at = data?.updatedAt instanceof Timestamp ? data.updatedAt.toDate() : null;
      setMeta({ by, at, exists: snap.exists() });
    } catch {
      const f = toForm(DEFAULTS);
      setSaved(f);
      setForm(f);
      toast.error("Couldn't load", "Showing the default rates.");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Validation: every rate a number ≥ 0, step > 0, spread 0–50 %.
  const problem = useMemo(() => {
    if (!form) return null;
    const s = Number(form.spread);
    if (form.spread.trim() === "" || !Number.isFinite(s) || s < 0 || s > 50) return "Range must be between 0 and 50 %.";
    for (const { code } of CURRENCIES) {
      for (const { key, label } of FIELDS) {
        const v = Number(form.rates[code][key]);
        if (form.rates[code][key].trim() === "" || !Number.isFinite(v) || v < 0) return `${code} ${label}: enter a number (0 or more).`;
        if (key === "step" && v <= 0) return `${code} Round to: must be more than 0.`;
      }
    }
    return null;
  }, [form]);

  const parsed = useMemo(() => {
    if (!form || problem) return null;
    return {
      enabled: form.enabled,
      spread: Number(form.spread) / 100,
      rates: Object.fromEntries(
        CURRENCIES.map(({ code }) => [code, Object.fromEntries(FIELDS.map(({ key }) => [key, Number(form.rates[code][key])]))]),
      ) as Record<Currency, Rate>,
    };
  }, [form, problem]);

  const changed = !!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved);

  const setRate = (code: Currency, key: RateKey, value: string) =>
    setForm((f) => (f ? { ...f, rates: { ...f.rates, [code]: { ...f.rates[code], [key]: value } } } : f));

  const save = async () => {
    if (!parsed || !user) return;
    setSaving(true);
    try {
      await setDoc(REF, {
        ...parsed,
        updatedAt: serverTimestamp(),
        updatedBy: { uid: user.uid, name: user.displayName ?? user.email ?? "Admin" },
      });
      await writeLog({
        actorId: user.uid,
        actorName: user.displayName ?? user.email ?? "Unknown",
        actorEmail: user.email ?? undefined,
        module: "settings",
        action: "settings_updated",
        description: buildDescription.settingsUpdated("Delivery suggested pay"),
        meta: { other: parsed },
      });
      toast.success("Saved", "Hosts see the new suggested pay within about 10 minutes.");
      await load();
    } catch {
      toast.error("Save failed", "Only super admins can change this. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout title="Delivery Pricing" subtitle="The suggested pay hosts see when they post a pick-up → drop-off gig">
      <style>{GP_STYLES + `
        .dp-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
        .dp-table th { text-align: left; font-weight: 600; color: var(--text-muted); padding: 6px 0; border-bottom: 1px solid var(--border); }
        .dp-table td { padding: 7px 0; border-bottom: 1px solid var(--border); color: var(--text-primary); }
        .dp-table tr:last-child td { border-bottom: 0; }
        .dp-table td:last-child, .dp-table th:last-child { text-align: right; }
        .dp-use { color: var(--green); font-weight: 700; }
        .dp-fields { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
        @media (max-width: 720px) { .dp-fields { grid-template-columns: repeat(2, 1fr); } }
      `}</style>

      {!form ? <SkeletonRows count={4} /> : (
        <>
          {!isSuperAdmin && <div className="gp-readonly"><AlertCircle size={14} /> Only super admins can change delivery pricing.</div>}

          <div className="gp-grid">
            <div className="gp-card">
              <div className="gp-head">
                <div>
                  <div className="gp-title"><Truck size={15} style={{ verticalAlign: -2 }} /> Suggested pay</div>
                  <div className="gp-hint">
                    Shown under the drop-off point while posting a delivery gig with fixed pay. Hosts can tap
                    &ldquo;Use&rdquo; to fill the amount or type their own — it&apos;s never enforced.
                  </div>
                </div>
                <label className="gp-switch">
                  <input type="checkbox" checked={form.enabled} disabled={!isSuperAdmin} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
                  {form.enabled ? "On" : "Off"}
                </label>
              </div>
              <div>
                <label className="gp-label">Range around the price (%)</label>
                <input className="gp-input" style={{ maxWidth: 120 }} inputMode="decimal" value={form.spread} disabled={!isSuperAdmin} onChange={(e) => setForm({ ...form, spread: e.target.value })} />
                <div className="gp-hint">10 % shows ₱90 – ₱110 for a ₱100 price. The &ldquo;Use&rdquo; button fills the middle.</div>
              </div>
              <div className="gp-note">
                Formula: base fare + per km × road distance, at least the minimum, rounded. Distance is by road
                (straight line × 1.3 when the route can&apos;t be looked up).
                {!meta.exists && " Not saved yet — the app is using these default values."}
                {meta.exists && meta.by && ` Last saved by ${meta.by}${meta.at ? ` on ${meta.at.toLocaleString()}` : ""}.`}
              </div>
            </div>
          </div>

          <div className="gp-grid">
            {CURRENCIES.map(({ code, symbol, name }) => {
              const rate = parsed?.rates[code];
              return (
                <div key={code} className="gp-card">
                  <div>
                    <div className="gp-title">{name}</div>
                    <div className="gp-hint">Used for gigs posted in this currency.</div>
                  </div>
                  <div className="dp-fields">
                    {FIELDS.map(({ key, label, hint }) => (
                      <div key={key}>
                        <label className="gp-label">{label} ({symbol})</label>
                        <input className="gp-input" inputMode="decimal" value={form.rates[code][key]} disabled={!isSuperAdmin} onChange={(e) => setRate(code, key, e.target.value)} />
                        <div className="gp-hint">{hint}</div>
                      </div>
                    ))}
                  </div>
                  <div>
                    <div className="gp-label">Preview</div>
                    {rate && parsed ? (
                      <table className="dp-table">
                        <thead><tr><th>Road distance</th><th>Hosts see</th><th>&ldquo;Use&rdquo; fills</th></tr></thead>
                        <tbody>
                          {PREVIEW_KM.map((km) => {
                            const s = suggest(km, rate, parsed.spread);
                            return (
                              <tr key={km}>
                                <td>{km} km</td>
                                <td>{money(s.low, symbol)} – {money(s.high, symbol)}</td>
                                <td className="dp-use">{money(s.mid, symbol)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    ) : <div className="gp-note">Fix the values above to see a preview.</div>}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="gp-bar">
            <span className="gp-bar-text">
              {problem ? <span className="gp-error"><AlertCircle size={13} /> {problem}</span> : changed ? "Unsaved changes" : "Hosts see changes within about 10 minutes of saving."}
            </span>
            <div className="gp-bar-actions">
              <Button size="sm" variant="ghost" icon={RotateCcw} disabled={!isSuperAdmin} onClick={() => setForm(toForm(DEFAULTS))}>Defaults</Button>
              <Button size="sm" variant="ghost" disabled={!changed || saving} onClick={() => setForm(saved)}>Discard</Button>
              <Button size="sm" icon={Save} disabled={!isSuperAdmin || !changed || !!problem || saving} loading={saving} onClick={save}>Save</Button>
            </div>
          </div>
        </>
      )}
    </AdminLayout>
  );
}
