"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

interface Settings {
  threshold: number;
  detectScore: number;
}

/** SuperAdmin-only tuning of face recognition for one institute. */
export function FaceSettingsCard({ instituteId }: { instituteId: string }) {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [threshold, setThreshold] = useState("");
  const [detectScore, setDetectScore] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Settings>(`/platform/institutes/${instituteId}/face-settings`)
      .then((s) => {
        setSaved(s);
        setThreshold(String(s.threshold));
        setDetectScore(String(s.detectScore));
      })
      .catch((e) => setError(e instanceof ApiClientError ? e.message : "Could not load face settings."));
  }, [instituteId]);

  async function save() {
    const t = Number(threshold);
    const d = Number(detectScore);
    if (!(t >= 0.2 && t <= 0.8)) return setError("Match threshold must be between 0.2 and 0.8.");
    if (!(d >= 0.5 && d <= 0.99)) return setError("Detection score must be between 0.5 and 0.99.");
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const s = await apiFetch<Settings>(`/platform/institutes/${instituteId}/face-settings`, {
        method: "PUT",
        body: JSON.stringify({ threshold: t, detectScore: d }),
      });
      setSaved(s);
      setNotice("Saved.");
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  const dirty = !!saved && (Number(threshold) !== saved.threshold || Number(detectScore) !== saved.detectScore);

  return (
    <div className="rounded-3xl border border-border bg-card p-4 sm:p-6">
      <p className="font-display text-base font-semibold text-foreground">Face recognition tuning</p>
      <p className="mt-1 text-xs text-muted-foreground">Only you can change these. Institute admins can&apos;t see or edit them.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <Input label="Match threshold (SFace cosine)" type="number" step="0.01" min="0.2" max="0.8" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">Default 0.363. Higher = stricter, fewer false accepts, more retries.</p>
        </div>
        <div>
          <Input label="Face detection score (YuNet)" type="number" step="0.01" min="0.5" max="0.99" value={detectScore} onChange={(e) => setDetectScore(e.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">Default 0.9. Lower accepts blurrier or partial faces.</p>
        </div>
      </div>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      {notice && <p className="mt-3 text-sm text-success">{notice}</p>}
      <div className="mt-4 flex justify-end">
        <Button onClick={save} disabled={busy || !dirty}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}
