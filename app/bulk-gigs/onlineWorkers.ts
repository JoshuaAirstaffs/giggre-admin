"use client";

// Online app users for the Bulk Open Gigs map (read-only). Listens only while
// the map's "Online users" toggle is on, and only to users with
// isOnline == true (not the whole users collection, as the Live Map does).
// The location is read the same way as the Live Map page.

import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where, type Timestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";

export interface OnlineUser { id: string; name: string; email: string; lat: number; lng: number }

/** A GeoPoint (or anything with latitude / longitude) → lat/lng, as on the Live Map. */
function latLngOf(location: unknown): { lat: number; lng: number } | null {
  if (!location || typeof location !== "object") return null;
  const raw = "latitude" in location ? location : typeof (location as { toJSON?: unknown }).toJSON === "function" ? (location as { toJSON: () => unknown }).toJSON() : null;
  const lat = Number((raw as { latitude?: unknown } | null)?.latitude);
  const lng = Number((raw as { longitude?: unknown } | null)?.longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : null;
}

export function useOnlineUsers(enabled: boolean): { users: OnlineUser[]; error: string; loading: boolean } {
  const [users, setUsers] = useState<OnlineUser[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled) { setUsers([]); setError(""); setLoading(false); return; }
    setLoading(true);
    return onSnapshot(
      query(collection(db, "users"), where("isOnline", "==", true)),
      (snap) => {
        const now = Date.now();
        setUsers(snap.docs.flatMap((d) => {
          const u = d.data() as { name?: string; email?: string; role?: string; location?: unknown; isBanned?: boolean; isDeleted?: boolean; suspended_until?: Timestamp | null };
          // Gigworkers only: users in worker mode (role "worker"), the ones browsing gigs.
          if (u.role !== "worker") return [];
          if (u.isBanned || u.isDeleted) return [];
          if (u.suspended_until && typeof u.suspended_until.toMillis === "function" && u.suspended_until.toMillis() > now) return [];
          const at = latLngOf(u.location);
          return at ? [{ id: d.id, name: u.name ?? "", email: u.email ?? "", ...at }] : [];
        }));
        setError("");
        setLoading(false);
      },
      (err) => { setError(err.message); setLoading(false); },
    );
  }, [enabled]);

  return { users, error, loading };
}
