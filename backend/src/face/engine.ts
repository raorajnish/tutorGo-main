/**
 * Face engine: YuNet (detector) + SFace (recognizer), both ONNX, run with
 * onnxruntime-node. Everything here is pure compute — no DB, no HTTP.
 *
 * Pipeline: decode -> letterbox to 640x640 -> YuNet (box + 5 landmarks) ->
 * similarity-warp to 112x112 using the landmarks -> SFace (128-d embedding).
 * Models are loaded lazily on first use, so institutes that never enable
 * face attendance pay nothing (no memory, no startup time).
 */
import path from "node:path";
import sharp from "sharp";
import type { InferenceSession, Tensor as OrtTensor } from "onnxruntime-node";

const MODEL_DIR = process.env.FACE_MODEL_DIR?.trim() || path.resolve(process.cwd(), "models");
const DET_SIZE = 640;
/** Default YuNet detection floor; each institute's value (set by SuperAdmin) overrides it. */
const DETECT_SCORE = Number(process.env.FACE_DETECT_SCORE ?? 0.9);
const NMS_IOU = 0.3;
export const MODEL_VERSION = "yunet-2023mar+sface-2021dec";

export interface Point {
  x: number;
  y: number;
}
export interface Detection {
  score: number;
  box: { x: number; y: number; w: number; h: number };
  /** right eye, left eye, nose, right mouth, left mouth (subject's sides, as in OpenCV). */
  landmarks: [Point, Point, Point, Point, Point];
}
export interface Quality {
  ok: boolean;
  issues: string[];
  /** Nose offset from eye midpoint / eye distance. Negative = subject turned to their right. */
  yaw: number;
  /** Nose vertical position relative to eyes & mouth, ~0.5 frontal; <0.5 looking up. */
  pitch: number;
  blur: number;
  brightness: number;
  faceSize: number;
  /** Eye-region contrast (higher = eyes more open). Only meaningful relative to other frames of the same person. */
  eyeOpen: number;
}
export interface FaceResult {
  detection: Detection;
  quality: Quality;
  /** L2-normalised 128-d embedding. */
  embedding: Float32Array;
  imageSize: { width: number; height: number };
}

interface Raw {
  data: Buffer; // RGB, 3 channels
  width: number;
  height: number;
}

let sessions: Promise<{ det: InferenceSession; rec: InferenceSession; ort: typeof import("onnxruntime-node") }> | null = null;

function load() {
  if (!sessions) {
    sessions = (async () => {
      const ort = await import("onnxruntime-node");
      const opts = { intraOpNumThreads: 2, graphOptimizationLevel: "all" as const, logSeverityLevel: 3 as const };
      const [det, rec] = await Promise.all([
        ort.InferenceSession.create(path.join(MODEL_DIR, "yunet.onnx"), opts),
        ort.InferenceSession.create(path.join(MODEL_DIR, "sface.onnx"), opts),
      ]);
      return { det, rec, ort };
    })().catch((err) => {
      sessions = null; // allow retry
      throw err;
    });
  }
  return sessions;
}

export function isEngineAvailable(): Promise<boolean> {
  return load().then(
    () => true,
    () => false
  );
}

// Small semaphore: inference is CPU-bound, so cap concurrency instead of
// letting a burst of kiosk frames starve the rest of the API.
let active = 0;
const waiters: (() => void)[] = [];
const MAX_CONCURRENT = Number(process.env.FACE_MAX_CONCURRENT ?? 4);
async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((r) => waiters.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiters.shift()?.();
  }
}

async function decode(buffer: Buffer): Promise<Raw> {
  try {
    const { data, info } = await sharp(buffer, { failOn: "none" })
      .rotate() // honour EXIF orientation from phone cameras
      .resize({ width: DET_SIZE, height: DET_SIZE, fit: "inside", withoutEnlargement: true })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    throw new Error("INVALID_IMAGE");
  }
}

function sigmoidClamp(v: number) {
  return Math.min(1, Math.max(0, v));
}

function iou(a: Detection["box"], b: Detection["box"]) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

