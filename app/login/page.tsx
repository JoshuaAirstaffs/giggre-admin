"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { signInWithEmailAndPassword, signInWithPopup } from "firebase/auth";
import { auth, googleProvider } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import Image from "next/image";
import ThemeToggle from "@/components/ui/ThemeToggle";
import { markFreshLogin, clearFreshLogin } from "@/components/ui/WelcomeSummary";
import GigNetwork from "./GigNetwork";


const Spinner = () => (
  <svg className="spin" width="16" height="16" fill="none" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" opacity="0.25" />
    <path fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" opacity="0.75" />
  </svg>
);

export default function LoginPage() {
  const router = useRouter();

  const { user, loading: authLoading, signInProblem } = useAuth();

  useEffect(() => {
    if (!authLoading && user) {
      router.replace("/dashboard");
    }
  }, [user, authLoading, router]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [pending, setPending] = useState<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  /** Gigs "booked" by hovering the background (just for fun). */
  const [score, setScore] = useState(0);

  // Total requests waiting for review (no details — this is before sign-in)
  useEffect(() => {
    fetch("/api/login-summary")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setPending(typeof d?.pending === "number" ? d.pending : null))
      .catch(() => {});
  }, []);

  const fail = (msg: string) => { setError(msg); setShake((n) => n + 1); };

  // ── Email/password login ───────────────────────────────────────────────────
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      // Set before signing in: the redirect to /dashboard can fire first
      markFreshLogin();
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err: any) {
      clearFreshLogin();
      let msg = "Something went wrong. Please try again.";
      switch (err.code) {
        case "auth/user-not-found":
        case "auth/wrong-password":
        case "auth/invalid-credential": msg = "Invalid email or password."; break;
        case "auth/too-many-requests":  msg = "Too many attempts. Please try again later."; break;
        case "auth/invalid-email":      msg = "Please enter a valid email address."; break;
        default: msg = err.message || msg;
      }
      fail(msg);
    } finally {
      setLoading(false);
    }
  };

  // ── Google OAuth login ─────────────────────────────────────────────────────
  const handleGoogleLogin = async () => {
    setError("");
    setGoogleLoading(true);
    try {
      markFreshLogin();
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      clearFreshLogin();
      if (err.code === "auth/popup-closed-by-user") return;
      if (err.code === "auth/popup-blocked") {
        fail("Popup was blocked. Please allow popups for this site.");
      } else {
        fail("Sign-in failed. Your account may not be authorized.");
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const isAnyLoading = loading || googleLoading;
  const shownError = error || signInProblem;

  // The card's border lights up where the cursor is.
  const onCardMove = (e: React.PointerEvent) => {
    const el = cardRef.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - b.left}px`);
    el.style.setProperty("--my", `${e.clientY - b.top}px`);
  };
  const onKey = (e: React.KeyboardEvent) => setCapsLock(e.getModifierState?.("CapsLock") ?? false);

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&family=DM+Sans:wght@400;500;600;700&display=swap');

        /* One full page: the live network fills the background, content floats on top. */
        .lg { position: relative; min-height: 100vh; width: 100%; overflow: hidden; font-family: 'DM Sans', sans-serif;
          background:
            radial-gradient(1100px 700px at 10% 0%, var(--blue-dim), transparent 60%),
            radial-gradient(900px 600px at 95% 100%, var(--orange-dim), transparent 60%),
            var(--bg-base); }
        .lg-bg { position: fixed; inset: 0; z-index: 0; }
        /* Soft spotlight behind the form so it reads over the network */
        .lg-bg::after { content: ""; position: absolute; inset: 0; pointer-events: none;
          background: radial-gradient(520px 480px at 50% 55%, color-mix(in srgb, var(--bg-base) 80%, transparent), transparent 75%); }

        .lg-top { position: fixed; top: 24px; left: 28px; z-index: 2; display: flex; align-items: center; gap: 12px; }
        .lg-logo { width: 120px; height: auto; filter: drop-shadow(0 4px 18px rgba(59,130,246,0.25)); }
        .lg-badge { display: inline-flex; align-items: center; gap: 8px; padding: 4px 12px; border-radius: 999px;
          font-family: 'Space Mono', monospace; font-size: 10.5px; letter-spacing: 2px; text-transform: uppercase;
          color: var(--blue); background: color-mix(in srgb, var(--bg-surface) 70%, transparent); backdrop-filter: blur(6px);
          border: 1px solid color-mix(in srgb, var(--blue) 30%, transparent); }
        .lg-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--green); box-shadow: 0 0 0 0 var(--green); animation: lg-ping 2s infinite; flex-shrink: 0; }
        @keyframes lg-ping { 70% { box-shadow: 0 0 0 6px transparent; } 100% { box-shadow: 0 0 0 0 transparent; } }

        /* Score for the hover game (top right) */
        .lg-score { position: fixed; top: 24px; right: 24px; z-index: 2; display: inline-flex; align-items: center; gap: 7px;
          padding: 7px 14px; border-radius: 999px; font-size: 13px; color: var(--text-secondary);
          background: color-mix(in srgb, var(--bg-surface) 80%, transparent); backdrop-filter: blur(8px);
          border: 1px solid color-mix(in srgb, var(--green) 40%, transparent); box-shadow: 0 8px 24px -12px var(--green);
          animation: lg-bump .45s cubic-bezier(.3,1.6,.5,1) both; }
        .lg-score b { color: var(--green); font-size: 15px; font-variant-numeric: tabular-nums; }
        .lg-score.big { border-color: #FACC15; box-shadow: 0 8px 30px -8px #FACC15; }
        .lg-score.big b { color: #EAB308; }
        .lg-score-tag { margin-left: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; color: #422006; background: #FACC15; }
        @keyframes lg-bump { 0% { transform: scale(.7); opacity: 0; } 60% { transform: scale(1.12); opacity: 1; } 100% { transform: scale(1); } }

        .lg-center { position: relative; z-index: 1; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
          padding: 96px 20px 56px; pointer-events: none; }
        .lg-center > * { pointer-events: auto; }


        .lg-wrap { width: 100%; max-width: 420px; animation: lg-rise .6s cubic-bezier(.2,.8,.2,1) .08s both; }
        @keyframes lg-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }

        .lg-pending { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; padding: 11px 14px; font-size: 13px; color: var(--text-primary);
          background: color-mix(in srgb, var(--bg-surface) 75%, var(--blue-dim)); backdrop-filter: blur(8px);
          border: 1px solid color-mix(in srgb, var(--blue) 45%, transparent); border-radius: 12px; animation: lg-rise .4s ease-out both; }
        .lg-pending strong { color: var(--blue); }
        .lg-pending .lg-dot { background: var(--blue); box-shadow: 0 0 0 0 var(--blue); }

        .lg-card { position: relative; padding: 30px; border-radius: 22px; isolation: isolate;
          background: color-mix(in srgb, var(--bg-surface) 88%, transparent); backdrop-filter: blur(14px);
          border: 1px solid var(--border); box-shadow: 0 30px 80px -30px rgba(0,0,0,.55); }
        /* Border glow that follows the cursor */
        .lg-card::before { content: ""; position: absolute; inset: -1px; border-radius: inherit; padding: 1px; z-index: -1; pointer-events: none;
          background: radial-gradient(260px circle at var(--mx, 50%) var(--my, 0%), color-mix(in srgb, var(--blue) 85%, transparent), color-mix(in srgb, var(--orange) 50%, transparent) 40%, transparent 70%);
          -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude;
          opacity: 0; transition: opacity .3s; }
        .lg-card:hover::before, .lg-card:focus-within::before { opacity: 1; }
        .lg-card.shake { animation: lg-shake .42s cubic-bezier(.36,.07,.19,.97); }
        @keyframes lg-shake { 15%,85% { transform: translateX(-2px); } 30%,70% { transform: translateX(5px); } 45%,55% { transform: translateX(-7px); } }

        .lg-head { margin-bottom: 20px; }
        .lg-head h2 { font-size: 22px; font-weight: 700; letter-spacing: -0.4px; color: var(--text-primary); margin: 0 0 4px; }
        .lg-head p { font-size: 13.5px; color: var(--text-secondary); margin: 0; }
        .lg-wave { display: inline-block; transform-origin: 70% 70%; animation: lg-wave 2.4s ease-in-out 0.6s 2; }
        @keyframes lg-wave { 0%,60%,100% { transform: rotate(0); } 10%,30% { transform: rotate(14deg); } 20% { transform: rotate(-8deg); } 40% { transform: rotate(-4deg); } 50% { transform: rotate(10deg); } }

        .lg-fields { display: flex; flex-direction: column; gap: 16px; }
        .lg-err { display: flex; gap: 10px; align-items: flex-start; padding: 11px 13px; border-radius: 10px; font-size: 13px;
          color: var(--red); background: var(--red-dim); border: 1px solid color-mix(in srgb, var(--red) 30%, transparent); animation: lg-rise .25s ease-out both; }
        .lg-err svg { flex-shrink: 0; margin-top: 1px; }

        .lg-google { width: 100%; padding: 12px; display: flex; align-items: center; justify-content: center; gap: 10px; border-radius: 12px;
          background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border); font: 600 14px 'DM Sans', sans-serif; cursor: pointer;
          transition: transform .15s, border-color .2s, box-shadow .2s, background .2s; }
        .lg-google:hover:not(:disabled) { transform: translateY(-1px); background: var(--bg-hover); border-color: color-mix(in srgb, var(--blue) 40%, transparent); box-shadow: 0 8px 20px -10px rgba(0,0,0,.35); }
        .lg-google:active:not(:disabled) { transform: translateY(0); }
        .lg-google:disabled { opacity: .55; cursor: not-allowed; }
        .lg-or { display: flex; align-items: center; gap: 12px; font-size: 12px; color: var(--text-muted); }
        .lg-or::before, .lg-or::after { content: ""; flex: 1; height: 1px; background: var(--border); }

        /* Floating-label inputs */
        .lg-field { position: relative; }
        .lg-field input { width: 100%; height: 58px; padding: 24px 44px 8px 42px; border-radius: 12px; outline: none;
          background: var(--bg-elevated); border: 1px solid var(--border); color: var(--text-primary); font: 500 14.5px 'DM Sans', sans-serif;
          transition: border-color .2s, box-shadow .2s, background .2s; }
        .lg-field input:hover:not(:disabled) { border-color: color-mix(in srgb, var(--blue) 35%, var(--border)); }
        .lg-field input:focus { border-color: var(--blue); box-shadow: 0 0 0 4px var(--blue-dim); background: var(--bg-surface); }
        .lg-field input:disabled { opacity: .55; cursor: not-allowed; }
        .lg-field label { position: absolute; left: 42px; top: 50%; transform: translateY(-50%); font-size: 14px; color: var(--text-muted);
          pointer-events: none; transition: top .18s, font-size .18s, color .18s, transform .18s; }
        .lg-field input:focus + label, .lg-field input:not(:placeholder-shown) + label { top: 10px; transform: none; font-size: 11px; font-weight: 600; letter-spacing: .4px; color: var(--text-secondary); }
        .lg-field input:focus + label { color: var(--blue); }
        .lg-field .lg-ic { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: var(--text-muted); display: flex; transition: color .2s; pointer-events: none; }
        .lg-field input:focus ~ .lg-ic { color: var(--blue); }
        .lg-eye { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); width: 32px; height: 32px; display: grid; place-items: center;
          border-radius: 8px; border: none; background: transparent; color: var(--text-muted); cursor: pointer; transition: color .2s, background .2s; }
        .lg-eye:hover { color: var(--text-primary); background: var(--bg-hover); }
        .lg-caps { display: flex; align-items: center; gap: 6px; margin-top: 7px; font-size: 12px; color: var(--amber); animation: lg-rise .2s ease-out both; }

        .lg-submit { position: relative; overflow: hidden; width: 100%; padding: 14px; border: none; border-radius: 12px; cursor: pointer;
          display: flex; align-items: center; justify-content: center; gap: 8px; font: 700 14.5px 'DM Sans', sans-serif; color: #fff;
          background: linear-gradient(135deg, var(--blue), color-mix(in srgb, var(--blue) 70%, var(--purple)));
          box-shadow: 0 10px 28px -12px var(--blue); transition: transform .15s, box-shadow .2s, filter .2s; }
        .lg-submit:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 14px 32px -10px var(--blue); filter: brightness(1.06); }
        .lg-submit:active:not(:disabled) { transform: translateY(0) scale(.99); }
        .lg-submit:disabled { opacity: .7; cursor: not-allowed; }
        .lg-submit .lg-arrow { transition: transform .2s; }
        .lg-submit:hover:not(:disabled) .lg-arrow { transform: translateX(3px); }
        .lg-submit.busy::after { content: ""; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 20%, rgba(255,255,255,.28) 50%, transparent 80%);
          transform: translateX(-100%); animation: lg-shimmer 1.1s infinite; }
        @keyframes lg-shimmer { to { transform: translateX(100%); } }

        .lg-foot { text-align: center; font-size: 11.5px; color: var(--text-muted); margin-top: 20px; }
        .lg-theme { position: fixed; right: 18px; bottom: 18px; z-index: 3; padding: 10px; border-radius: 999px;
          background: var(--bg-surface); border: 1px solid var(--border); box-shadow: 0 8px 24px -8px rgba(0,0,0,.4); transition: transform .2s; }
        .lg-theme:hover { transform: scale(1.06) rotate(-6deg); }
        .spin { animation: spin .8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }

        @media (max-width: 640px) {
          .lg-score { top: auto; bottom: 18px; right: auto; left: 50%; translate: -50% 0; }
          .lg-top { position: absolute; left: 0; right: 0; top: 22px; justify-content: center; }
          .lg-center { justify-content: flex-start; padding: 96px 16px 80px; }
          .lg-card { padding: 24px 20px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .lg *, .lg *::before, .lg *::after { animation: none !important; transition: none !important; }
        }
      `}</style>

      <div className="lg">
        <div className="lg-bg"><GigNetwork onMatch={() => setScore((n) => n + 1)} /></div>

        {score > 0 && (
          <div key={score} className={`lg-score${score % 10 === 0 ? " big" : ""}`} aria-live="polite">
            <span aria-hidden="true">{score % 10 === 0 ? "🏆" : "🎯"}</span>
            <b>{score}</b> {score === 1 ? "gig" : "gigs"} matched
            {score % 10 === 0 && <span className="lg-score-tag">Gig master!</span>}
          </div>
        )}

        <div className="lg-top">
          <Image className="lg-logo" src="/images/logo.png" alt="Giggre" width={120} height={40} priority />
          <span className="lg-badge"><span className="lg-dot" />Admin Console</span>
        </div>

        <main className="lg-center">
          <div className="lg-wrap" data-network-off>
            {pending != null && pending > 0 && (
              <div className="lg-pending" role="status">
                <span className="lg-dot" />
                <span>
                  <strong>{pending} new {pending === 1 ? "request is" : "requests are"}</strong> waiting for review. Sign in to see {pending === 1 ? "it" : "them"}.
                </span>
              </div>
            )}

            <div
              ref={cardRef}
              key={shake}
              className={`lg-card${shake ? " shake" : ""}`}
              onPointerMove={onCardMove}
            >
              <div className="lg-head">
                <h2>Welcome back <span className="lg-wave" aria-hidden="true">👋</span></h2>
                <p>Sign in to your admin account</p>
              </div>
              <div className="lg-fields">
                {shownError && (
                  <div className="lg-err" role="alert">
                    <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                    </svg>
                    {shownError}
                  </div>
                )}

                <button type="button" className="lg-google" onClick={handleGoogleLogin} disabled={isAnyLoading}>
                  {googleLoading ? <Spinner /> : (
                    /* Official Google "G" logo SVG — required by Google's brand guidelines */
                    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
                    </svg>
                  )}
                  {googleLoading ? "Signing in…" : "Continue with Google"}
                </button>

                <div className="lg-or">or sign in with email</div>

                {/* The fields are inside the form, so Enter signs in. */}
                <form onSubmit={handleLogin} className="lg-fields">
                  <div className="lg-field">
                    <input id="lg-email" type="email" required autoComplete="username" value={email}
                      onChange={(e) => setEmail(e.target.value)} placeholder=" " disabled={isAnyLoading} />
                    <label htmlFor="lg-email">Email address</label>
                    <span className="lg-ic">
                      <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                    </span>
                  </div>

                  <div>
                    <div className="lg-field">
                      <input id="lg-password" type={showPassword ? "text" : "password"} required autoComplete="current-password"
                        value={password} onChange={(e) => setPassword(e.target.value)} onKeyUp={onKey} onKeyDown={onKey}
                        onBlur={() => setCapsLock(false)} placeholder=" " disabled={isAnyLoading} />
                      <label htmlFor="lg-password">Password</label>
                      <span className="lg-ic">
                        <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
                      </span>
                      <button type="button" className="lg-eye" onClick={() => setShowPassword((v) => !v)} disabled={isAnyLoading}
                        aria-label={showPassword ? "Hide password" : "Show password"}>
                        {showPassword ? (
                          <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" /></svg>
                        ) : (
                          <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                        )}
                      </button>
                    </div>
                    {capsLock && (
                      <div className="lg-caps" role="status">
                        <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" /></svg>
                        Caps Lock is on
                      </div>
                    )}
                  </div>

                  <button type="submit" className={`lg-submit${loading ? " busy" : ""}`} disabled={isAnyLoading}>
                    {loading ? <><Spinner />Signing in…</> : (
                      <>Sign in<svg className="lg-arrow" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14m-6-6l6 6-6 6" /></svg></>
                    )}
                  </button>
                </form>
              </div>
            </div>

            <p className="lg-foot">© {new Date().getFullYear()} Giggre · Admins only</p>
          </div>
        </main>

        <div className="lg-theme"><ThemeToggle /></div>
      </div>
    </>
  );
}
