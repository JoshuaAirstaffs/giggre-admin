// One AI photo for a generated gig, made from its title and description
// (Google Gemini image model, "Nano Banana"). Bulk Open Gigs makes one per gig
// after Generate ("Generating image 3/100…"); the photo then posts with the gig
// like a hand-added one (shrunk, stored under the host, see lib/gigPhotos.ts).
//
//   POST { title, description, skill? }, Authorization: Bearer <admin ID token>
//     → { mimeType, data } (base64 image)
//
// Needs GEMINI_API_KEY (server only). GEMINI_IMAGE_MODEL picks the model
// (default gemini-2.5-flash-image; gemini-3-pro-image = Nano Banana Pro, dearer).
// Host names and addresses are never sent: only the job.

import { NextRequest, NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase-admin";

export const maxDuration = 60;

const MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";

async function authorize(req: NextRequest) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  const decoded = await adminAuth.verifyIdToken(authHeader.split("Bearer ")[1]).catch(() => null);
  if (!decoded) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  const admin = (await adminDb.doc(`admins/${decoded.uid}`).get()).data();
  const allowed =
    admin && admin.isActive !== false && admin.isPending !== true &&
    (admin.role === "super_admin" || (Array.isArray(admin.permissions) && admin.permissions.includes("bulk-gigs")));
  return allowed ? null : NextResponse.json({ error: "Forbidden" }, { status: 403 });
}

const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export async function POST(req: NextRequest) {
  const denied = await authorize(req);
  if (denied) return denied;
  const key = process.env.GEMINI_API_KEY;
  if (!key) return NextResponse.json({ error: "AI photos are off: GEMINI_API_KEY is not set on the server." }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const title = clip(body?.title, 200);
  const description = clip(body?.description, 600);
  const skill = clip(body?.skill, 80);
  if (!title) return NextResponse.json({ error: "No title." }, { status: 400 });

  const prompt = [
    "A realistic, natural-looking photo for a gig / job listing in a marketplace app.",
    `Job: ${title}.`,
    description && `Details: ${description}`,
    skill && `Kind of work: ${skill}.`,
    "Show the work being done or the place/things involved, like a real phone photo taken on the job.",
    "No text, no captions, no logos, no watermarks, no brand names. Square framing.",
  ].filter(Boolean).join("\n");

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"] } }),
  }).catch((e) => ({ ok: false, status: 502, json: async () => ({ error: { message: String(e?.message ?? e) } }) }) as unknown as Response);

  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message ?? `HTTP ${res.status}`;
    return NextResponse.json({ error: `The image model refused: ${String(msg).slice(0, 200)}` }, { status: res.status === 429 ? 429 : 502 });
  }
  const part = (data?.candidates?.[0]?.content?.parts ?? []).find((p: any) => p?.inlineData?.data);
  if (!part) return NextResponse.json({ error: "The image model gave no picture for this gig." }, { status: 502 });
  return NextResponse.json({ mimeType: part.inlineData.mimeType || "image/png", data: part.inlineData.data });
}
