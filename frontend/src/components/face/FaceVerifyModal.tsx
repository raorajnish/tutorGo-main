"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, apiForm, ApiClientError } from "@/lib/api";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FaceCamera, FaceGuide, BlinkPrompt, LowLightWarning, type FaceCameraHandle } from "./FaceCamera";

// 28 frames @ 75 ms = ~2.1 s — natural duration for a comfortable, complete blink.
const BURST_FRAMES = 28;
const BURST_INTERVAL_MS = 75;

// SVG icons for verification steps
function SearchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function EyeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function ScanIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function UserCheckIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function CheckCircleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}

// Messages shown during the server "checking" phase with animated water filling.
const CHECKING_STEPS = [
  { ms: 0,    percent: 24, icon: SearchIcon, text: "Analysing your frames…" },
  { ms: 800,  percent: 48, icon: EyeIcon, text: "Detecting face landmarks…" },
  { ms: 1600, percent: 72, icon: ScanIcon, text: "Generating face signature…" },
  { ms: 2400, percent: 88, icon: UserCheckIcon, text: "Matching against your profile…" },
  { ms: 3200, percent: 98, icon: CheckCircleIcon, text: "Confirming identity…" },
];

/** Engaging water filling loader with single-line ticker for server processing. */
function CheckingLoader() {
  const [stepIndex, setStepIndex] = useState(0);
  const [percent, setPercent] = useState(CHECKING_STEPS[0].percent);

  useEffect(() => {
    const timers = CHECKING_STEPS.slice(1).map((step, i) =>
      setTimeout(() => {
        setStepIndex(i + 1);
        setPercent(step.percent);
      }, step.ms)
    );
    return () => timers.forEach(clearTimeout);
  }, []);

  const step = CHECKING_STEPS[stepIndex] ?? CHECKING_STEPS[0];
  const StepIcon = step.icon;

  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-card p-6 shadow-xs">
      {/* Water filling circular pod */}
      <div className="relative mb-4 flex h-32 w-32 items-center justify-center rounded-full border-4 border-sky-500/25 bg-sky-500/5 p-1.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.06)] ring-4 ring-sky-500/10 dark:border-sky-400/30 dark:bg-sky-950/20">
        <div className="relative h-full w-full overflow-hidden rounded-full">
          {/* Animated rising liquid */}
          <div
            className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-sky-600 via-sky-500 to-cyan-400 transition-[height] duration-700 ease-out"
            style={{ height: `${percent}%` }}
          >
            {/* Wave 1: Back wave (lighter/softer, drifting right) */}
            <svg
              className="pointer-events-none absolute -top-3.5 left-0 h-4 w-[200%] text-cyan-200/50"
              viewBox="0 0 400 20"
              preserveAspectRatio="none"
              fill="currentColor"
              style={{ animation: "tg-water-wave-slow 4.5s linear infinite" }}
            >
              <path d="M 0 10 Q 50 18 100 10 T 200 10 Q 250 18 300 10 T 400 10 V 20 H 0 Z" />
            </svg>

            {/* Wave 2: Front wave (solid, drifting left) */}
            <svg
              className="pointer-events-none absolute -top-2.5 left-0 h-3 w-[200%] text-cyan-400"
              viewBox="0 0 400 20"
              preserveAspectRatio="none"
              fill="currentColor"
              style={{ animation: "tg-water-wave 2.8s linear infinite" }}
            >
              <path d="M 0 10 Q 50 2 100 10 T 200 10 Q 250 2 300 10 T 400 10 V 20 H 0 Z" />
            </svg>

            {/* Rising bubbles */}
            <span
              className="pointer-events-none absolute bottom-1 left-[25%] h-1.5 w-1.5 rounded-full bg-white/50"
              style={{ animation: "tg-water-bubble 2.2s 0.2s ease-in infinite" }}
            />
            <span
              className="pointer-events-none absolute bottom-1 left-[65%] h-2 w-2 rounded-full bg-white/40"
              style={{ animation: "tg-water-bubble 2.7s 0.8s ease-in infinite" }}
            />
            <span
              className="pointer-events-none absolute bottom-1 left-[40%] h-1 w-1 rounded-full bg-white/60"
              style={{ animation: "tg-water-bubble 1.8s 1.3s ease-in infinite" }}
            />
          </div>

          {/* Centered percentage readout */}
          <div className="relative z-10 flex h-full w-full items-center justify-center">
            <span
              className={`font-display text-xl font-bold tracking-tight transition-colors duration-300 ${
                percent >= 55 ? "text-white drop-shadow-md" : "text-foreground drop-shadow-xs"
              }`}
            >
              {percent}%
            </span>
          </div>
        </div>
      </div>

      {/* Single animated line cleanly replacing the prior step */}
      <div className="h-7 w-full flex items-center justify-center overflow-hidden">
        <div
          key={stepIndex}
          className="flex items-center gap-2 text-sm font-medium text-foreground"
          style={{ animation: "tg-step-enter 0.35s cubic-bezier(0.16, 1, 0.3, 1) both" }}
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-500/10 text-sky-500 dark:bg-sky-400/20 dark:text-sky-400">
            <StepIcon className="h-3.5 w-3.5" />
          </span>
          <span>{step.text}</span>
          <span className="ml-0.5 flex gap-1">
            {[0, 1, 2].map((d) => (
              <span
                key={d}
                className="inline-block h-1 w-1 rounded-full bg-sky-500"
                style={{
                  animation: `tg-dot-bounce 1.1s ${d * 0.18}s ease-in-out infinite`,
                }}
              />
            ))}
          </span>
        </div>
      </div>
    </div>
  );
}

