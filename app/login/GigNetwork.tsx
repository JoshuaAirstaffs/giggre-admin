"use client";

// Login page background: a live "gig network", and a tiny game.
//
//  • Blue dots (workers) drift; orange pins (gigs) glow; lines link the ones
//    close to each other. Now and then a worker and a gig "match" on their own.
//  • Hover: the cursor pulls nearby workers in and draws light lines to them;
//    moving fast leaves a sparkle trail.
//  • Hover a gig pin to "book" it: nearby workers race to it, it bursts into
//    confetti with a "Booked!" label, pops away, and a new gig pops in
//    somewhere else. Each one calls onMatch (the page keeps the score).
//
// Colours come from the theme tokens (--blue, --orange, --green, --purple), so
// it follows light / dark mode. With "reduce motion" on, it draws one still frame.

import { useEffect, useRef } from "react";

type Node = {
  x: number; y: number; vx: number; vy: number; r: number; gig: boolean; phase: number;
  hot: number;             // 0..1, how close the cursor is (eased)
  // Gigs only:
  state: "live" | "booked" | "gone";
  scale: number;           // drawn size (pops in / out)
  since: number;           // when the state began (ms)
  burst: boolean;          // confetti done for this booking
};
type Match = { a: Node; b: Node; t: number; user: boolean };
type Ripple = { x: number; y: number; t: number; color: "blue" | "orange" };
type Bit = { x: number; y: number; vx: number; vy: number; life: number; size: number; color: string; spin: number; rot: number; square: boolean };
type Label = { x: number; y: number; t: number; text: string };

const LINK = 130;      // px: link nodes closer than this
const PULL = 170;      // px: cursor pull radius
const HOVER_GIG = 28;  // px: how close the cursor must be to "hover" a gig pin
const LABELS = ["Booked!", "Hired!", "Matched!", "+1 gig", "Nice!", "On it!"];

