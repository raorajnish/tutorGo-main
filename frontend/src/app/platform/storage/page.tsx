"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Button } from "@/components/ui/Button";

type StorageDriver = "LOCAL" | "CLOUDINARY";

interface StorageConfigResponse {
  driver: StorageDriver;
  cloudinaryConfigured: boolean;
  localPath: string;
  localFileCounts: {
    paymentProofs: number;
    studentPhotos: number;
    userPhotos: number;
    testPapers: number;
    studyResources: number;
    total: number;
  };
  updatedAt: string | null;
}

export default function PlatformStoragePage() {
  const [data, setData] = useState<StorageConfigResponse | null>(null);
  const [selected, setSelected] = useState<StorageDriver>("LOCAL");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<StorageConfigResponse>("/platform/storage-config")
      .then((res) => {
        setData(res);
        setSelected(res.driver);
      })
      .catch((err) => setError(err instanceof ApiClientError ? err.message : "Could not load storage settings."))
      .finally(() => setLoading(false));
  }, []);

  async function handleSave() {
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      const updated = await apiFetch<StorageConfigResponse>("/platform/storage-config", {
        method: "PUT",
        body: JSON.stringify({ driver: selected }),
      });
      setData(updated);
      setSelected(updated.driver);
      setSuccess(`Storage mode updated to ${updated.driver}. Existing files remain accessible.`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not update storage mode.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="w-full space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">File storage</h1>
        <p className="text-sm text-muted-foreground">
          Choose where new uploads (payment proofs, profile photos, test papers, study materials) are saved.
          Existing files keep serving from their original store automatically.
        </p>
      </div>

      {error && <div className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
      {success && <div className="rounded-md border border-success/30 bg-success-soft px-3 py-2 text-sm text-success">{success}</div>}

      <div className="space-y-4 rounded-xl border border-border bg-card p-6 shadow-(--shadow-card)">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label
            className={`cursor-pointer rounded-xl border p-4 transition ${
              selected === "LOCAL" ? "border-primary bg-primary/5" : "border-border"
            }`}
          >
            <div className="flex items-center gap-2">
              <input
                type="radio"
                name="storageDriver"
                checked={selected === "LOCAL"}
                onChange={() => setSelected("LOCAL")}
                className="accent-(--primary)"
              />
              <span className="font-medium text-foreground">Private VPS Storage (Default)</span>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Saves to local VPS disk ({data?.localPath}). Payment proofs &amp; photos use 10-minute signed URLs.
            </p>
          </label>

          <label
            className={`rounded-xl border p-4 transition ${
              data?.cloudinaryConfigured ? "cursor-pointer" : "cursor-not-allowed opacity-60"
            } ${selected === "CLOUDINARY" ? "border-primary bg-primary/5" : "border-border"}`}
          >
            <div className="flex items-center gap-2">
              <input
                type="radio"
                name="storageDriver"
                checked={selected === "CLOUDINARY"}
                disabled={!data?.cloudinaryConfigured}
                onChange={() => setSelected("CLOUDINARY")}
                className="accent-(--primary)"
              />
              <span className="font-medium text-foreground">Cloudinary CDN</span>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {data?.cloudinaryConfigured
                ? "Cloudinary credentials detected in backend/.env. New uploads go to Cloudinary."
                : "Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to backend/.env to enable."}
            </p>
          </label>
        </div>

        {data && (
          <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Local files currently on VPS:</span>{" "}
            {data.localFileCounts.total} total ({data.localFileCounts.paymentProofs} payment proofs,{" "}
            {data.localFileCounts.studentPhotos + data.localFileCounts.userPhotos} profile photos,{" "}
            {data.localFileCounts.testPapers} test papers, {data.localFileCounts.studyResources} study resources).
          </div>
        )}

        <div className="flex justify-end">
          <Button onClick={handleSave} disabled={saving || selected === data?.driver}>
            {saving ? "Saving…" : "Save storage mode"}
          </Button>
        </div>
      </div>
    </div>
  );
}
