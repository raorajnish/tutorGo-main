"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";

export interface FaceCameraHandle {
  /** One JPEG frame (max 480px wide) or null if the camera isn't ready. */
  snapshot: (quality?: number) => Promise<Blob | null>;
  /** A timed burst of frames — used for the blink check. */
  burst: (count: number, intervalMs: number, onProgress?: (done: number) => void) => Promise<Blob[]>;
  ready: () => boolean;
  /** Measured mean brightness of the last snapshot (0–255). Used for the UI low-light warning. */
  lastBrightness: () => number;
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
  const lastBrightnessRef = useRef<number>(128);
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

  const snapshot = useCallback(async (quality = 0.85): Promise<Blob | null> => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return null;
    const scale = Math.min(1, MAX_W / v.videoWidth);
    const w = Math.round(v.videoWidth * scale);
    const h = Math.round(v.videoHeight * scale);
    const c = (canvasRef.current ??= document.createElement("canvas"));
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(v, 0, 0, w, h);
    return new Promise((resolve) => c.toBlob((b) => resolve(b), "image/jpeg", quality));
  }, []);

  const measureBrightness = useCallback((): number => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return 128;
    try {
      const sampleCanvas = document.createElement("canvas");
      sampleCanvas.width = 16;
      sampleCanvas.height = 16;
      const sCtx = sampleCanvas.getContext("2d");
      if (!sCtx) return 128;
      sCtx.drawImage(v, 0, 0, 16, 16);
      const data = sCtx.getImageData(0, 0, 16, 16).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        sum += 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      }
      const mean = sum / (data.length / 4);
      lastBrightnessRef.current = mean;
      return mean;
    } catch {
      return 128;
    }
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

  useImperativeHandle(
    ref,
    () => ({
      snapshot,
      burst,
      ready: () => isReady,
      lastBrightness: () => {
        if (lastBrightnessRef.current === 128) {
          return measureBrightness();
        }
        return lastBrightnessRef.current;
      },
    }),
    [snapshot, burst, isReady, measureBrightness]
  );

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
      <div className={`h-[78%] w-[58%] rounded-[50%] border-2 border-dashed ${color} transition-colors duration-300`} />
    </div>
  );
}

/**
 * Animated blink instruction shown over the camera during capture.
 * The eye icon pulses to reinforce the "blink" action visually.
 */
export function BlinkPrompt({ visible, message = "Blink once now" }: { visible: boolean; message?: string }) {
  if (!visible) return null;
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end pb-4">
      <div className="flex flex-col items-center gap-1 rounded-2xl bg-black/75 px-5 py-3 backdrop-blur-sm shadow-lg">
        {/* Animated eye SVG */}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="white"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-8 w-8 animate-[blink_1.4s_ease-in-out_infinite]"
          aria-hidden
        >
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
        <span className="text-sm font-semibold text-white">{message}</span>
      </div>
    </div>
  );
}

/** Low-light warning banner shown at the top of the camera view. */
export function LowLightWarning({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center">
      <span className="rounded-full bg-amber-500/90 px-3 py-1 text-xs font-medium text-white shadow">
        💡 Too dark — move to brighter light
      </span>
    </div>
  );
}
