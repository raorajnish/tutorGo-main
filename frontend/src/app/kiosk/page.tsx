"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FaceCamera, FaceGuide, type FaceCameraHandle } from "@/components/face/FaceCamera";

const KEY = "tutorgo_kiosk_token";
const SCAN_INTERVAL_MS = 1100;

type ScanResult =
  | { status: "NO_FACE" | "UNKNOWN" | "MULTIPLE_FACES" | "INVALID_IMAGE" }
  | { status: "NO_LECTURE"; name?: string }
  | { status: "PAUSED"; message: string }
  | { status: "LOW_QUALITY"; hint?: string }
  | { status: "MARKED"; name: string; attendance: string; subject: string }
  | { status: "ALREADY"; name: string; attendance: string; subject: string }
  | { status: "FACULTY"; name: string; alreadyLogged: boolean }
  | { status: "CHALLENGE"; challenge: string; action: string; prompt: string }
  | { status: "PROMPT"; prompt: string }
  | { status: "LIVENESS_FAILED" | "CHALLENGE_EXPIRED"; hint?: string };

// Stage 2 of a scan: a short burst of stills while the person follows the on-screen instruction.
const CONFIRM_FRAMES = 18;
const CONFIRM_INTERVAL_MS = 90;
const CONFIRM_LEAD_IN_MS = 1500;

interface Info {
  name: string;
  instituteName: string;
  mode: string;
}

