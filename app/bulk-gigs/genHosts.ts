// Shared by Generate gigs and the gig simulations (moved out of
// GenerateGigs.tsx unchanged): the chosen hosts as the generator takes them,
// and a generated gig as a Bulk Open Gigs row.

import type { BulkGigRow } from "@/lib/bulkGigs";
import { takenKey, type GenGig, type GenHost } from "@/lib/genGigs";
import type { HostGigsResult } from "@/app/api/admin/bulk-gigs/host-gigs/route";

/** The chosen hosts, with their gig locations, currency and open gigs' titles. */
export function hostsFromFound(found: HostGigsResult | null): GenHost[] {
  return (found?.hosts ?? []).flatMap((h) => {
    if (!h.host) return [];
    const own = (found?.gigs ?? []).filter((g) => g.hostId === h.host!.id);
    const spots = new Map<string, { address: string; lat: number; lng: number }>();
    for (const g of own) if (g.lat != null && g.lng != null && g.address) spots.set(`${g.lat},${g.lng}`, { address: g.address, lat: g.lat, lng: g.lng });
    const php = own.filter((g) => g.currencyCode === "PHP").length;
    // The host's country: their profile, else where most of their gigs are.
    const tally = new Map<string, number>();
    for (const g of own) if (g.countryCode) tally.set(g.countryCode, (tally.get(g.countryCode) ?? 0) + 1);
    // …else by currency: PHP gigs are Philippine, USD gigs are in the US.
    const countryCode = h.host.countryCode || [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] || (!own.length || php * 2 >= own.length ? "PH" : "US");
    return [{
      id: h.host.id, email: h.host.email, name: h.host.name, countryCode,
      // Same rule as the server: Philippine gigs pay in PHP, others in USD.
      currencyCode: countryCode === "PH" ? "PHP" : "USD",
      spots: [...spots.values()],
      taken: new Set(own.map((g) => takenKey(g.title))),
      // Unverified: what one gig may still pay (no exchange rate → can't post at all).
      ...(h.unverified ? { maxPay: h.unverified.left[countryCode === "PH" ? "PHP" : "USD"] ?? 0 } : {}),
    }];
  });
}

export function toRow(g: GenGig): BulkGigRow {
  const pad = (n: number) => String(n).padStart(2, "0");
  const d = g.scheduledAt != null ? new Date(g.scheduledAt) : null;
  return {
    host: g.hostId, title: g.title, description: g.description, skill: g.skill, experience: g.experience,
    payType: g.payType, amount: String(g.amount), workers: String(g.workers), hours: String(g.hours),
    scheduledAt: d ? d.toISOString() : "",
    scheduleText: d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : "Flexible",
    address: g.address, lat: String(g.lat), lng: String(g.lng), pictures: "",
  };
}
