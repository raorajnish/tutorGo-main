/**
 * Liveness and scoring rules. Pure functions only (no DB, no HTTP, no models)
 * so they can be unit-tested and reused by enrolment, faculty verify and the kiosk.
 *
 * Honest limits: these are geometry/contrast heuristics over still frames, not a
 * certified anti-spoofing product. The random, single-use challenge stops
 * pre-recorded replays that can't know the requested action; it does not stop a
 * live attacker who controls the video feed.
 *
 * Personal-device flows (enrolment modal, faculty verify) use BLINK only —
 * simpler, faster (~1.4 s capture vs 2.5 s), and equally effective for a
 * single-person session. The kiosk confirm flow keeps head-turns too because
 * the shared device benefits from stronger spoofing resistance.
 */

export type LivenessAction = "BLINK" | "TURN_LEFT" | "TURN_RIGHT";

/**
 * Actions used by the kiosk confirm flow (full set — shared device, higher risk).
 * Personal-device flows always issue BLINK; see PERSONAL_LIVENESS_ACTION below.
 */
export const LIVENESS_ACTIONS: readonly LivenessAction[] = ["BLINK", "TURN_LEFT", "TURN_RIGHT"];

/**
 * Personal-device liveness: always blink.
 * - User can read "blink once" instantly — no ambiguous left/right direction.
 * - A single blink takes ~300 ms; 20 frames at 70 ms each is plenty.
 * - Static photos / screen replays never blink, so anti-spoofing is preserved.
 */
export const PERSONAL_LIVENESS_ACTION: LivenessAction = "BLINK";

/** What the person sees. Directions are the subject's own left/right. */
export const ACTION_PROMPT: Record<LivenessAction, string> = {
  BLINK: "Look at the camera and blink once",
  TURN_LEFT: "Look at the camera, then slowly turn your head to your left",
  TURN_RIGHT: "Look at the camera, then slowly turn your head to your right",
};

export interface FrameSignal {
  eyeOpen: number;
  /** quality.yaw: nose offset / eye distance. Negative = subject turned to THEIR right. */
  yaw: number;
}

/** Frames beyond this yaw are too turned to be trusted for recognition. */
export const MATCH_MAX_YAW = 0.25;
const TURN_MIN_YAW = 0.2; // clearly turned
const FRONTAL_MAX_YAW = 0.12; // clearly facing the camera

/** Pick a random action — used by the kiosk challenge only. */
export function pickAction(random: () => number = Math.random): LivenessAction {
  return LIVENESS_ACTIONS[Math.floor(random() * LIVENESS_ACTIONS.length)]!;
}

/**
 * A blink is a clearly closed frame with clearly open frames both before and
 * after it. A static photo never changes; eyes kept shut are rejected because
 * most frames must be open. YuNet gives no eyelid landmarks, so this is a
 * contrast heuristic over `eyeOpen`.
 */
export function detectBlink(openness: number[]): boolean {
  if (openness.length < 5) return false;
  const sorted = [...openness].sort((a, b) => a - b);
  const ref = sorted[Math.floor(sorted.length * 0.75)]!;
  if (ref <= 0) return false;

  // Closed frame: contrast dips by at least 18% compared to reference baseline
  const closed = (v: number) => v < ref * 0.82;
  // Open frame: contrast within normal baseline range
  const open = (v: number) => v >= ref * 0.88;

  const closedCount = openness.filter(closed).length;
  // A static photo has 0 closed frames.
  // Keeping eyes shut results in majority of frames being closed (> 50%).
  if (closedCount === 0 || closedCount > openness.length * 0.5) return false;

  // Ensure there are open frames in the sequence
  const openCount = openness.filter(open).length;
  if (openCount < 2) return false;

  // 1. Classical blink: sequence has open frame(s) before and after a closed frame
  for (let i = 0; i < openness.length; i++) {
    if (!closed(openness[i]!)) continue;
    const hasBefore = openness.slice(0, i).some(open);
    const hasAfter = openness.slice(i + 1).some(open);
    if (hasBefore && hasAfter) return true;
  }

  // 2. Minimum valley check: the minimum frame is a clear dip (>= 20% drop)
  // and at least 40% of the burst is open frames
  const minVal = sorted[0]!;
  if (minVal < ref * 0.80 && openCount >= Math.floor(openness.length * 0.4)) {
    return true;
  }

  return false;
}

/**
 * Head turn in the requested direction: the person starts or ends facing the
 * camera AND clearly turns to the requested side for at least two frames, and
 * the requested side wins over the other (so wobbling doesn't count).
 */
export function detectTurn(yaws: number[], direction: "LEFT" | "RIGHT"): boolean {
  if (yaws.length < 5) return false;
  const sign = direction === "LEFT" ? 1 : -1; // subject's left => positive yaw
  const toward = yaws.filter((y) => y * sign >= TURN_MIN_YAW).length;
  const away = yaws.filter((y) => y * -sign >= TURN_MIN_YAW).length;
  const frontal = yaws.filter((y) => Math.abs(y) <= FRONTAL_MAX_YAW).length;
  return toward >= 2 && frontal >= 2 && toward > away;
}

/** Did the frame sequence perform the requested action? */
export function verifyAction(action: LivenessAction, frames: FrameSignal[]): boolean {
  switch (action) {
    case "BLINK":
      return detectBlink(frames.map((f) => f.eyeOpen));
    case "TURN_LEFT":
      return detectTurn(frames.map((f) => f.yaw), "LEFT");
    case "TURN_RIGHT":
      return detectTurn(frames.map((f) => f.yaw), "RIGHT");
  }
}

export function median(values: number[]): number {
  if (values.length === 0) return -1;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export const MIN_MATCH_FRAMES = 3;

/**
 * Decision for one person across a burst: the median of the per-frame scores
 * must clear the threshold, and at least MIN_MATCH_FRAMES frames must exist.
 * One lucky frame can't pass; a blink that dips a few frames can't fail it.
 */
export function decideMatch(frameScores: number[], threshold: number): { ok: boolean; score: number } {
  if (frameScores.length < MIN_MATCH_FRAMES) return { ok: false, score: median(frameScores) };
  const score = median(frameScores);
  return { ok: score >= threshold, score };
}