export default function GigNetwork({ onMatch }: { onMatch?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const onMatchRef = useRef(onMatch);
  onMatchRef.current = onMatch;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, dpr = 1, raf = 0, last = performance.now();
    let nodes: Node[] = [];
    let matches: Match[] = [];
    const ripples: Ripple[] = [];
    const bits: Bit[] = [];
    const labels: Label[] = [];
    const mouse = { x: -9999, y: -9999, on: false, px: -9999, py: -9999 };
    const col = { blue: "#3B82F6", orange: "#F97316", green: "#10B981", purple: "#8B5CF6" };

    const readColors = () => {
      const s = getComputedStyle(document.documentElement);
      const get = (k: string, d: string) => s.getPropertyValue(k).trim() || d;
      col.blue = get("--blue", col.blue); col.orange = get("--orange", col.orange);
      col.green = get("--green", col.green); col.purple = get("--purple", col.purple);
    };
    const rgba = (hex: string, a: number) => {
      const m = hex.replace("#", "");
      const n = parseInt(m.length === 3 ? m.split("").map((c) => c + c).join("") : m, 16);
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
    };
    const rand = (a: number, b: number) => a + Math.random() * (b - a);

    const newNode = (gig: boolean): Node => ({
      x: Math.random() * w, y: Math.random() * h,
      vx: rand(-0.5, 0.5) * (gig ? 0.16 : 0.56), vy: rand(-0.5, 0.5) * (gig ? 0.16 : 0.56),
      r: gig ? 3.4 : 1.6 + Math.random() * 1.2, gig, phase: Math.random() * Math.PI * 2,
      hot: 0, state: "live", scale: 1, since: 0, burst: false,
    });

    const seed = () => {
      const count = Math.round(Math.min(90, Math.max(28, (w * h) / 14000)));
      nodes = Array.from({ length: count }, (_, i) => newNode(i % 6 === 0));
      matches = [];
    };

    const resize = () => {
      const box = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = box.width; h = box.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
    };

    /** Confetti + label + score, once per booking. */
    const celebrate = (g: Node) => {
      if (g.burst) return;
      g.burst = true;
      const palette = [col.orange, col.blue, col.green, col.purple, "#FACC15"];
      for (let i = 0; i < 26; i++) {
        const a = rand(0, Math.PI * 2), sp = rand(1.4, 4.2);
        bits.push({ x: g.x, y: g.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1.6, life: 1, size: rand(2.5, 5),
          color: palette[i % palette.length], spin: rand(-0.3, 0.3), rot: rand(0, Math.PI), square: Math.random() < 0.6 });
      }
      ripples.push({ x: g.x, y: g.y, t: 0, color: "orange" });
      labels.push({ x: g.x, y: g.y - 14, t: 0, text: LABELS[Math.floor(Math.random() * LABELS.length)] });
      onMatchRef.current?.();
    };

    /** Book a gig: nearby workers race to it, then it celebrates and pops away. */
    const book = (g: Node, now: number) => {
      g.state = "booked"; g.since = now; g.burst = false;
      const workers = nodes.filter((o) => !o.gig && Math.hypot(o.x - g.x, o.y - g.y) < LINK * 1.4)
        .sort((a, b) => Math.hypot(a.x - g.x, a.y - g.y) - Math.hypot(b.x - g.x, b.y - g.y)).slice(0, 4);
      if (!workers.length) celebrate(g);
      for (const o of workers) matches.push({ a: o, b: g, t: 0, user: true });
    };

    const draw = (now: number) => {
      const dt = Math.min(48, now - last) / 16.7;
      last = now;
      // Hidden (zero size): nothing to draw.
      if (w < 2 || h < 2) { if (!still) raf = requestAnimationFrame(draw); return; }
      ctx.clearRect(0, 0, w, h);

      // Move
      for (const n of nodes) {
        if (still) break;
        if (mouse.on && !n.gig) {
          const dx = mouse.x - n.x, dy = mouse.y - n.y, d = Math.hypot(dx, dy);
          if (d < PULL && d > 1) { n.vx += (dx / d) * 0.012 * dt; n.vy += (dy / d) * 0.012 * dt; }
        }
        const sp = Math.hypot(n.vx, n.vy), max = n.gig ? 0.15 : 0.7;
        if (sp > max) { n.vx *= max / sp; n.vy *= max / sp; }
        n.x += n.vx * dt; n.y += n.vy * dt;
        if (n.x < -10) n.x = w + 10; else if (n.x > w + 10) n.x = -10;
        if (n.y < -10) n.y = h + 10; else if (n.y > h + 10) n.y = -10;

        // Gig life: booked → pops away → comes back somewhere else
        if (n.gig) {
          const age = now - n.since;
          if (n.state === "booked" && n.burst && age > 900) { n.state = "gone"; n.since = now; }
          else if (n.state === "booked" && age > 2600) celebrate(n); // workers never arrived
          else if (n.state === "gone" && age > 1400) {
            let x = 0, y = 0;
            for (let k = 0; k < 8; k++) { x = rand(30, w - 30); y = rand(30, h - 30); if (!mouse.on || Math.hypot(x - mouse.x, y - mouse.y) > 220) break; }
            n.x = x; n.y = y; n.state = "live"; n.since = now; n.scale = 0;
          }
          const target = n.state === "gone" ? 0 : n.state === "booked" ? 1.5 : 1;
          n.scale += (target - n.scale) * Math.min(1, 0.12 * dt);
        }
      }

      // Links
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i], b = nodes[j];
          if ((a.gig && a.state === "gone") || (b.gig && b.state === "gone")) continue;
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d > LINK) continue;
          const k = 1 - d / LINK;
          const toGig = a.gig !== b.gig;
          ctx.strokeStyle = toGig ? rgba(col.orange, k * 0.35) : rgba(col.blue, k * 0.22);
          ctx.lineWidth = toGig ? 1 : 0.7;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          // A match now and then on its own
          const g = a.gig ? a : b;
          if (!still && toGig && g.state === "live" && matches.length < 3 && Math.random() < 0.0009 * dt)
            matches.push({ a: a.gig ? b : a, b: g, t: 0, user: false });
        }
      }

      // Hover: lines from the cursor to nearby dots (they brighten); a hovered gig gets booked.
      for (const n of nodes) {
        const d = mouse.on ? Math.hypot(mouse.x - n.x, mouse.y - n.y) : Infinity;
        const near = d < PULL && !(n.gig && n.state === "gone") ? 1 - d / PULL : 0;
        n.hot += (near - n.hot) * Math.min(1, 0.15 * dt);
        if (near > 0 && !still) {
          ctx.strokeStyle = n.gig ? rgba(col.orange, near * 0.55) : rgba(col.blue, near * 0.45);
          ctx.lineWidth = 0.8 + near;
          ctx.beginPath(); ctx.moveTo(mouse.x, mouse.y); ctx.lineTo(n.x, n.y); ctx.stroke();
        }
        if (n.gig && n.state === "live" && n.scale > 0.8 && d < HOVER_GIG && !still) book(n, now);
      }

      // Cursor halo
      if (mouse.on && !still) {
        const g = ctx.createRadialGradient(mouse.x, mouse.y, 0, mouse.x, mouse.y, PULL);
        g.addColorStop(0, rgba(col.blue, 0.10)); g.addColorStop(1, rgba(col.blue, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(mouse.x, mouse.y, PULL, 0, Math.PI * 2); ctx.fill();
      }

      // Matches: a pulse travels worker → gig (green when you booked it)
      matches = matches.filter((m) => {
        if (!m.user && Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y) > LINK * 1.3) return false;
        m.t += (m.user ? 0.028 : 0.012) * dt;
        const p = Math.min(1, m.t);
        const x = m.a.x + (m.b.x - m.a.x) * p, y = m.a.y + (m.b.y - m.a.y) * p;
        const c = m.user ? col.green : col.orange;
        ctx.strokeStyle = rgba(c, 0.8 * (1 - Math.max(0, m.t - 1) * 3));
        ctx.lineWidth = m.user ? 2 : 1.4;
        ctx.beginPath(); ctx.moveTo(m.a.x, m.a.y); ctx.lineTo(x, y); ctx.stroke();
        ctx.fillStyle = rgba(c, 0.95);
        ctx.beginPath(); ctx.arc(x, y, m.user ? 3 : 2.4, 0, Math.PI * 2); ctx.fill();
        if (m.t >= 1) {
          if (m.user) celebrate(m.b);
          else {
            const k = m.t - 1;
            ctx.strokeStyle = rgba(col.orange, 0.6 * (1 - k));
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(m.b.x, m.b.y, 4 + k * 26, 0, Math.PI * 2); ctx.stroke();
          }
        }
        return m.t < (m.user ? 1.3 : 2);
      });

      // Ripples
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i];
        r.t += 0.022 * dt;
        ctx.strokeStyle = rgba(r.color === "orange" ? col.orange : col.blue, 0.6 * (1 - r.t));
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(r.x, r.y, 6 + r.t * 90, 0, Math.PI * 2); ctx.stroke();
        if (r.t >= 1) ripples.splice(i, 1);
      }

      // Nodes
      for (const n of nodes) {
        if (n.gig) {
          if (n.scale < 0.02) continue;
          const glow = 0.5 + 0.5 * Math.sin(now / 900 + n.phase);
          const s = n.scale;
          const booked = n.state === "booked";
          ctx.fillStyle = rgba(booked ? col.green : col.orange, 0.14 + glow * 0.12 + n.hot * 0.15);
          ctx.beginPath(); ctx.arc(n.x, n.y, (n.r + 6 + glow * 3 + n.hot * 7) * s, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = booked ? col.green : col.orange;
          ctx.beginPath(); ctx.arc(n.x, n.y, n.r * s * (1 + n.hot * 0.4), 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.fillStyle = rgba(col.blue, 0.85 + n.hot * 0.15);
          ctx.beginPath(); ctx.arc(n.x, n.y, n.r * (1 + n.hot * 0.8), 0, Math.PI * 2); ctx.fill();
        }
      }

      // Confetti and sparkles
      for (let i = bits.length - 1; i >= 0; i--) {
        const b = bits[i];
        b.vy += (b.square ? 0.08 : 0.02) * dt; b.vx *= 0.985; b.vy *= 0.985;
        b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.spin * dt;
        b.life -= (b.square ? 0.012 : 0.03) * dt;
        if (b.life <= 0) { bits.splice(i, 1); continue; }
        ctx.save();
        ctx.globalAlpha = Math.min(1, b.life * 1.4);
        ctx.fillStyle = b.color;
        ctx.translate(b.x, b.y); ctx.rotate(b.rot);
        if (b.square) ctx.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2);
        else { ctx.beginPath(); ctx.arc(0, 0, b.size / 2, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      }

      // Floating labels ("Booked!")
      ctx.textAlign = "center";
      ctx.font = "700 13px 'DM Sans', system-ui, sans-serif";
      for (let i = labels.length - 1; i >= 0; i--) {
        const l = labels[i];
        l.t += 0.016 * dt;
        if (l.t >= 1) { labels.splice(i, 1); continue; }
        const y = l.y - l.t * 34;
        const a = l.t < 0.15 ? l.t / 0.15 : 1 - Math.max(0, (l.t - 0.6) / 0.4);
        const pop = 0.8 + Math.min(1, l.t * 6) * 0.2;
        ctx.save();
        ctx.translate(l.x, y); ctx.scale(pop, pop);
        const tw = ctx.measureText(l.text).width + 16;
        ctx.fillStyle = rgba(col.green, 0.95 * a);
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(-tw / 2, -12, tw, 22, 11); else ctx.rect(-tw / 2, -12, tw, 22);
        ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${a})`;
        ctx.fillText(l.text, 0, 4);
        ctx.restore();
      }

      if (!still) raf = requestAnimationFrame(draw);
    };

    const onMove = (e: PointerEvent) => {
      const b = canvas.getBoundingClientRect();
      mouse.px = mouse.x; mouse.py = mouse.y;
      mouse.x = e.clientX - b.left; mouse.y = e.clientY - b.top;
      // Over the sign-in form ([data-network-off]): leave the network calm.
      const overForm = !!(e.target as Element | null)?.closest?.("[data-network-off]");
      const wasOn = mouse.on;
      mouse.on = !overForm && mouse.x >= 0 && mouse.y >= 0 && mouse.x <= b.width && mouse.y <= b.height;
      // Moving fast leaves a sparkle trail.
      if (mouse.on && wasOn && !still) {
        const speed = Math.hypot(mouse.x - mouse.px, mouse.y - mouse.py);
        if (speed > 14 && speed < 400) {
          for (let i = 0; i < Math.min(3, speed / 14); i++) {
            bits.push({ x: mouse.x + rand(-4, 4), y: mouse.y + rand(-4, 4), vx: rand(-0.6, 0.6), vy: rand(-0.8, 0.2), life: 1,
              size: rand(2, 4), color: Math.random() < 0.7 ? col.blue : col.orange, spin: 0, rot: 0, square: false });
          }
        }
      }
    };
    const onLeave = () => { mouse.on = false; };
    const onVisible = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden && !still) { last = performance.now(); raf = requestAnimationFrame(draw); }
    };

    readColors();
    resize();
    const ro = new ResizeObserver(() => { resize(); if (still) draw(performance.now()); });
    ro.observe(canvas);
    // Theme switch (data-theme on <html>): re-read the colours.
    const mo = new MutationObserver(() => { readColors(); if (still) draw(performance.now()); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    window.addEventListener("pointermove", onMove);
    document.addEventListener("pointerleave", onLeave);
    document.addEventListener("visibilitychange", onVisible);
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect(); mo.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block" }} />;
}
