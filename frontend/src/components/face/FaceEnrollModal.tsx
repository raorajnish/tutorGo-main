"use client";

import { useRef, useState } from "react";
import { apiFetch, apiForm, ApiClientError } from "@/lib/api";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FaceCamera, FaceGuide, type FaceCameraHandle } from "./FaceCamera";

const BURST_FRAMES = 36;
const BURST_INTERVAL_MS = 70; // ~2.5 seconds: enough for a blink or a slow head turn

interface Props {
  open: boolean;
  onClose: () => void;
  subject: "STUDENT" | "FACULTY";
  person: { id: string; name: string } | null;
  onDone: () => void;
  /** Staff registering their own face (consent is theirs, no parent fields). */
  selfMode?: boolean;
}

export function FaceEnrollModal({ open, onClose, subject, person, onDone, selfMode = false }: Props) {
  const cam = useRef<FaceCameraHandle>(null);
  const [consent, setConsent] = useState(false);
  const [setPhoto, setSetPhoto] = useState(true);
  const [givenBy, setGivenBy] = useState<"SELF" | "PARENT" | "GUARDIAN">(subject === "STUDENT" ? "PARENT" : "SELF");
  const [guardianName, setGuardianName] = useState("");
  const [guardianRelation, setGuardianRelation] = useState("");
  const [phase, setPhase] = useState<"idle" | "capturing" | "uploading" | "done">("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ templates: number; status: "PENDING" | "APPROVED" } | null>(null);
  const [prompt, setPrompt] = useState<string | null>(null);

  function reset() {
    setPhase("idle");
    setProgress(0);
    setError(null);
    setResult(null);
    setPrompt(null);
  }

  function close() {
    reset();
    setConsent(false);
    setGuardianName("");
    setGuardianRelation("");
    onClose();
  }

  async function start() {
    if (!person || !cam.current?.ready()) return;
    setError(null);
    setPhase("capturing");
    setProgress(0);
    let challenge: { token: string; prompt: string };
    let frames: Blob[];
    try {
      // Random, single-use instruction from the server (blink / turn left / turn right).
      challenge = await apiFetch<{ token: string; prompt: string }>("/face/challenge", {
        method: "POST",
        body: JSON.stringify({ purpose: "ENROLL", subject, personId: person.id }),
      });
      setPrompt(challenge.prompt);
      // Lead-in so the person can read the instruction and look at the camera before the burst begins.
      await new Promise((r) => setTimeout(r, 1800));
      frames = await cam.current.burst(BURST_FRAMES, BURST_INTERVAL_MS, setProgress);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Could not start the capture. Try again.");
      setPhase("idle");
      return;
    }
    setPhase("uploading");
    try {
      const form = new FormData();
      form.append("subject", subject);
      form.append("personId", person.id);
      form.append("consent", "true");
      form.append("consentGivenBy", subject === "FACULTY" ? "SELF" : givenBy);
      if (subject === "STUDENT" && givenBy !== "SELF") {
        form.append("guardianName", guardianName.trim());
        if (guardianRelation.trim()) form.append("guardianRelation", guardianRelation.trim());
      }
      form.append("setPhoto", setPhoto ? "true" : "false");
      form.append("challenge", challenge.token);
      frames.forEach((f, i) => form.append("frames", f, `f${i}.jpg`));
      const res = await apiForm<{ templates: number; status: "PENDING" | "APPROVED" }>("/face/enroll", form);
      setResult({ templates: res.templates, status: res.status });
      setPhase("done");
      onDone();
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Enrollment failed. Try again.");
      setPhase("idle");
    }
  }

  const busy = phase === "capturing" || phase === "uploading";

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : close}
      title={selfMode ? "Register my face" : `Register face${person ? ` — ${person.name}` : ""}`}
      description="One short capture. Follow the instruction shown on screen (blink or turn your head)."
      footer={
        phase === "done" ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={start} disabled={!consent || busy || (subject === "STUDENT" && givenBy !== "SELF" && !guardianName.trim())}>
              {phase === "capturing" ? "Capturing…" : phase === "uploading" ? "Saving…" : error ? "Try again" : "Start capture"}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {phase === "done" ? (
          <div className="rounded-xl bg-success-soft p-4 text-sm text-success">
            {result?.status === "PENDING" ? (
              <>
                Submitted for approval ({result.templates} reference images). It becomes active once an administrator reviews and approves it. Until then a small review photo is kept; it is deleted as soon as they decide.
              </>
            ) : (
              <>Face registered ({result?.templates} reference images stored). No photos of the capture are kept for matching — only encrypted face signatures.</>
            )}
          </div>
        ) : (
          <>
            {open && (
              <FaceCamera ref={cam} className="mx-auto aspect-[4/3] max-h-[50dvh] w-full max-w-md">
                <FaceGuide tone={phase === "capturing" ? "good" : "neutral"} />
                {phase === "capturing" && (
                  <div className="absolute inset-x-0 bottom-3 text-center">
                    <span className="rounded-full bg-black/60 px-3 py-1 text-sm text-white">
                      {prompt ?? "Get ready…"} {Math.round((progress / BURST_FRAMES) * 100)}%
                    </span>
                  </div>
                )}
              </FaceCamera>
            )}
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              <li>Face the camera in even light; remove sunglasses and masks.</li>
              <li>Only one person in view.</li>
            </ul>
            {subject === "STUDENT" && (
              <div className="space-y-3 rounded-xl border border-border p-3">
                <label className="block text-sm font-medium text-foreground">
                  Consent given by
                  <select
                    className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm"
                    value={givenBy}
                    onChange={(e) => setGivenBy(e.target.value as typeof givenBy)}
                    disabled={busy}
                  >
                    <option value="PARENT">Parent</option>
                    <option value="GUARDIAN">Legal guardian</option>
                    <option value="SELF">The student (18 or older)</option>
                  </select>
                </label>
                {givenBy !== "SELF" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-sm font-medium text-foreground">Parent/guardian name</label>
                      <input className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm" value={guardianName} onChange={(e) => setGuardianName(e.target.value)} maxLength={120} disabled={busy} />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-foreground">Relationship (optional)</label>
                      <input className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm" value={guardianRelation} onChange={(e) => setGuardianRelation(e.target.value)} maxLength={60} placeholder="Father, mother…" disabled={busy} />
                    </div>
                  </div>
                )}
              </div>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} disabled={busy} />
              <span>
                {selfMode
                  ? "I agree to my face being used to verify my identity for attendance. I can ask for it to be removed at any time."
                  : subject === "STUDENT"
                    ? "Consent obtained: the person above has agreed to face recognition for this student's attendance, and can withdraw it at any time."
                    : "Consent obtained: this staff member has agreed to face recognition for attendance, and can withdraw it at any time."}
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={setPhoto} onChange={(e) => setSetPhoto(e.target.checked)} disabled={busy} />
              Also use the capture as the profile photo
            </label>
            {error && <p className="rounded-lg bg-danger-soft p-3 text-sm text-danger">{error}</p>}
          </>
        )}
      </div>
    </Modal>
  );
}
