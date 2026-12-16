import { test } from "node:test";
import assert from "node:assert/strict";
import { NeckTracker, fitHomography, fitSimilarity, ransacHomography, seededRandom, type Gray } from "./neckTracking.ts";
import { applyHomography, solveHomography, type Vec2 } from "./fretMapping.ts";

const W = 240;
const H = 160;

/**
 * A textured stand-in for a fretboard: smooth blobs (inlays, wood grain)
 * plus thin bright lines across it (fret wires). Analytic, so a moved
 * frame is rendered exactly instead of resampled from pixels.
 */
function makeTexture(seed: number) {
  const random = seededRandom(seed);
  const blobs = Array.from({ length: 90 }, () => ({
    x: random() * W,
    y: random() * H,
    s: 1.5 + random() * 3,
    a: (random() - 0.5) * 180,
  }));
  return (x: number, y: number) => {
    let v = 100;
    for (const b of blobs) v += b.a * Math.exp(-((x - b.x) ** 2 + (y - b.y) ** 2) / (2 * b.s * b.s));
    v += 60 * Math.exp(-(((((x % 17) + 17) % 17) - 8) ** 2) / 0.8); // "fret wires"
    return v;
  };
}

/** Renders the texture moved by `motion` (reference -> frame), with an optional occluder drawn on top. */
function render(texture: (x: number, y: number) => number, motion: number[], occluder?: { x: number; y: number; r: number }): Gray {
  const back = solveHomography(
    [0, 1, 2, 3].map((i) => applyHomography(motion, CORNERS[i])),
    CORNERS,
  )!;
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (occluder && Math.hypot(x - occluder.x, y - occluder.y) < occluder.r) {
        data[y * W + x] = 230 + 20 * Math.sin(x * 0.7) * Math.cos(y * 0.6); // textured "hand"
        continue;
      }
      const s = applyHomography(back, { x, y });
      data[y * W + x] = texture(s.x, s.y);
    }
  }
  return { data, width: W, height: H };
}

const CORNERS: Vec2[] = [
  { x: 40, y: 60 },
  { x: 42, y: 100 },
  { x: 190, y: 55 },
  { x: 188, y: 102 },
];

/** A held guitar's motion, scaled by t (0 = identity): turning, sliding, and drifting a little nearer. */
function motionAt(t: number): number[] {
  const angle = 0.04 * t;
  const k = 1 + 0.01 * t;
  const cos = k * Math.cos(angle);
  const sin = k * Math.sin(angle);
  const cx = W / 2;
  const cy = H / 2;
  return [cos, -sin, cx - cos * cx + sin * cy + 6 * t, sin, cos, cy - sin * cx - cos * cy + 3 * t, 0, 0, 1];
}

function cornerError(found: Vec2[], motion: number[]): number {
  return Math.max(...CORNERS.map((c, i) => {
    const truth = applyHomography(motion, c);
    return Math.hypot(found[i].x - truth.x, found[i].y - truth.y);
  }));
}

test("fitHomography: least squares over noisy pairs beats any 4 of them", () => {
  const random = seededRandom(9);
  const truth = motionAt(1);
  const from = Array.from({ length: 50 }, () => ({ x: random() * W, y: random() * H }));
  const to = from.map((p) => {
    const q = applyHomography(truth, p);
    return { x: q.x + (random() - 0.5) * 0.6, y: q.y + (random() - 0.5) * 0.6 }; // ±0.3 px noise
  });
  const fit = fitHomography(from, to)!;
  assert.ok(cornerError(CORNERS.map((c) => applyHomography(fit, c)), truth) < 0.2);
});

test("fitSimilarity: recovers a turn + slide + scale exactly, and can't twist", () => {
  const random = seededRandom(4);
  const truth = motionAt(2);
  const from = Array.from({ length: 20 }, () => ({ x: random() * W, y: random() * H }));
  const fit = fitSimilarity(from, from.map((p) => applyHomography(truth, p)))!;
  assert.ok(cornerError(CORNERS.map((c) => applyHomography(fit, c)), truth) < 1e-6);
  assert.equal(fit[6], 0);
  assert.equal(fit[7], 0);
});

