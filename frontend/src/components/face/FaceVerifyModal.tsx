"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, apiForm, ApiClientError } from "@/lib/api";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FaceCamera, FaceGuide, type FaceCameraHandle } from "./FaceCamera";

const BURST_FRAMES = 36; // ~2.5s: long enough for a blink or a slow head turn
const BURST_INTERVAL_MS = 70;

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
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPhase("idle");
      setError(null);
      setProgress(0);
      setPrompt(null);
    }
  }, [open]);

  async function start() {
    if (!cam.current?.ready()) return;
    setError(null);
    setPhase("capturing");
    setProgress(0);
    try {
      // The server picks a random action (blink / turn left / turn right) and accepts each challenge once.
      const challenge = requireLiveness
        ? await apiFetch<{ token: string; prompt: string }>("/face/challenge", { method: "POST", body: JSON.stringify({ purpose: "VERIFY" }) })
        : null;
      setPrompt(challenge?.prompt ?? null);
      await new Promise((r) => setTimeout(r, challenge ? 1800 : 600)); // time to read the instruction
      const frames = await cam.current.burst(BURST_FRAMES, BURST_INTERVAL_MS, setProgress);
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

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title="Verify it's you"
      description={requireLiveness ? "You'll be asked to blink or turn your head. Follow the instruction on screen." : "Look straight at the camera."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={start} disabled={busy}>
            {phase === "capturing" ? "Capturing…" : phase === "checking" ? "Checking…" : error ? "Try again" : "Start"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {open && (
          <FaceCamera ref={cam} className="mx-auto aspect-[4/3] max-h-[50dvh] w-full max-w-md">
            <FaceGuide tone={phase === "capturing" ? "good" : "neutral"} />
            {phase === "capturing" && (
              <div className="absolute inset-x-0 bottom-3 text-center">
                <span className="rounded-full bg-black/60 px-3 py-1 text-sm text-white">
                  {requireLiveness ? (prompt ?? "Get ready…") : "Hold still…"} {Math.round((progress / BURST_FRAMES) * 100)}%
                </span>
              </div>
            )}
          </FaceCamera>
        )}
        {error && <p className="rounded-lg bg-danger-soft p-3 text-sm text-danger">{error}</p>}
        <p className="text-xs text-muted-foreground">Having trouble? Ask an administrator to mark this lecture&apos;s attendance.</p>
      </div>
    </Modal>
  );
}