interface Props {
  open: boolean;
  lectureId: string;
  requireLiveness: boolean;
  onClose: () => void;
  onVerified: (faceToken: string, score?: number) => void;
}

/** Faculty identity check before marking attendance. */
export function FaceVerifyModal({ open, lectureId, requireLiveness, onClose, onVerified }: Props) {
  const cam = useRef<FaceCameraHandle>(null);
  const [phase, setPhase] = useState<"idle" | "capturing" | "checking">("idle");
  const [progress, setProgress] = useState(0);
  const [promptMessage, setPromptMessage] = useState("Get ready…");
  const [error, setError] = useState<string | null>(null);
  const [lowLight, setLowLight] = useState(false);

  useEffect(() => {
    if (open) {
      setPhase("idle");
      setError(null);
      setProgress(0);
      setPromptMessage("Get ready…");
      setLowLight(false);
    }
  }, [open]);

  async function start() {
    if (!cam.current?.ready()) return;
    setError(null);
    setLowLight(false);
    setPhase("capturing");
    setProgress(0);
    setPromptMessage("Get ready…");
    try {
      // Server now always issues a BLINK challenge for VERIFY — no head turns.
      const challenge = requireLiveness
        ? await apiFetch<{ token: string; prompt: string }>("/face/challenge", {
            method: "POST",
            body: JSON.stringify({ purpose: "VERIFY" }),
          })
        : null;
      // 1.2s lead-in: enough to get ready
      await new Promise((r) => setTimeout(r, requireLiveness ? 1200 : 500));
      setPromptMessage("Blink once now!");
      const frames = await cam.current.burst(BURST_FRAMES, BURST_INTERVAL_MS, (done) => {
        setProgress(done);
        if (done === 3) setLowLight(cam.current!.lastBrightness() < 50);
      });
      setPhase("checking");
      const form = new FormData();
      form.append("lectureId", lectureId);
      if (challenge) form.append("challenge", challenge.token);
      frames.forEach((f, i) => form.append("frames", f, `f${i}.jpg`));
      const res = await apiForm<{ faceToken: string; score?: number }>("/face/verify", form);
      onVerified(res.faceToken, res.score);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Verification failed. Try again.");
      setPhase("idle");
    }
  }

  const busy = phase !== "idle";
  const capturing = phase === "capturing";
  const checking = phase === "checking";

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title="Verify it's you"
      description={
        checking
          ? "Hang on, verifying your identity…"
          : requireLiveness
            ? "Look at the camera, then blink once when you see the prompt."
            : "Look straight at the camera."
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={start} disabled={busy}>
            {capturing ? "Capturing…" : checking ? "Verifying…" : error ? "Try again" : "Start"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {/* Camera — hidden (not unmounted) while checking so the stream lifecycle stays intact */}
        <div className={checking ? "hidden" : ""}>
          {open && (
            <div className="relative">
              <FaceCamera ref={cam} className="mx-auto aspect-[4/3] max-h-[50dvh] w-full max-w-md">
                <FaceGuide tone={capturing ? "good" : "neutral"} />
                <LowLightWarning show={lowLight} />
                {requireLiveness && <BlinkPrompt visible={capturing} message={promptMessage} />}
                {capturing && (
                  <div className="absolute inset-x-0 top-3 flex justify-center">
                    <div className="h-1 w-[58%] overflow-hidden rounded-full bg-white/25">
                      <div
                        className="h-full rounded-full bg-emerald-400 transition-all duration-75"
                        style={{ width: `${Math.round((progress / BURST_FRAMES) * 100)}%` }}
                      />
                    </div>
                  </div>
                )}
                {!requireLiveness && capturing && (
                  <div className="absolute inset-x-0 bottom-3 text-center">
                    <span className="rounded-full bg-black/60 px-3 py-1 text-sm text-white">
                      Hold still…
                    </span>
                  </div>
                )}
              </FaceCamera>
            </div>
          )}
        </div>

        {/* Engaging step-by-step loader during server processing */}
        {checking && <CheckingLoader />}

        {error && <p className="rounded-lg bg-danger-soft p-3 text-sm text-danger">{error}</p>}
        {!checking && (
          <p className="text-xs text-muted-foreground">
            Having trouble? Ask an administrator to mark this lecture&apos;s attendance.
          </p>
        )}
      </div>
    </Modal>
  );
}
