import { test } from "node:test";
import assert from "node:assert/strict";
import { calibrate, isCalibration, neckUV, wireU } from "./fretMapping.ts";
import { expectedFingers } from "./chordFingerCheck.ts";
import { COVERED_BELOW, targetSimilarity } from "./neckCover.ts";
import type { Chord } from "./chords.ts";

const C: Chord = { name: "C", frets: [-1, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0] };
const W = 480;
const H = 270;
const result = calibrate([{ x: 0.2, y: 0.33 }, { x: 0.205, y: 0.4 }, { x: 0.62, y: 0.42 }, { x: 0.615, y: 0.485 }], 12);
assert.ok(isCalibration(result));
const cal = result;

/** A drawn neck: dark wood, bright fret wires, mid-grey strings; `paint` may cover parts of it. */
function neck(gain = 1, paint?: (u: number, v: number) => number | null) {
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const { x: u, y: v } = neckUV(cal, { x: (x + 0.5) / W, y: (y + 0.5) / H });
      let value = 40;
      if (Math.abs(v * 5 - Math.round(v * 5)) < 0.12) value = 140;
      for (let n = 0; n <= 12; n++) if (Math.abs(u - wireU(n)) < 0.004) value = 220;
      value = paint?.(u, v) ?? value;
      data[y * W + x] = value * gain;
    }
  return { data, width: W, height: H };
}

test("targetSimilarity: an empty neck matches itself, even darker; a covered spot doesn't", () => {
  const expected = expectedFingers(C);
  const empty = { gray: neck(), cal };
  const same = targetSimilarity(empty, neck(0.6), cal, expected);
  assert.equal(same[3], null); // the pinky isn't in a C
  for (const s of same.slice(0, 3)) assert.ok(s! > 0.95, `empty spot read ${s}`);
  // A fingertip (plain skin) over the index's spot, B string, first fret: the whole patch goes flat.
  const tip = (u: number, v: number) => (u > wireU(0) && u < wireU(1) && Math.abs(v * 5 - 4) < 0.8 ? 170 : null);
  const covered = targetSimilarity(empty, neck(1, tip), cal, expected);
  assert.ok(covered[0]! < COVERED_BELOW, `covered spot read ${covered[0]}`);
  assert.ok(covered[1]! > 0.95 && covered[2]! > 0.95);
});
