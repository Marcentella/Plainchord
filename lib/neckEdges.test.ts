import { test } from "node:test";
import assert from "node:assert/strict";
import { learnEdges, measureShift, shiftCorners } from "./neckEdges.ts";
import type { Gray } from "./neckTracking.ts";

// A dark board, slightly tilted, with bright strings, on a lighter background
// that changes along the neck (the background flips the edge's direction).
const W = 480;
const H = 270;
const CORNERS = [
  { x: 400, y: 100 }, // nut, low string
  { x: 400, y: 60 }, // nut, high string
  { x: 120, y: 130 }, // calibrated fret, low string
  { x: 120, y: 94 }, // calibrated fret, high string
];
function board(dy: number): Gray {
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = (400 - x) / 280;
      const low = 100 + 30 * t + dy;
      const high = 60 + 34 * t + dy;
      const s = (low - high) / 5;
      let v = x < 250 ? 160 : 20; // background: light, then darker than the board
      if (y > high - 0.6 * s && y < low + 0.6 * s) {
        v = 70;
        if (Math.abs(((y - high) / s) - Math.round((y - high) / s)) < 0.12 && y <= low + 0.5 && y >= high - 0.5) v = 95; // strings are faint at tracking size
      }
      data[y * W + x] = v;
    }
  }
  return { data, width: W, height: H };
}

test("measureShift: the board where the corners say reads 0, a shifted grid reads the shift back", () => {
  const model = learnEdges(board(0), CORNERS);
  assert.ok(model);
  const still = measureShift(board(0), CORNERS, model)!;
  assert.ok(Math.abs(still.nut) < 0.08 && Math.abs(still.fret) < 0.08, JSON.stringify(still)); // about one search step
  // The guitar moved 2 px toward the low string; the grid didn't.
  const moved = measureShift(board(2), CORNERS, model)!;
  const spacing = 40 / 5;
  assert.ok(Math.abs(moved.nut - 2 / spacing) < 0.08, JSON.stringify(moved));
  // The grid tilted: 0.25 spacing off at the nut only.
  const tilted = measureShift(board(0), shiftCorners(CORNERS, { nut: 0.25, fret: 0 }), model)!;
  assert.ok(tilted.nut < -0.15 && Math.abs(tilted.fret) < 0.08, JSON.stringify(tilted));
});

test("measureShift: a hand over the edges hides them", () => {
  const model = learnEdges(board(0), CORNERS)!;
  const hand = Array.from({ length: 60 }, (_, k) => ({ x: 120 + k * 5, y: 80 }));
  assert.equal(measureShift(board(2), CORNERS, model, hand, 60), null);
});

test("learnEdges: scattered texture without a long edge gives no model", () => {
  const data = new Float32Array(W * H).fill(100);
  for (let k = 0; k < 6; k++) for (let y = 40; y < 140; y++) data[y * W + 140 + k * 45] = 255;
  assert.equal(learnEdges({ data, width: W, height: H }, CORNERS), null);
});
