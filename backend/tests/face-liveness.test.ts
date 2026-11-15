import assert from "node:assert/strict";
import test from "node:test";
import { decideMatch, detectBlink, detectTurn, median, verifyAction } from "../src/face/liveness.js";

const still = Array.from({ length: 20 }, () => ({ eyeOpen: 30, yaw: 0.02 }));

test("a static photo passes no action", () => {
  assert.equal(verifyAction("BLINK", still), false);
  assert.equal(verifyAction("TURN_LEFT", still), false);
  assert.equal(verifyAction("TURN_RIGHT", still), false);
});

test("blink: closed frame between open ones", () => {
  const o = [30, 31, 30, 29, 12, 30, 31, 30, 30, 29];
  assert.equal(detectBlink(o), true);
  assert.equal(detectBlink([30, 30, 12, 12, 12, 12, 12, 12, 12, 12]), false); // eyes kept shut
});

test("realistic webcam blink with moderate contrast drop", () => {
  // Baseline ~25, dip down to ~18-19, returning to ~25
  const o = [25, 25, 26, 25, 25, 18, 17, 24, 25, 26, 25, 25];
  assert.equal(detectBlink(o), true);
});

test("blink occurring early or late in burst passes", () => {
  const early = [25, 18, 17, 25, 25, 25, 26, 25, 25, 25];
  assert.equal(detectBlink(early), true);
  const late = [25, 25, 25, 26, 25, 25, 18, 17, 25, 25];
  assert.equal(detectBlink(late), true);
});

test("turn: direction matters (negative yaw = subject's right)", () => {
  const left = [0, 0.02, 0.05, 0.15, 0.3, 0.32, 0.3, 0.1, 0.02, 0];
  assert.equal(detectTurn(left, "LEFT"), true);
  assert.equal(detectTurn(left, "RIGHT"), false);
  assert.equal(detectTurn(left.map((y) => -y), "RIGHT"), true);
});

test("a blink recording cannot satisfy a turn challenge, and vice versa", () => {
  const blink = still.map((f, i) => (i === 8 ? { ...f, eyeOpen: 10 } : f));
  assert.equal(verifyAction("BLINK", blink), true);
  assert.equal(verifyAction("TURN_LEFT", blink), false);
  const turn = still.map((f, i) => (i >= 8 && i <= 12 ? { ...f, yaw: 0.3 } : f));
  assert.equal(verifyAction("TURN_LEFT", turn), true);
  assert.equal(verifyAction("BLINK", turn), false);
});

test("wobbling both ways is not a turn", () => {
  assert.equal(detectTurn([0, 0.25, 0, -0.25, 0, 0.25, -0.25, 0], "LEFT"), false);
});

test("median decision: one lucky frame cannot pass, a few dips cannot fail", () => {
  assert.equal(median([0.1, 0.9, 0.1]), 0.1);
  assert.equal(decideMatch([0.1, 0.9, 0.1, 0.1], 0.363).ok, false);
  assert.equal(decideMatch([0.6, 0.55, 0.1, 0.5, 0.58], 0.363).ok, true);
  assert.equal(decideMatch([0.9, 0.9], 0.363).ok, false); // too few frames
});
