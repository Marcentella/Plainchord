/**
 * Is a target spot on the neck covered? Compares the spot now with the same
 * spot in a picture of the empty neck (taken when the frets are measured,
 * with the hand off the neck), both sampled in neck coordinates so the guitar
 * may have moved in between. Normalized cross-correlation: 1 = looks the
 * same as empty, near 0 or below = something is on it. Brightness changes
 * (auto-exposure) don't count, only the pattern of strings and wood.
 *
 * Experiment for /dev/camera (the "rescue" in lib/chordFingerCheck.ts), after
 * the 2026-11-19 demo. A covered spot is weak evidence on its own: a palm,
 * another finger or a shadow covers spots too.
 */
import type { Gray } from "./neckTracking";
import { imageAt, wireAt, type Calibration } from "./fretMapping.ts";
import type { Expected } from "./chordFingerCheck";

export type NeckSnapshot = { gray: Gray; cal: Calibration };

/** Below this similarity to the empty neck, a spot counts as covered. A first guess: tune it from the dev page's numbers. */
export const COVERED_BELOW = 0.5;

const ALONG = 8;
const ACROSS = 6;

function sample(gray: Gray, x: number, y: number): number {
  const { data, width, height } = gray;
  const px = Math.min(width - 1.001, Math.max(0, x * width - 0.5));
  const py = Math.min(height - 1.001, Math.max(0, y * height - 0.5));
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const fx = px - x0;
  const fy = py - y0;
  const i = y0 * width + x0;
  return (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + width] * (1 - fx) + data[i + width + 1] * fx) * fy;
}

/** The target's fret space, half a string either side of its tip's string, as ALONG × ACROSS samples. */
export function cellPatch(gray: Gray, cal: Calibration, target: Expected): Float32Array {
  const back = wireAt(target.fret - 1, cal.wires);
  const front = wireAt(target.fret, cal.wires);
  const string = target.strings[0];
  const out = new Float32Array(ALONG * ACROSS);
  for (let a = 0; a < ALONG; a++) {
    const u = back + ((front - back) * (a + 0.5)) / ALONG;
    for (let c = 0; c < ACROSS; c++) {
      const v = (string - 0.5 + (c + 0.5) / ACROSS) / 5;
      const q = imageAt(cal, u, v);
      out[a * ACROSS + c] = sample(gray, q.x, q.y);
    }
  }
  return out;
}

/**
 * Normalized cross-correlation of the empty spot `a` with the spot now `b`.
 * An empty spot with no pattern gives nothing to compare (1: no evidence of a
 * cover); a patterned one gone flat now has something plain over it (0).
 */
export function similarity(a: Float32Array, b: Float32Array): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  // Flat = under ~2 grey levels of spread.
  if (aa < 4 * n) return 1;
  if (bb < 4 * n) return 0;
  return ab / Math.sqrt(aa * bb);
}

/** How much each target spot still looks like the empty neck (null for unused fingers). */
export function targetSimilarity(empty: NeckSnapshot, gray: Gray, cal: Calibration, expected: (Expected | null)[]): (number | null)[] {
  return expected.map((target) =>
    target && target.fret >= 1 ? similarity(cellPatch(empty.gray, empty.cal, target), cellPatch(gray, cal, target)) : null,
  );
}