test("NeckTracker: a hand covering most of the neck doesn't twist it, with camera noise", () => {
  // The real-camera failure: only a small cluster of points stays visible,
  // and with sensor noise an 8-DOF fit turned it into a rotation of the
  // whole grid (25 px of corner drift on this scene) while the guitar didn't
  // move. Without noise both fits look perfect, which is why it needs some.
  const texture = makeTexture(13);
  const noise = seededRandom(99);
  const noisy = (g: Gray): Gray => ({ ...g, data: g.data.map((v) => v + (noise() - 0.5) * 16) }); // ±8 gray levels
  const tracker = new NeckTracker(noisy(render(texture, motionAt(0))), CORNERS, [], seededRandom(8));
  const hand = { x: 150, y: 80, r: 60 };
  const landmarks = Array.from({ length: 16 }, (_, k) => ({
    x: hand.x + hand.r * Math.cos((k * Math.PI) / 8),
    y: hand.y + hand.r * Math.sin((k * Math.PI) / 8),
  }));
  let error = 0;
  for (let f = 1; f <= 30; f++) {
    const result = tracker.update(noisy(render(texture, motionAt(0), hand)), landmarks);
    assert.ok(result.corners, `lost the neck at frame ${f}`);
    error = Math.max(error, cornerError(result.corners!, motionAt(0)));
  }
  assert.ok(error < 2, `corners drifted ${error.toFixed(2)} px under a big hand`);
});

test("ransacHomography: recovers the motion with a third of the matches wrong", () => {
  const random = seededRandom(1);
  const truth = motionAt(1);
  const from = Array.from({ length: 60 }, () => ({ x: random() * W, y: random() * H }));
  const to = from.map((p, i) => (i % 3 === 0 ? { x: random() * W, y: random() * H } : applyHomography(truth, p)));
  const fit = ransacHomography(from, to, seededRandom(2))!;
  assert.ok(fit);
  assert.ok(cornerError(CORNERS.map((c) => applyHomography(fit.h, c)), truth) < 0.01);
  assert.equal(fit.inliers.filter(Boolean).length, 40);
});

test("NeckTracker: follows a neck that turns and slides over 12 frames", () => {
  const texture = makeTexture(7);
  const tracker = new NeckTracker(render(texture, motionAt(0)), CORNERS, [], seededRandom(3));
  assert.ok(tracker.featureCount >= 20, `only ${tracker.featureCount} features`);
  let last = null;
  for (let f = 1; f <= 12; f++) {
    const result = tracker.update(render(texture, motionAt(f / 4)));
    assert.ok(result.corners, `lost the neck at frame ${f}`);
    last = { corners: result.corners!, motion: motionAt(f / 4) };
  }
  const error = cornerError(last!.corners, last!.motion);
  assert.ok(error < 0.5, `corners off by ${error.toFixed(2)} px after 12 frames`);
});

test("NeckTracker: a hand sliding across the neck the other way doesn't drag the fit", () => {
  const texture = makeTexture(11);
  const tracker = new NeckTracker(render(texture, motionAt(0)), CORNERS, [], seededRandom(5));
  let error = Infinity;
  for (let f = 1; f <= 12; f++) {
    // The neck drifts right; the "hand" moves left across it, ending over the nut end.
    const hand = { x: 160 - 9 * f, y: 80, r: 22 };
    // The real page passes all 21 hand landmarks; a ring of points stands in for them.
    const landmarks = [{ x: hand.x, y: hand.y }, ...Array.from({ length: 8 }, (_, k) => ({
      x: hand.x + hand.r * Math.cos((k * Math.PI) / 4),
      y: hand.y + hand.r * Math.sin((k * Math.PI) / 4),
    }))];
    const result = tracker.update(render(texture, motionAt(f / 5), hand), landmarks);
    assert.ok(result.corners, `lost the neck at frame ${f}`);
    error = cornerError(result.corners!, motionAt(f / 5));
  }
  assert.ok(error < 0.6, `corners off by ${error.toFixed(2)} px with a hand over the neck`);
});

test("NeckTracker: a neck lost from view is picked up again when put back near where it was", () => {
  const texture = makeTexture(7);
  const tracker = new NeckTracker(render(texture, motionAt(0)), CORNERS, [], seededRandom(3));
  for (let f = 1; f <= 8; f++) assert.ok(tracker.update(render(texture, motionAt(f / 4))).corners);
  // Out of view for a while: every point is lost.
  const blank: Gray = { data: new Float32Array(W * H).fill(90), width: W, height: H };
  for (let f = 0; f < 5; f++) assert.equal(tracker.update(blank).corners, null);
  assert.equal(tracker.featureCount, 0);
  // Back, a little off from where it left (motionAt(2) when lost, now 2.6: ~4 px and a slight turn).
  const result = tracker.update(render(texture, motionAt(2.6)));
  assert.ok(result.corners, "not picked up again");
  const error = cornerError(result.corners!, motionAt(2.6));
  assert.ok(error < 0.8, `corners off by ${error.toFixed(2)} px after picking it up`);
  // And it keeps following from there.
  const next = tracker.update(render(texture, motionAt(2.8)));
  assert.ok(next.corners && cornerError(next.corners, motionAt(2.8)) < 0.8);
});

test("NeckTracker: a frame with nothing like the neck reports it lost instead of guessing", () => {
  const tracker = new NeckTracker(render(makeTexture(7), motionAt(0)), CORNERS, [], seededRandom(3));
  const blank: Gray = { data: new Float32Array(W * H).fill(90), width: W, height: H };
  assert.equal(tracker.update(blank).corners, null);
});

