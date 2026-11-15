"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, apiForm, ApiClientError } from "@/lib/api";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FaceCamera, FaceGuide, BlinkPrompt, LowLightWarning, type FaceCameraHandle } from "./FaceCamera";

// 28 frames @ 75 ms = ~2.1 s — natural duration for a comfortable, complete blink.
const BURST_FRAMES = 28;
const BURST_INTERVAL_MS = 75;

// Messages shown one-by-one during the server "checking" phase.
// They mirror the actual backend pipeline so the user understands what's happening.
const CHECKING_STEPS = [
  { ms: 0,    icon: "🔍", text: "Analysing your frames…" },
  { ms: 900,  icon: "👁️", text: "Detecting face landmarks…" },
  { ms: 1800, icon: "🧬", text: "Generating face signature…" },
  { ms: 2700, icon: "🔐", text: "Matching against your profile…" },
  { ms: 3600, icon: "✅", text: "Confirming identity…" },
];

/** Animated step-by-step loader shown while the server processes the frames. */
function CheckingLoader() {
  const [visibleCount, setVisibleCount] = useState(1);

  useEffect(() => {
    const timers = CHECKING_STEPS.slice(1).map((step, i) =>
      setTimeout(() => setVisibleCount(i + 2), step.ms)
    );
    return () => timers.forEach(clearTimeout);
  }, []);

  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="space-y-3">
        {CHECKING_STEPS.slice(0, visibleCount).map((step, i) => {
          const isActive = i === visibleCount - 1;
          return (
            <div
              key={i}
              className="flex items-center gap-3"
              style={{ animation: "tg-rise 0.35s ease both" }}
            >
              <span className="text-lg leading-none">{step.icon}</span>
              <span
                className={`text-sm transition-colors duration-300 ${
                  isActive ? "font-medium text-foreground" : "text-muted-foreground"
                }`}
              >
                {step.text}
              </span>
              {isActive && (
                <span className="ml-auto flex gap-0.5">
                  {[0, 1, 2].map((d) => (
                    <span
                      key={d}
                      className="inline-block h-1.5 w-1.5 rounded-full bg-primary"
                      style={{
                        animation: `tg-dot-bounce 1.1s ${d * 0.18}s ease-in-out infinite`,
                      }}
                    />
                  ))}
                </span>
              )}
            </div>
          );
        })}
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
