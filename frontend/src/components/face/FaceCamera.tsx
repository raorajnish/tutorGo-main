"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";

export interface FaceCameraHandle {
  /** One JPEG frame (max 480px wide) or null if the camera isn't ready. */
  snapshot: (quality?: number) => Promise<Blob | null>;
  /** A timed burst of frames — used for the blink check. */
  burst: (count: number, intervalMs: number, onProgress?: (done: number) => void) => Promise<Blob[]>;
  ready: () => boolean;
}

interface Props {
  facing?: "user" | "environment";
  /** Mirror the preview like a selfie camera (frames sent to the server are NOT mirrored). */
  mirror?: boolean;
  className?: string;
  /** Overlay content (oval guide, status text…). */
  children?: React.ReactNode;
  onReady?: () => void;
  onError?: (message: string) => void;
}

const MAX_W = 480;

/** Camera preview + frame capture. Owns the MediaStream lifecycle: starts on
 * mount, always stops tracks on unmount so the camera light turns off. */
export const FaceCamera = forwardRef<FaceCameraHandle, Props>(function FaceCamera(
  { facing = "user", mirror = true, className = "", children, onReady, onError },
  ref
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Camera access needs a secure (https) connection and a supported browser.");
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 960 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const v = videoRef.current;
        if (!v) return;
        v.srcObject = stream;
        await v.play();
        setIsReady(true);
        onReady?.();
      } catch (e) {
        const name = (e as { name?: string }).name;
        const msg =
          name === "NotAllowedError"
            ? "Camera permission was denied. Allow camera access in your browser settings."
            : name === "NotFoundError"
              ? "No camera was found on this device."
              : e instanceof Error
                ? e.message
                : "Could not start the camera.";
        setErr(msg);
        onError?.(msg);
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facing]);

  const snapshot = useCallback(async (quality = 0.7): Promise<Blob | null> => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return null;
    const scale = Math.min(1, MAX_W / v.videoWidth);
    const w = Math.round(v.videoWidth * scale);
    const h = Math.round(v.videoHeight * scale);
    const c = (canvasRef.current ??= document.createElement("canvas"));
    c.width = w;
    c.height = h;
    c.getContext("2d")!.drawImage(v, 0, 0, w, h);
    return new Promise((resolve) => c.toBlob((b) => resolve(b), "image/jpeg", quality));
  }, []);

  const burst = useCallback(
    async (count: number, intervalMs: number, onProgress?: (done: number) => void) => {
      const frames: Blob[] = [];
      for (let i = 0; i < count; i++) {
        const start = performance.now();
        const b = await snapshot();
        if (b) frames.push(b);
        onProgress?.(i + 1);
        const wait = intervalMs - (performance.now() - start);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
      return frames;
    },
    [snapshot]
  );

  useImperativeHandle(ref, () => ({ snapshot, burst, ready: () => isReady }), [snapshot, burst, isReady]);

  return (
    <div className={`relative overflow-hidden rounded-2xl bg-black ${className}`}>
      <video
        ref={videoRef}
        playsInline
        muted
        className="h-full w-full object-cover"
        style={mirror ? { transform: "scaleX(-1)" } : undefined}
      />
      {!isReady && !err && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-white/80">Starting camera…</div>
      )}
      {err && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white">{err}</div>}
      {isReady && children}
    </div>
  );
});

/** Soft oval guide drawn over the preview. */
export function FaceGuide({ tone = "neutral" }: { tone?: "neutral" | "good" | "bad" }) {
  const color = tone === "good" ? "border-emerald-400" : tone === "bad" ? "border-red-400" : "border-white/70";
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <div className={`h-[78%] w-[58%] rounded-[50%] border-2 border-dashed ${color}`} />
    </div>
  );
}