/** A guitar put back far from where it was calibrated (a photo, then the player back in position): turned, slid, nearer. */
function jump(angle: number, dx: number, dy: number, k: number): number[] {
  const cos = k * Math.cos(angle);
  const sin = k * Math.sin(angle);
  const cx = W / 2;
  const cy = H / 2;
  return [cos, -sin, cx - cos * cx + sin * cy + dx, sin, cos, cy - sin * cx - cos * cy + dy, 0, 0, 1];
}

test("NeckTracker: a neck that jumped far off (calibrated on a photo) is found again by the whole-frame search", () => {
  const texture = makeTexture(7);
  for (const motion of [jump(0.17, 30, -18, 1.05), jump(-0.25, -25, 15, 0.92), jump(0.05, 45, 20, 1.1)]) {
    const tracker = new NeckTracker(render(texture, motionAt(0)), CORNERS, [], seededRandom(3));
    let result = tracker.update(render(texture, motion));
    // Within a few frames of it settling there.
    for (let f = 0; f < 3 && !result.corners; f++) result = tracker.update(render(texture, motion));
    assert.ok(result.corners, "not found again");
    const error = cornerError(result.corners!, motion);
    assert.ok(error < 1, `corners off by ${error.toFixed(2)} px after the jump`);
  }
});

test("NeckTracker: the whole-frame search doesn't lock onto a different picture", () => {
  const tracker = new NeckTracker(render(makeTexture(7), motionAt(0)), CORNERS, [], seededRandom(3));
  const other = render(makeTexture(99), motionAt(0));
  for (let f = 0; f < 12; f++) assert.equal(tracker.update(other).corners, null);
});

test("NeckTracker: after a jump it lands on the right fret, not one over (frets shrink by a fixed ratio)", () => {
  // Real fret spacing from the nut (x 40) to fret 12 (x 190), six strings, a
  // headstock with tuners behind the nut, single inlays at 3-9 and a double at 12.
  const random = seededRandom(5);
  const wireX = (n: number) => 40 + 300 * (1 - 2 ** (-n / 12));
  const tuners = Array.from({ length: 12 }, () => ({ x: 5 + random() * 30, y: 58 + random() * 46, s: 1.5 + random() * 2 }));
  const inlays = [3, 5, 7, 9].map((n) => ({ x: (wireX(n - 1) + wireX(n)) / 2, y: 80 })).concat(
    [70, 90].map((y) => ({ x: (wireX(11) + wireX(12)) / 2, y })),
  );
  const texture = (x: number, y: number) => {
    let v = 60;
    if (y < 58 || y > 104) return v + 10 * Math.sin(x * 0.05) * Math.cos(y * 0.07); // background, gently shaded
    if (x < 40) {
      for (const t of tuners) v += 120 * Math.exp(-((x - t.x) ** 2 + (y - t.y) ** 2) / (2 * t.s * t.s));
      return v + 40;
    }
    for (let n = 0; n <= 22; n++) v += (n === 0 ? 140 : 90) * Math.exp(-((x - wireX(n)) ** 2) / 0.8);
    for (let s = 0; s < 6; s++) v += 50 * Math.exp(-((y - (62 + 8 * s)) ** 2) / 0.6);
    for (const d of inlays) v += 100 * Math.exp(-((x - d.x) ** 2 + (y - d.y) ** 2) / 6);
    return v;
  };
  for (const motion of [jump(0.12, 25, -10, 1.04), jump(-0.1, -20, 12, 0.95)]) {
    const tracker = new NeckTracker(render(texture, motionAt(0)), CORNERS, [], seededRandom(3));
    tracker.expectJump(); // as after a calibration on a photo
    let result = tracker.update(render(texture, motion));
    for (let f = 0; f < 3 && !result.corners; f++) result = tracker.update(render(texture, motion));
    assert.ok(result.corners, "not found again");
    const error = cornerError(result.corners!, motion);
    assert.ok(error < 1.5, `corners off by ${error.toFixed(2)} px (a fret over is ~10 px at the nut)`);
  }
  // A real quick move nearer (6 % in one frame, the same step as one fret over) isn't
  // trusted frame to frame, but the search finds it at once: the guitar is still followed.
  const tracker = new NeckTracker(render(texture, motionAt(0)), CORNERS, [], seededRandom(3));
  const nearer = jump(0, 0, 0, 1.06);
  const result = tracker.update(render(texture, nearer));
  assert.ok(result.corners, "a real move nearer was dropped");
  assert.ok(cornerError(result.corners!, nearer) < 1.5, `off by ${cornerError(result.corners!, nearer).toFixed(2)} px after moving nearer`);
});
