// App Update page: the version live on the App Store right now, so the page
// can stop an admin from requiring a version users can't download yet.
// (Google Play has no public version lookup; the page asks the admin to
// confirm Play themselves.) Server-side because Apple's lookup API doesn't
// allow browser (CORS) requests.

import { NextResponse } from "next/server";

const BUNDLE_ID = "com.giggre.mobile";

export async function GET() {
  try {
    // PH store first (our main market), then US; Apple can lag per country.
    for (const country of ["ph", "us"]) {
      const res = await fetch(`https://itunes.apple.com/lookup?bundleId=${BUNDLE_ID}&country=${country}`, { cache: "no-store" });
      if (!res.ok) continue;
      const data = await res.json();
      const r = data?.results?.[0];
      if (r?.version) {
        return NextResponse.json({ ok: true, ios: { version: String(r.version), url: String(r.trackViewUrl ?? ""), releasedAt: r.currentVersionReleaseDate ?? null, country } });
      }
    }
    return NextResponse.json({ ok: true, ios: null });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message ?? "Lookup failed." }, { status: 502 });
  }
}