async function detect(img: Raw, minScore: number): Promise<Detection[]> {
  const { det, ort } = await load();
  // Image sits top-left in a 640x640 canvas, so landmark coords need no unpadding.
  const plane = DET_SIZE * DET_SIZE;
  const input = new Float32Array(3 * plane);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * 3;
      const d = y * DET_SIZE + x;
      input[d] = img.data[s + 2]!; // B
      input[plane + d] = img.data[s + 1]!; // G
      input[2 * plane + d] = img.data[s]!; // R
    }
  }
  const out = await det.run({ input: new ort.Tensor("float32", input, [1, 3, DET_SIZE, DET_SIZE]) });
  const get = (k: string) => (out[k] as OrtTensor).data as Float32Array;

  const found: Detection[] = [];
  for (const stride of [8, 16, 32]) {
    const cls = get(`cls_${stride}`);
    const obj = get(`obj_${stride}`);
    const bbox = get(`bbox_${stride}`);
    const kps = get(`kps_${stride}`);
    const cols = DET_SIZE / stride;
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(sigmoidClamp(cls[i]!) * sigmoidClamp(obj[i]!));
      if (score < minScore) continue;
      const r = Math.floor(i / cols);
      const c = i % cols;
      const cx = (c + bbox[i * 4]!) * stride;
      const cy = (r + bbox[i * 4 + 1]!) * stride;
      const w = Math.exp(bbox[i * 4 + 2]!) * stride;
      const h = Math.exp(bbox[i * 4 + 3]!) * stride;
      const lm: Point[] = [];
      for (let n = 0; n < 5; n++) {
        lm.push({ x: (kps[i * 10 + 2 * n]! + c) * stride, y: (kps[i * 10 + 2 * n + 1]! + r) * stride });
      }
      found.push({ score, box: { x: cx - w / 2, y: cy - h / 2, w, h }, landmarks: lm as Detection["landmarks"] });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept: Detection[] = [];
  for (const d of found) if (kept.every((k) => iou(k.box, d.box) < NMS_IOU)) kept.push(d);
  // Largest face first: the subject is whoever is closest to the camera, not
  // whoever the detector happens to be most confident about (a small, sharp
  // face in the background can out-score a nearer one).
  kept.sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  return kept;
}

// ArcFace/SFace canonical 112x112 landmark template (same one OpenCV uses).
const TEMPLATE: Point[] = [
  { x: 38.2946, y: 51.6963 },
  { x: 73.5318, y: 51.5014 },
  { x: 56.0252, y: 71.7366 },
  { x: 41.5493, y: 92.3655 },
  { x: 70.7299, y: 92.2041 },
];

/** Least-squares similarity transform src -> dst (Umeyama, no reflection). Returns [a,b,tx,ty]: x' = a*x - b*y + tx, y' = b*x + a*y + ty. */
function similarity(src: Point[], dst: Point[]): [number, number, number, number] {
  const n = src.length;
  const mean = (p: Point[]) => ({ x: p.reduce((s, q) => s + q.x, 0) / n, y: p.reduce((s, q) => s + q.y, 0) / n });
  const ms = mean(src);
  const md = mean(dst);
  let num1 = 0;
  let num2 = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i]!.x - ms.x;
    const sy = src[i]!.y - ms.y;
    const dx = dst[i]!.x - md.x;
    const dy = dst[i]!.y - md.y;
    num1 += sx * dx + sy * dy;
    num2 += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  const a = num1 / den;
  const b = num2 / den;
  if (den === 0) throw new FaceEngineError("NO_FACE", "Could not align face landmarks");
  return [a, b, md.x - (a * ms.x - b * ms.y), md.y - (b * ms.x + a * ms.y)];
}

/** Warp to 112x112 (bilinear). Returns RGB bytes. */
function alignCrop(img: Raw, lm: Point[]): Buffer {
  const [a, b, tx, ty] = similarity(lm, TEMPLATE);
  const det = a * a + b * b;
  const out = Buffer.alloc(112 * 112 * 3);
  for (let y = 0; y < 112; y++) {
    for (let x = 0; x < 112; x++) {
      // inverse map dst -> src
      const dx = x - tx;
      const dy = y - ty;
      const sx = (a * dx + b * dy) / det;
      const sy = (-b * dx + a * dy) / det;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      for (let c = 0; c < 3; c++) {
        const px = (xx: number, yy: number) => {
          if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) return 0;
          return img.data[(yy * img.width + xx) * 3 + c]!;
        };
        const v =
          px(x0, y0) * (1 - fx) * (1 - fy) +
          px(x0 + 1, y0) * fx * (1 - fy) +
          px(x0, y0 + 1) * (1 - fx) * fy +
          px(x0 + 1, y0 + 1) * fx * fy;
        out[(y * 112 + x) * 3 + c] = v;
      }
    }
  }
  return out;
}

async function embed(aligned: Buffer): Promise<Float32Array> {
  const { rec, ort } = await load();
  const plane = 112 * 112;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = aligned[i * 3 + 2]!; // B
    input[plane + i] = aligned[i * 3 + 1]!; // G
    input[2 * plane + i] = aligned[i * 3]!; // R
  }
  const out = await rec.run({ data: new ort.Tensor("float32", input, [1, 3, 112, 112]) });
  const v = Float32Array.from((out.fc1 as OrtTensor).data as Float32Array);
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < v.length; i++) v[i]! /= norm;
  return v;
}

