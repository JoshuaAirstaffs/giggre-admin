// Time zones an admin can schedule a notification in (Notifications page).
// A schedule's date and time are a wall-clock time in one of these zones; the
// same conversion runs in giggre_app functions/src/announcements.ts for
// repeats, so "every day at 9:00 AM US Eastern" stays 9:00 AM across
// daylight-saving changes.

export const ZONES = [
  { id: "Asia/Manila", label: "PH time", short: "PH" },
  { id: "America/New_York", label: "US Eastern", short: "US Eastern" },
  { id: "America/Chicago", label: "US Central", short: "US Central" },
  { id: "America/Denver", label: "US Mountain", short: "US Mountain" },
  { id: "America/Los_Angeles", label: "US Pacific", short: "US Pacific" },
] as const;

export type ZoneId = (typeof ZONES)[number]["id"];
export const isZone = (v: unknown): v is ZoneId => ZONES.some((z) => z.id === v);
export const zoneLabel = (id: string) => ZONES.find((z) => z.id === id)?.label ?? id;

/** The wall-clock parts of an instant in a zone. */
function partsIn(d: Date, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute };
}

/** "yyyy-MM-ddTHH:mm" (what <input type="datetime-local"> uses) for an instant, in a zone. */
export function wallTimeIn(d: Date, tz: string): string {
  const p = partsIn(d, tz);
  const z = (n: number) => String(n).padStart(2, "0");
  return `${p.y}-${z(p.mo)}-${z(p.d)}T${z(p.h)}:${z(p.mi)}`;
}

/** The instant a wall-clock time ("yyyy-MM-ddTHH:mm") happens in a zone. Invalid → Invalid Date. */
export function zonedToUtc(wall: string, tz: string): Date {
  const m = wall.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return new Date(NaN);
  const want = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = want;
  // Shift by the zone's offset at that moment; twice settles DST edges.
  for (let i = 0; i < 2; i++) {
    const p = partsIn(new Date(t), tz);
    t += want - Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
  }
  return new Date(t);
}

/** e.g. "Dec 5, 2026, 9:00 AM" in a zone. */
export const formatIn = (d: Date, tz: string) =>
  d.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