async function kioskFetch<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Device ${token}`);
  const res = await fetch(`/api/face/kiosk${path}`, { ...init, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const err = new Error(body?.error?.message ?? "Request failed") as Error & { code?: string };
    err.code = body?.error?.code;
    throw err;
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

/** Standalone scan screen for a wall/desk device. Not behind staff login —
 * it authenticates as a paired device. */
export default function KioskPage() {
  const [token, setToken] = useState<string | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    try {
      setToken(window.localStorage.getItem(KEY));
    } catch {}
    setBooting(false);
  }, []);

  const unpair = useCallback(() => {
    try {
      window.localStorage.removeItem(KEY);
    } catch {}
    setToken(null);
    setInfo(null);
  }, []);

  if (booting) return <div className="min-h-dvh bg-black" />;
  if (!token) {
    return (
      <Pair
        onPaired={(t, i) => {
          window.localStorage.setItem(KEY, t);
          setToken(t);
          setInfo(i);
        }}
      />
    );
  }
  return <Scanner token={token} info={info} setInfo={setInfo} onUnpaired={unpair} />;
}

function Pair({ onPaired }: { onPaired: (token: string, info: Info) => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/face/kiosk/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error?.message ?? "Could not pair.");
      onPaired(body.deviceToken, { name: body.name, instituteName: body.instituteName, mode: body.mode });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not pair.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-neutral-950 p-6 text-white">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-neutral-900 p-5 sm:p-6">
        <h1 className="text-xl font-semibold">Pair this device</h1>
        <p className="text-sm text-neutral-400">Enter the pairing code from Settings → Face attendance → Scan devices.</p>
        <input
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          maxLength={12}
          placeholder="ABCD2345"
          className="w-full rounded-xl bg-neutral-800 px-4 py-3 text-center font-mono text-2xl tracking-[0.3em] outline-none ring-1 ring-neutral-700 focus:ring-2 focus:ring-emerald-500"
        />
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button disabled={busy || code.length < 6} className="w-full rounded-xl bg-emerald-600 py-3 font-medium disabled:opacity-50">
          {busy ? "Pairing…" : "Pair device"}
        </button>
      </form>
    </main>
  );
}

function Scanner({ token, info, setInfo, onUnpaired }: { token: string; info: Info | null; setInfo: (i: Info) => void; onUnpaired: () => void }) {
  const cam = useRef<FaceCameraHandle>(null);
  const [ready, setReady] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [pinOpen, setPinOpen] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const holdUntil = useRef(0);

  async function submitPin(e: React.FormEvent) {
    e.preventDefault();
    setPinError(null);
    try {
      await kioskFetch("/verify-pin", token, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
      setUnlocked(true);
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "Incorrect PIN");
    }
  }

  async function unpair() {
    try {
      await kioskFetch("/unpair", token, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
      onUnpaired();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "Could not unpair");
    }
  }

  function closePin() {
    setPinOpen(false);
    setUnlocked(false);
    setPin("");
    setPinError(null);
  }

  // Device info + sign-out handling.
  useEffect(() => {
    kioskFetch<{ name: string; instituteName: string; mode: string }>("/status", token)
      .then((s) => setInfo({ name: s.name, instituteName: s.instituteName, mode: s.mode }))
      .catch((e: Error & { code?: string }) => {
        if (e.code === "KIOSK_UNPAIRED") onUnpaired();
        else setFatal(e.message);
      });
  }, [token, setInfo, onUnpaired]);

  // Keep the screen awake.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const acquire = () => (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WakeLockSentinel> } }).wakeLock?.request("screen").then((l) => (lock = l)).catch(() => {});
    acquire();
    const onVis = () => document.visibilityState === "visible" && acquire();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      lock?.release().catch(() => {});
    };
  }, []);

  // Scan loop.
  useEffect(() => {
    if (!ready || fatal) return;
    let stop = false;
    let busy = false;
    const tick = async () => {
      if (stop || busy || Date.now() < holdUntil.current) return;
      busy = true;
      try {
        const frame = await cam.current?.snapshot(0.7);
        if (!frame) return;
        const form = new FormData();
        form.append("frame", frame, "f.jpg");
        let r = await kioskFetch<ScanResult>("/scan", token, { method: "POST", body: form });
        if (stop) return;
        if (r.status === "CHALLENGE") {
          // Recognised - now prove it's a live person: the server picked a random action (blink / turn).
          setResult({ status: "PROMPT", prompt: r.prompt });
          holdUntil.current = Date.now() + 60_000; // keep "NO_FACE" from clearing the prompt
          await new Promise((res) => setTimeout(res, CONFIRM_LEAD_IN_MS));
          const frames = (await cam.current?.burst(CONFIRM_FRAMES, CONFIRM_INTERVAL_MS)) ?? [];
          if (stop) return;
          const confirm = new FormData();
          confirm.append("challenge", r.challenge);
          frames.forEach((f, i) => confirm.append("frames", f, `f${i}.jpg`));
          r = await kioskFetch<ScanResult>("/confirm", token, { method: "POST", body: confirm });
          if (stop) return;
        }
        if (r.status === "NO_FACE") {
          setResult((prev) => (prev && Date.now() < holdUntil.current ? prev : null));
        } else {
          setResult(r);
          // Hold a definitive answer on screen so people can read it.
          if (["MARKED", "ALREADY", "FACULTY"].includes(r.status)) holdUntil.current = Date.now() + 3000;
          else holdUntil.current = Date.now() + 700;
        }
      } catch (e) {
        const err = e as Error & { code?: string };
        if (err.code === "KIOSK_UNPAIRED") onUnpaired();
        else if (err.code === "MAINTENANCE_ACTIVE") {
          setResult({ status: "PAUSED", message: err.message });
          holdUntil.current = Date.now() + 15_000;
        } else if (err.code === "KIOSK_DISABLED" || err.code === "MODULE_DISABLED") setFatal(err.message);
        // Network blips: just try again on the next tick.
      } finally {
        busy = false;
      }
    };
    const id = setInterval(tick, SCAN_INTERVAL_MS);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [ready, fatal, token, onUnpaired]);

  const view = describe(result);

  return (
    <main className="flex min-h-dvh flex-col bg-neutral-950 text-white">
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm text-neutral-300 sm:px-5">
        <span className="font-medium">{info?.instituteName ?? ""}</span>
        <span className="flex items-center gap-3">
          <span>{info?.name}</span>
          <button aria-label="Device settings" className="rounded-lg bg-neutral-800 px-2.5 py-1 text-xs" onClick={() => setPinOpen(true)}>
            ⚙
          </button>
        </span>
      </header>

      <div className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-3 p-3 sm:gap-4 sm:p-4">
        {fatal ? (
          <p className="rounded-2xl bg-red-950 p-6 text-center text-lg text-red-200">{fatal}</p>
        ) : (
          <>
            <FaceCamera ref={cam} onReady={() => setReady(true)} onError={setFatal} className="aspect-[4/3] max-h-[58dvh] w-full">
              <FaceGuide tone={view.tone} />
            </FaceCamera>
            <div className={`w-full rounded-2xl px-4 py-4 text-center transition-colors sm:px-6 sm:py-5 ${view.bg}`}>
              <p className="text-xl font-semibold sm:text-2xl">{view.title}</p>
              {view.sub && <p className="mt-1 text-base opacity-90">{view.sub}</p>}
            </div>
          </>
        )}
      </div>
      {pinOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-xs space-y-4 rounded-2xl bg-neutral-900 p-5">
            {!unlocked ? (
              <form onSubmit={submitPin} className="space-y-3">
                <p className="font-medium">Enter device PIN</p>
                <input
                  autoFocus
                  type="password"
                  inputMode="numeric"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                  className="w-full rounded-xl bg-neutral-800 px-4 py-3 text-center text-2xl tracking-[0.4em] outline-none ring-1 ring-neutral-700 focus:ring-2 focus:ring-emerald-500"
                />
                {pinError && <p className="text-sm text-red-400">{pinError}</p>}
                <div className="flex gap-2">
                  <button type="button" className="flex-1 rounded-xl bg-neutral-800 py-2.5" onClick={closePin}>
                    Cancel
                  </button>
                  <button disabled={pin.length < 4} className="flex-1 rounded-xl bg-emerald-600 py-2.5 disabled:opacity-50">
                    Unlock
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <p className="font-medium">Device settings</p>
                <button className="w-full rounded-xl bg-neutral-800 py-2.5" onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}>
                  Fullscreen
                </button>
                <button className="w-full rounded-xl bg-red-900 py-2.5" onClick={unpair}>
                  Unpair this device
                </button>
                {pinError && <p className="text-sm text-red-400">{pinError}</p>}
                <button className="w-full rounded-xl bg-neutral-800 py-2.5" onClick={closePin}>
                  Close
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

function describe(r: ScanResult | null): { title: string; sub?: string; bg: string; tone: "neutral" | "good" | "bad" } {
  const idle = { title: "Look at the camera", bg: "bg-neutral-900", tone: "neutral" as const };
  if (!r) return idle;
  switch (r.status) {
    case "MARKED":
      return { title: `Welcome, ${r.name}`, sub: `${r.attendance === "LATE" ? "Marked late" : "Marked present"} · ${r.subject}`, bg: r.attendance === "LATE" ? "bg-amber-700" : "bg-emerald-700", tone: "good" };
    case "ALREADY":
      return { title: `${r.name}, you're already marked`, sub: r.subject, bg: "bg-sky-800", tone: "good" };
    case "FACULTY":
      return { title: `Good to see you, ${r.name}`, sub: r.alreadyLogged ? "Already checked in" : "Check-in recorded", bg: "bg-emerald-700", tone: "good" };
    case "NO_LECTURE":
      return { title: r.name ? `Hi ${r.name} — no lecture for you right now` : "No lecture is running right now", bg: "bg-neutral-800", tone: "neutral" };
    case "PAUSED":
      return { title: "Scanning is paused", sub: r.message, bg: "bg-amber-800", tone: "neutral" };
    case "UNKNOWN":
      return { title: "Face not recognised", sub: "Try again, or ask the front desk.", bg: "bg-red-900", tone: "bad" };
    case "LOW_QUALITY":
      return { title: r.hint ?? "Adjust and try again", bg: "bg-neutral-800", tone: "neutral" };
    case "MULTIPLE_FACES":
      return { title: "One person at a time, please", bg: "bg-neutral-800", tone: "neutral" };
    case "PROMPT":
      return { title: r.prompt, sub: "Keep your face in the oval", bg: "bg-indigo-800", tone: "good" };
    case "LIVENESS_FAILED":
      return { title: "Couldn't confirm it's you", sub: "Look at the camera and follow the instruction, or ask the front desk.", bg: "bg-red-900", tone: "bad" };
    case "CHALLENGE_EXPIRED":
      return { title: "Please try again", bg: "bg-neutral-800", tone: "neutral" };
    case "CHALLENGE":
      return idle;
    default:
      return idle;
  }
}