function assess(det: Detection, aligned: Buffer): Quality {
  const [re, le, nose, rm, lm] = det.landmarks;
  const eyeMid = { x: (re.x + le.x) / 2, y: (re.y + le.y) / 2 };
  const mouthMid = { x: (rm.x + lm.x) / 2, y: (rm.y + lm.y) / 2 };
  const eyeDist = Math.hypot(re.x - le.x, re.y - le.y) || 1;
  const yaw = (nose.x - eyeMid.x) / eyeDist;
  const pitch = (nose.y - eyeMid.y) / (mouthMid.y - eyeMid.y || 1);

  // Brightness + sharpness on the aligned grayscale crop.
  const gray = new Float32Array(112 * 112);
  let sum = 0;
  for (let i = 0; i < gray.length; i++) {
    gray[i] = 0.299 * aligned[i * 3]! + 0.587 * aligned[i * 3 + 1]! + 0.114 * aligned[i * 3 + 2]!;
    sum += gray[i]!;
  }
  const brightness = sum / gray.length;
  let lapSum = 0;
  let lapSq = 0;
  let cnt = 0;
  for (let y = 1; y < 111; y++) {
    for (let x = 1; x < 111; x++) {
      const i = y * 112 + x;
      const l = 4 * gray[i]! - gray[i - 1]! - gray[i + 1]! - gray[i - 112]! - gray[i + 112]!;
      lapSum += l;
      lapSq += l * l;
      cnt++;
    }
  }
  const blur = lapSq / cnt - (lapSum / cnt) ** 2;

  // Eye openness: contrast (std-dev) of a small patch around each eye in the
  // aligned crop, averaged. An open eye (dark iris against white sclera) is
  // high-contrast; a closed lid is smooth skin. Compared across frames, not
  // against an absolute value. YuNet gives no eyelid landmarks, so this is a
  // heuristic — see detectBlink().
  const patchStd = (cx: number, cy: number) => {
    let n = 0, sm = 0, sq = 0;
    for (let y = Math.round(cy - 6); y < Math.round(cy + 6); y++) {
      for (let x = Math.round(cx - 11); x < Math.round(cx + 11); x++) {
        const g = gray[y * 112 + x]!;
        sm += g; sq += g * g; n++;
      }
    }
    const mean = sm / n;
    return Math.sqrt(Math.max(0, sq / n - mean * mean));
  };
  const eyeOpen = (patchStd(TEMPLATE[0]!.x, TEMPLATE[0]!.y) + patchStd(TEMPLATE[1]!.x, TEMPLATE[1]!.y)) / 2;

  const faceSize = Math.min(det.box.w, det.box.h);
  const issues: string[] = [];
  if (faceSize < 80) issues.push("Move closer to the camera");
  if (brightness < 45) issues.push("Too dark — add light");
  if (brightness > 225) issues.push("Too bright — avoid glare");
  if (blur < 30) issues.push("Image is blurry — hold still");
  return { ok: issues.length === 0, issues, yaw, pitch, blur, brightness, faceSize, eyeOpen };
}

export class FaceEngineError extends Error {
  constructor(
    public code: "INVALID_IMAGE" | "NO_FACE" | "MULTIPLE_FACES" | "ENGINE_UNAVAILABLE",
    message: string
  ) {
    super(message);
  }
}

/** Detect only (cheap) — used for live camera feedback. */
export async function detectFaces(buffer: Buffer, minScore = DETECT_SCORE): Promise<{ faces: Detection[]; width: number; height: number; quality: Quality | null }> {
  return withSlot(async () => {
    try {
      const img = await decode(buffer);
      const faces = await detect(img, minScore);
      const quality = faces[0] ? assess(faces[0], alignCrop(img, faces[0].landmarks)) : null;
      return { faces, width: img.width, height: img.height, quality };
    } catch (err) {
      throw toEngineError(err);
    }
  });
}

/** Full pipeline for exactly one face in the frame. */
export async function analyzeFace(buffer: Buffer, minScore = DETECT_SCORE): Promise<FaceResult> {
  return withSlot(async () => {
    try {
      const img = await decode(buffer);
      const faces = await detect(img, minScore);
      if (faces.length === 0) throw new FaceEngineError("NO_FACE", "No face found — look at the camera");
      // `faces` is largest-first. Several faces: keep only if the largest clearly dominates, else refuse (avoids enrolling a bystander).
      if (faces.length > 1 && faces[1]!.box.w * faces[1]!.box.h > 0.35 * faces[0]!.box.w * faces[0]!.box.h) {
        throw new FaceEngineError("MULTIPLE_FACES", "More than one face in view");
      }
      const detection = faces[0]!;
      const aligned = alignCrop(img, detection.landmarks);
      const quality = assess(detection, aligned);
      const embedding = await embed(aligned);
      return { detection, quality, embedding, imageSize: { width: img.width, height: img.height } };
    } catch (err) {
      throw toEngineError(err);
    }
  });
}

function toEngineError(err: unknown): FaceEngineError {
  if (err instanceof FaceEngineError) return err;
  if (err instanceof Error && err.message === "INVALID_IMAGE") return new FaceEngineError("INVALID_IMAGE", "Could not read the image");
  console.error("[face] engine failure:", err);
  return new FaceEngineError("ENGINE_UNAVAILABLE", "Face recognition is temporarily unavailable");
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

export function embeddingToBase64(v: Float32Array): string {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64");
}
export function embeddingFromBase64(s: string): Float32Array {
  const b = Buffer.from(s, "base64");
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
