"use client";

import { useRef, useState } from "react";
import { apiForm, apiFetch, ApiClientError } from "@/lib/api";
import { compressPhoto } from "@/lib/compressPhoto";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FaceCamera, FaceGuide, type FaceCameraHandle } from "./FaceCamera";

interface Props {
  open: boolean;
  onClose: () => void;
  /** "student" | "user" — maps to /photos/:kind/:id */
  kind: "student" | "user";
  id: string;
  name: string;
  currentUrl: string | null;
  onChanged: () => void;
}

/** Profile photo: pick a file or take one with the camera. Compressed in the
 * browser (640px JPEG) and again on the server (512px) before it's stored. */
export function PhotoModal({ open, onClose, kind, id, name, currentUrl, onChanged }: Props) {
  const cam = useRef<FaceCameraHandle>(null);
  const [mode, setMode] = useState<"choose" | "camera">("choose");
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
    setMode("choose");
    setError(null);
    onClose();
  }

  async function setBlob(blob: Blob) {
    try {
      const file = await compressPhoto(blob);
      if (preview) URL.revokeObjectURL(preview.url);
      setPreview({ file, url: URL.createObjectURL(file) });
      setMode("choose");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not use that image.");
    }
  }

  async function takePhoto() {
    const b = await cam.current?.snapshot(0.92);
    if (b) await setBlob(b);
  }

  async function save() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("photo", preview.file);
      await apiForm(`/photos/${kind}/${id}`, form);
      onChanged();
      close();
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Could not save the photo.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await apiFetch(`/photos/${kind}/${id}`, { method: "DELETE" });
      onChanged();
      close();
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Could not remove the photo.");
    } finally {
      setBusy(false);
    }
  }

  const shown = preview?.url ?? currentUrl;

  return (
    <Modal
      open={open}
      onClose={close}
      title={`Profile photo — ${name}`}
      width="sm"
      footer={
        <>
          {currentUrl && !preview && (
            <Button variant="ghost" onClick={remove} disabled={busy}>
              Remove
            </Button>
          )}
          <Button variant="secondary" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!preview || busy}>
            {busy ? "Saving…" : "Save photo"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {mode === "camera" ? (
          <>
            <FaceCamera ref={cam} className="mx-auto aspect-square max-h-[50dvh] w-full max-w-xs" onError={setError}>
              <FaceGuide />
            </FaceCamera>
            <div className="flex justify-center gap-2">
              <Button variant="secondary" onClick={() => setMode("choose")}>
                Back
              </Button>
              <Button onClick={takePhoto}>Take photo</Button>
            </div>
          </>
        ) : (
          <>
            <div className="mx-auto flex h-40 w-40 items-center justify-center overflow-hidden rounded-full bg-secondary">
              {shown ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={shown} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="text-4xl font-semibold text-muted-foreground">{name.slice(0, 1).toUpperCase()}</span>
              )}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <label className="inline-flex cursor-pointer items-center rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-medium hover:bg-secondary">
                Upload photo
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void setBlob(f);
                    e.target.value = "";
                  }}
                />
              </label>
              <Button variant="secondary" onClick={() => setMode("camera")}>
                Use camera
              </Button>
            </div>
            <p className="text-center text-xs text-muted-foreground">Photos are compressed automatically and stored securely.</p>
          </>
        )}
        {error && <p className="rounded-lg bg-danger-soft p-3 text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  );
}
