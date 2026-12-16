/**
 * Follows the guitar neck after a one-time calibration (plan: Step 2b), so
 * the player doesn't have to hold the guitar still. Pure math on grayscale
 * frames (no DOM), tested under node:test with synthetic images.
 *
 * 1. Shi-Tomasi corners inside the calibrated neck area (string/fret
 *    crossings, inlay dots), away from the fretting hand.
 * 2. Pyramidal Lucas-Kanade optical flow follows each one frame to frame,
 *    with a forward-backward check: a point that doesn't track back to where
 *    it started is dropped.
 * 3. RANSAC fits the motion from each point's position in the calibration
 *    frame to where it is now: a similarity (move, rotate, scale — no
 *    twist, see fitSimilarity). Points dragged along by moving fingers
 *    disagree with the neck's motion and are left out as outliers.
 * 4. That motion moves the four calibration corners; the calibration's own
 *    perspective rides along unchanged.
 *
 * 5. Lost (the neck left the view, or the hand hid it): every frame, the
 *    calibration frame's points are searched for again around where the
 *    neck last was, so putting the guitar back picks it up without
 *    recalibrating (reacquire). Further off than optical flow reaches (a
 *    calibration made on a photo, then the player back in position), a
 *    coarse search over the whole frame proposes where it went (search).
 *
 * 6. Edge anchor (neckEdges.ts, experiment, off unless `anchored`): the fretboard's long edges, learned on the
 *    calibration frame, are looked for again each frame; how far across the
 *    neck they are from the tracked corners nudges a correction on top of
 *    the fit, so drift across the strings can't build up.
 *
 * Every frame is matched against the calibration frame, not the previous
 * one, so the error doesn't pile up frame after frame. Coordinates here are
 * pixels of the (downscaled) tracking image.
 */
import { applyHomography, solveHomography, type Homography, type Vec2 } from "./fretMapping.ts";
import { learnEdges, measureShift, shiftCorners, type EdgeModel } from "./neckEdges.ts";

export type Gray = { data: Float32Array; width: number; height: number };

const LEVELS = 3; // pyramid levels: each halves the size, so ~8× the motion range of one level
const WINDOW_RADIUS = 4; // 9×9 LK window
const LK_ITERATIONS = 12;
const LK_EPSILON = 0.01;
const FORWARD_BACKWARD_MAX = 1; // px a point may miss its start by when tracked back
const MAX_FEATURES = 80;
const MIN_DISTANCE = 7; // px between chosen corners
const CORNER_QUALITY = 0.03; // share of the strongest corner's score a corner needs
const HAND_EXCLUSION = 18; // px around each hand landmark where no feature is picked
const REDETECT_BELOW = 30; // tracked points left before topping them up
const RANSAC_ITERATIONS = 250;
const RANSAC_THRESHOLD = 2; // px
const MIN_INLIERS = 10;
const MIN_INLIER_SHARE = 0.4;
/** New points are only added while the fit is this trustworthy: their calibration-frame
 *  position comes from the fit, so adding them from a shaky fit bakes its error in. */
const REDETECT_MIN_INLIERS = 12;
const REDETECT_MAX_RESIDUAL = 0.75; // px, mean
/** Share of each frame's measured edge offset the anchor's correction moves by, and its limit (string spacings). */
const ANCHOR_GAIN = 0.3;
const ANCHOR_MAX = 1.5;
/** Edge offsets within this (string spacings) are left alone: the flow fit is finer than the
 *  edge measurement (±0.03-0.1 on own videos), so the anchor only steps in on real drift. */
const ANCHOR_DEADBAND = 0.1;

/** Largest change of size between two fits taken as the guitar moving. The fretboard one fret
 *  over is the same picture 5.9 % bigger or smaller (2^(1/12)): a fit that steps by about that
 *  has slid along the repeating wires (seen live, 2026-12-15: the grid's nut on the 1st fret). */
const MAX_SCALE_STEP = 0.03;
const scaleOf = (h: Homography) => Math.hypot(h[0], h[3]);
const scaleStep = (a: Homography, b: Homography) => Math.abs(scaleOf(a) / scaleOf(b) - 1);

/** Whole-frame search when lost, on the coarsest pyramid level: one costs tens of ms, so every few lost frames. */
const SEARCH_EVERY = 6;
const SEARCH_POINTS = 120; // template samples
const SEARCH_ANGLE_STEP = (3 * Math.PI) / 180;
const SEARCH_ANGLES = 8; // each way: ±24°
const SEARCH_SCALES = [0.87, 0.93, 1, 1.07, 1.15];
const SEARCH_STEP = 2; // px between tried positions on that level
/** Share of the template that must land in frame and off the hand for a position to count. */
const SEARCH_MIN_SHARE = 0.6;
/** Best few distinct proposals checked with optical flow (the frets repeat, so the top one can be a fret off). */
const SEARCH_CANDIDATES = 4;

// ---------------------------------------------------------------- images

function at(g: Gray, x: number, y: number): number {
  const xi = Math.min(g.width - 1, Math.max(0, x));
  const yi = Math.min(g.height - 1, Math.max(0, y));
  return g.data[yi * g.width + xi];
}

/** Bilinear sample, edges clamped. */
export function sample(g: Gray, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const a = at(g, x0, y0);
  const b = at(g, x0 + 1, y0);
  const c = at(g, x0, y0 + 1);
  const d = at(g, x0 + 1, y0 + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Half size, 2×2 average. Floor of the size: every source pixel read is in range, no clamping. */
function downsample(g: Gray): Gray {
  const width = Math.max(1, Math.floor(g.width / 2));
  const height = Math.max(1, Math.floor(g.height / 2));
  const data = new Float32Array(width * height);
  const src = g.data;
  const w = g.width;
  for (let y = 0; y < height; y++) {
    const row = 2 * y * w;
    for (let x = 0; x < width; x++) {
      const i = row + 2 * x;
      data[y * width + x] = (src[i] + src[i + 1] + src[i + w] + src[i + w + 1]) / 4;
    }
  }
  return { data, width, height };
}

/**
 * Central-difference gradients. These two passes over every pixel of every
 * pyramid level are most of a tracking frame's cost, so the interior is read
 * by direct index; only the one-pixel border goes through the clamped `at`.
 */
function gradients(g: Gray): { gx: Gray; gy: Gray } {
  const { width: w, height: h, data: d } = g;
  const gx = new Float32Array(d.length);
  const gy = new Float32Array(d.length);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      gx[i] = (d[i + 1] - d[i - 1]) / 2;
      gy[i] = (d[i + w] - d[i - w]) / 2;
    }
  }
  for (let x = 0; x < w; x++) {
    for (const y of [0, h - 1]) {
      gx[y * w + x] = (at(g, x + 1, y) - at(g, x - 1, y)) / 2;
      gy[y * w + x] = (at(g, x, y + 1) - at(g, x, y - 1)) / 2;
    }
  }
  for (let y = 0; y < h; y++) {
    for (const x of [0, w - 1]) {
      gx[y * w + x] = (at(g, x + 1, y) - at(g, x - 1, y)) / 2;
      gy[y * w + x] = (at(g, x, y + 1) - at(g, x, y - 1)) / 2;
    }
  }
  return { gx: { data: gx, width: w, height: h }, gy: { data: gy, width: w, height: h } };
}

type Level = { image: Gray; gx: Gray; gy: Gray };
export type Pyramid = Level[];

export function buildPyramid(frame: Gray): Pyramid {
  const levels: Pyramid = [];
  let image = frame;
  for (let l = 0; l < LEVELS; l++) {
    levels.push({ image, ...gradients(image) });
    image = downsample(image);
  }
  return levels;
}

// ---------------------------------------------------------- corners (1)

/** Is p inside the convex polygon (any winding)? */
function insideConvex(p: Vec2, poly: Vec2[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (c !== 0) {
      if (sign === 0) sign = Math.sign(c);
      else if (Math.sign(c) !== sign) return false;
    }
  }
  return true;
}

/**
 * Shi-Tomasi: the smaller eigenvalue of the 5×5 structure tensor. Large
 * only where the image changes in two directions (a corner) — not along a
 * single edge, where optical flow can't tell motion along the edge apart.
 */
export function findCorners(level: Level, region: Vec2[], exclude: Vec2[], keep: Vec2[] = []): Vec2[] {
  const { image, gx, gy } = level;
  const xs = region.map((p) => p.x);
  const ys = region.map((p) => p.y);
  const x0 = Math.max(3, Math.floor(Math.min(...xs)));
  const x1 = Math.min(image.width - 4, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(3, Math.floor(Math.min(...ys)));
  const y1 = Math.min(image.height - 4, Math.ceil(Math.max(...ys)));
  const candidates: { p: Vec2; score: number }[] = [];
  let best = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = { x, y };
      if (!insideConvex(p, region)) continue;
      if (exclude.some((e) => Math.hypot(e.x - x, e.y - y) < HAND_EXCLUSION)) continue;
      let a = 0;
      let b = 0;
      let c = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const ix = at(gx, x + dx, y + dy);
          const iy = at(gy, x + dx, y + dy);
          a += ix * ix;
          b += ix * iy;
          c += iy * iy;
        }
      }
      const score = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b);
      if (score > 0) {
        candidates.push({ p, score });
        best = Math.max(best, score);
      }
    }
  }
  candidates.sort((m, n) => n.score - m.score);
  const chosen: Vec2[] = [];
  const taken = [...keep];
  for (const { p, score } of candidates) {
    if (score < CORNER_QUALITY * best || chosen.length + keep.length >= MAX_FEATURES) break;
    if (taken.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < MIN_DISTANCE)) continue;
    chosen.push(p);
    taken.push(p);
  }
  return chosen;
}

// ------------------------------------------------------ optical flow (2)

/**
 * Pyramidal Lucas-Kanade (Bouguet's formulation): solve for the
 * displacement that best matches a 9×9 window around `p` in `from` with
 * `to`, coarse level first, each level refining the one above. null when
 * the window has no texture to lock onto or the point leaves the frame.
 */
/** `guess`: where to start looking in `to` (default: where p is), for a jump too big to find from p itself. */
function lucasKanade(from: Pyramid, to: Pyramid, p: Vec2, guess: Vec2 = p): Vec2 | null {
  // The guess enters at the coarsest level, which doubles it back up on the way down.
  let gx = (guess.x - p.x) / 2 ** (from.length - 1);
  let gy = (guess.y - p.y) / 2 ** (from.length - 1);
  for (let l = from.length - 1; l >= 0; l--) {
    const scale = 2 ** l;
    const px = p.x / scale;
    const py = p.y / scale;
    const { image: I, gx: Ix, gy: Iy } = from[l];
    const J = to[l].image;
    let gxx = 0;
    let gxy = 0;
    let gyy = 0;
    const patch: [number, number, number][] = [];
    for (let dy = -WINDOW_RADIUS; dy <= WINDOW_RADIUS; dy++) {
      for (let dx = -WINDOW_RADIUS; dx <= WINDOW_RADIUS; dx++) {
        const ix = sample(Ix, px + dx, py + dy);
        const iy = sample(Iy, px + dx, py + dy);
        gxx += ix * ix;
        gxy += ix * iy;
        gyy += iy * iy;
        patch.push([sample(I, px + dx, py + dy), ix, iy]);
      }
    }
    const det = gxx * gyy - gxy * gxy;
    if (det < 1e-6) return null;
    let vx = 0;
    let vy = 0;
    for (let k = 0; k < LK_ITERATIONS; k++) {
      let bx = 0;
      let by = 0;
      let i = 0;
      for (let dy = -WINDOW_RADIUS; dy <= WINDOW_RADIUS; dy++) {
        for (let dx = -WINDOW_RADIUS; dx <= WINDOW_RADIUS; dx++, i++) {
          const [value, ix, iy] = patch[i];
          const diff = value - sample(J, px + dx + gx + vx, py + dy + gy + vy);
          bx += diff * ix;
          by += diff * iy;
        }
      }
      const ux = (gyy * bx - gxy * by) / det;
      const uy = (gxx * by - gxy * bx) / det;
      vx += ux;
      vy += uy;
      if (Math.hypot(ux, uy) < LK_EPSILON) break;
    }
    if (l > 0) {
      gx = 2 * (gx + vx);
      gy = 2 * (gy + vy);
    } else {
      gx += vx;
      gy += vy;
    }
  }
  const q = { x: p.x + gx, y: p.y + gy };
  const { width, height } = from[0].image;
  return q.x >= 0 && q.y >= 0 && q.x < width && q.y < height ? q : null;
}

// ----------------------------------------------------------- RANSAC (3)

/** Small deterministic PRNG (mulberry32), so RANSAC is reproducible in tests. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Fit = { h: Homography; inliers: boolean[]; residual: number };

/** 3×3 row-major product. */
function multiply(a: number[], b: number[]): number[] {
  const out = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return out;
}

/** Solves the square system m·x = v (Gaussian elimination, partial pivoting); null if singular. */
function solveLinear(m: number[][], v: number[]): number[] | null {
  const n = v.length;
  const a = m.map((row, i) => [...row, v[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = a[row][col] / a[col][col];
      for (let k = col; k <= n; k++) a[row][k] -= f * a[col][k];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

/** Hartley normalization: centroid to the origin, mean distance √2. Returns the transform and its inverse. */
function normalization(points: Vec2[]): { t: number[]; inverse: number[] } {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const mean = points.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / points.length || 1;
  const k = Math.SQRT2 / mean;
  return { t: [k, 0, -k * cx, 0, k, -k * cy, 0, 0, 1], inverse: [1 / k, 0, cx, 0, 1 / k, cy, 0, 0, 1] };
}

/**
 * Least-squares homography over all given pairs (normalized DLT, h33 = 1,
 * solved through the 8×8 normal equations). RANSAC's winning model comes
 * from just 4 points and carries their noise; refitting on every inlier
 * averages it out.
 */
export function fitHomography(from: Vec2[], to: Vec2[]): Homography | null {
  if (from.length < 4) return null;
  const nf = normalization(from);
  const nt = normalization(to);
  const ata = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const atb = new Array(8).fill(0);
  from.forEach((p0, i) => {
    const p = applyHomography(nf.t, p0);
    const q = applyHomography(nt.t, to[i]);
    const rows: [number[], number][] = [
      [[p.x, p.y, 1, 0, 0, 0, -p.x * q.x, -p.y * q.x], q.x],
      [[0, 0, 0, p.x, p.y, 1, -p.x * q.y, -p.y * q.y], q.y],
    ];
    for (const [row, rhs] of rows) {
      for (let r = 0; r < 8; r++) {
        atb[r] += row[r] * rhs;
        for (let c = 0; c < 8; c++) ata[r][c] += row[r] * row[c];
      }
    }
  });
  const h = solveLinear(ata, atb);
  if (!h) return null;
  const out = multiply(nt.inverse, multiply([...h, 1], nf.t));
  return out.map((v) => v / out[8]);
}

function inliersOf(h: Homography, from: Vec2[], to: Vec2[]): { inliers: boolean[]; residual: number } {
  let total = 0;
  let count = 0;
  const inliers = from.map((p, i) => {
    const q = applyHomography(h, p);
    const e = Math.hypot(q.x - to[i].x, q.y - to[i].y);
    const ok = e < RANSAC_THRESHOLD;
    if (ok) {
      total += e;
      count++;
    }
    return ok;
  });
  return { inliers, residual: count ? total / count : Infinity };
}

/** The homography most correspondences agree on, refit on all of them; null when too few agree. */
/**
 * Least-squares similarity (rotation + uniform scale + translation, 4 DOF),
 * closed form (Umeyama in 2D). The neck tracker uses this instead of a full
 * homography: with the hand covering most of the neck, the points left sit
 * in one small cluster, and 8 DOF "explain" their noise as a twist of the
 * whole neck (first real test of Step 3: the grid rotated counter-clockwise
 * whenever the hand covered it, with the guitar barely moving). A guitar in
 * the player's hands slides, turns and moves nearer or farther — a
 * similarity, applied on top of the calibration's own perspective.
 */
export function fitSimilarity(from: Vec2[], to: Vec2[]): Homography | null {
  const n = from.length;
  if (n < 2) return null;
  const cf = { x: from.reduce((s, p) => s + p.x, 0) / n, y: from.reduce((s, p) => s + p.y, 0) / n };
  const ct = { x: to.reduce((s, p) => s + p.x, 0) / n, y: to.reduce((s, p) => s + p.y, 0) / n };
  let a = 0;
  let b = 0;
  let norm = 0;
  for (let i = 0; i < n; i++) {
    const px = from[i].x - cf.x;
    const py = from[i].y - cf.y;
    const qx = to[i].x - ct.x;
    const qy = to[i].y - ct.y;
    a += px * qx + py * qy;
    b += px * qy - py * qx;
    norm += px * px + py * py;
  }
  if (norm < 1e-9) return null;
  const c = a / norm; // scale · cos(angle)
  const s = b / norm; // scale · sin(angle)
  return [c, -s, ct.x - c * cf.x + s * cf.y, s, c, ct.y - s * cf.x - c * cf.y, 0, 0, 1];
}

type Model = { sample: number; fromSample: (from: Vec2[], to: Vec2[]) => Homography | null; refit: (from: Vec2[], to: Vec2[]) => Homography | null };
const HOMOGRAPHY: Model = { sample: 4, fromSample: solveHomography, refit: fitHomography };
const SIMILARITY: Model = { sample: 2, fromSample: fitSimilarity, refit: fitSimilarity };

export function ransacHomography(from: Vec2[], to: Vec2[], random: () => number = Math.random): Fit | null {
  return ransac(HOMOGRAPHY, from, to, random);
}

export function ransacSimilarity(from: Vec2[], to: Vec2[], random: () => number = Math.random): Fit | null {
  return ransac(SIMILARITY, from, to, random);
}

function ransac(model: Model, from: Vec2[], to: Vec2[], random: () => number): Fit | null {
  const n = from.length;
  if (n < MIN_INLIERS) return null;
  let best: Fit | null = null;
  let bestCount = 0;
  for (let it = 0; it < RANSAC_ITERATIONS; it++) {
    const picks = new Set<number>();
    while (picks.size < model.sample) picks.add(Math.floor(random() * n));
    const idx = [...picks];
    const h = model.fromSample(
      idx.map((i) => from[i]),
      idx.map((i) => to[i]),
    );
    if (!h) continue;
    const { inliers, residual } = inliersOf(h, from, to);
    const count = inliers.filter(Boolean).length;
    if (count > bestCount) {
      bestCount = count;
      best = { h, inliers, residual };
    }
  }
  if (!best || bestCount < MIN_INLIERS || bestCount < MIN_INLIER_SHARE * n) return null;
  // Refit on the consensus, then once more on the consensus of the refit.
  for (let round = 0; round < 2; round++) {
    const keep = best.inliers;
    const refit = model.refit(
      from.filter((_, i) => keep[i]),
      to.filter((_, i) => keep[i]),
    );
    if (!refit) break;
    const scored = inliersOf(refit, from, to);
    if (scored.inliers.filter(Boolean).length < MIN_INLIERS) break;
    best = { h: refit, ...scored };
  }
  return best;
}

// --------------------------------------------------------------- tracker

type Feature = { reference: Vec2; current: Vec2 };
export type TrackResult = {
  /** Calibration corners where the neck is now (tracking pixels), or null when the neck is lost. */
  corners: Vec2[] | null;
  tracked: number;
  inliers: number;
};

export class NeckTracker {
  private features: Feature[];
  private previous: Pyramid;
  private referenceCorners: Vec2[];
  private random: () => number;
  /** The calibration frame and the points first found in it: what reacquiring searches for. */
  private reference: Pyramid;
  private referencePoints: Vec2[];
  /** Calibration frame -> where the neck last was, from the last good fit. */
  private lastGood: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  private edges: EdgeModel | null;
  /** The edge anchor, a /dev/camera experiment: off by default, it was neutral with the
   *  refiner and cost 6 points of chords without it on own videos (which don't drift). */
  anchored = false;
  /** Correction across the neck on top of the fit, string spacings at the nut and the calibrated fret. */
  private across = { nut: 0, fret: 0 };
  /** The calibration frame's neck area on the coarsest level, for the whole-frame search. */
  private template: Template;
  private lostFrames = 0;
  /** Set by expectJump(): until the neck is found, every look is a full one (see reacquire). */
  private jumped = false;

  /** `corners`: the four calibration corners in the calibration frame; `exclude`: hand landmarks to keep features off. */
  constructor(frame: Gray, corners: Vec2[], exclude: Vec2[] = [], random: () => number = Math.random) {
    this.previous = buildPyramid(frame);
    this.referenceCorners = corners;
    this.random = random;
    this.features = findCorners(this.previous[0], neckRegion(corners), exclude).map((p) => ({ reference: p, current: p }));
    this.reference = this.previous;
    this.referencePoints = this.features.map((f) => f.reference);
    this.edges = learnEdges(frame, corners);
    this.template = makeTemplate(this.reference[LEVELS - 1].image, neckRegion(corners).map((p) => ({ x: p.x / 2 ** (LEVELS - 1), y: p.y / 2 ** (LEVELS - 1) })));
  }

  /** The fit's corners with the edge anchor's correction, nudged toward where the board's edges are now. */
  private anchor(frame: Gray, fitted: Vec2[], exclude: Vec2[]): Vec2[] {
    if (!this.anchored) {
      this.across = { nut: 0, fret: 0 };
      return fitted;
    }
    const shifted = shiftCorners(fitted, this.across);
    const off = this.edges && measureShift(frame, shifted, this.edges, exclude, HAND_EXCLUSION);
    if (!off) return shifted;
    const nudge = (v: number, d: number) =>
      Math.max(-ANCHOR_MAX, Math.min(ANCHOR_MAX, v + ANCHOR_GAIN * Math.sign(d) * Math.max(0, Math.abs(d) - ANCHOR_DEADBAND)));
    this.across = { nut: nudge(this.across.nut, off.nut), fret: nudge(this.across.fret, off.fret) };
    return shiftCorners(fitted, this.across);
  }

  get featureCount(): number {
    return this.features.length;
  }

  /** Where the tracked points are now (tracking pixels), for drawing them. */
  get points(): Vec2[] {
    return this.features.map((f) => f.current);
  }

  /**
   * The next frames are far from the last one (calibrated on a photo, the
   * player back in position): skip frame-to-frame tracking until the neck is
   * found. Tracked across a big jump, every point can slide the same number
   * of frets along the repeating wires and still agree with the others: a
   * confident fit, frets off.
   */
  expectJump() {
    this.jumped = true;
    this.lostFrames = 0;
  }

  update(frame: Gray, exclude: Vec2[] = []): TrackResult {
    const next = buildPyramid(frame);
    if (this.jumped) {
      this.previous = next;
      const result = this.reacquire(frame, next, [], exclude);
      if (result.corners) this.jumped = false;
      return result;
    }
    const kept: Feature[] = [];
    for (const f of this.features) {
      const forward = lucasKanade(this.previous, next, f.current);
      if (!forward) continue;
      const backward = lucasKanade(next, this.previous, forward);
      if (!backward || Math.hypot(backward.x - f.current.x, backward.y - f.current.y) > FORWARD_BACKWARD_MAX) continue;
      kept.push({ reference: f.reference, current: forward });
    }
    this.previous = next;

    const fit = ransacSimilarity(
      kept.map((f) => f.reference),
      kept.map((f) => f.current),
      this.random,
    );
    // A size jump is a slide along the frets, not the guitar: looked for again instead.
    if (!fit || scaleStep(fit.h, this.lastGood) > MAX_SCALE_STEP) return this.reacquire(frame, next, kept, exclude);
    this.lastGood = fit.h;
    this.lostFrames = 0;
    // Points that disagree with the neck's motion were on a finger or lost
    // their match: drop them for good.
    this.features = kept.filter((_, i) => fit.inliers[i]);
    const fitted = this.referenceCorners.map((c) => applyHomography(fit.h, c));

    const inlierCount = fit.inliers.filter(Boolean).length;
    if (this.features.length < REDETECT_BELOW && inlierCount >= REDETECT_MIN_INLIERS && fit.residual <= REDETECT_MAX_RESIDUAL) {
      // Top up from what's visible now; their calibration-frame position is
      // where the current fit says they came from (the fit's own corners: the
      // anchor's correction rides on top of the fit, it isn't part of it).
      const back = solveHomography(fitted, this.referenceCorners);
      if (back) {
        const fresh = findCorners(next[0], neckRegion(fitted), exclude, this.features.map((f) => f.current));
        for (const p of fresh) this.features.push({ reference: applyHomography(back, p), current: p });
      }
    }
    return { corners: this.anchor(frame, fitted, exclude), tracked: kept.length, inliers: inlierCount };
  }

  /**
   * The frame-to-frame track failed: look for the calibration frame's points
   * straight in this frame, starting from where the last good fit put each one.
   * Lucas-Kanade's pyramid reaches a few dozen pixels, so a guitar put back
   * roughly where it was is found. Every SEARCH_EVERY lost frames, the
   * whole-frame search's proposals are tried as starting points too; optical
   * flow and RANSAC still have to agree, so a proposal on something else
   * stays lost.
   */
  private reacquire(frame: Gray, next: Pyramid, kept: Feature[], exclude: Vec2[]): TrackResult {
    // After a jump the last good place is as suspect as any: it competes with the search's proposals.
    let found = this.matchFrom(this.lastGood, next);
    if (found.fit && !this.jumped && scaleStep(found.fit.h, this.lastGood) > MAX_SCALE_STEP) found = { fit: null, points: [] };
    if (this.jumped || (!found.fit && this.lostFrames++ % SEARCH_EVERY === 0)) {
      // Every proposal is checked and the one explaining the most points wins, not the
      // first that fits: frets shrink by a fixed ratio, so the fretboard one fret over
      // (and 6 % smaller) is a near-perfect match too. Only the headstock, the nut
      // and the inlays tell them apart, and those add points to the right one.
      for (const guess of searchNeck(this.template, next[LEVELS - 1].image, exclude, 2 ** (LEVELS - 1))) {
        const tried = this.matchFrom(guess, next);
        if (tried.fit && (!found.fit || inlierCount(tried.fit) > inlierCount(found.fit))) found = tried;
      }
    }
    const { fit, points } = found;
    if (!fit) {
      this.features = kept;
      return { corners: null, tracked: kept.length, inliers: 0 };
    }
    this.lastGood = fit.h;
    this.lostFrames = 0;
    this.features = points.filter((_, i) => fit.inliers[i]);
    return {
      corners: this.anchor(frame, this.referenceCorners.map((c) => applyHomography(fit.h, c)), exclude),
      tracked: points.length,
      inliers: this.features.length,
    };
  }

  /** The calibration frame's points tracked into `next` from where `guess` puts them, and the fit through them. */
  private matchFrom(guess: Homography, next: Pyramid): { fit: Fit | null; points: Feature[] } {
    const points: Feature[] = [];
    for (const reference of this.referencePoints) {
      const current = lucasKanade(this.reference, next, reference, applyHomography(guess, reference));
      if (!current) continue;
      const back = lucasKanade(next, this.reference, current, reference);
      if (!back || Math.hypot(back.x - reference.x, back.y - reference.y) > FORWARD_BACKWARD_MAX) continue;
      points.push({ reference, current });
    }
    const fit = ransacSimilarity(
      points.map((f) => f.reference),
      points.map((f) => f.current),
      this.random,
    );
    return { fit, points };
  }
}

const inlierCount = (fit: Fit) => fit.inliers.filter(Boolean).length;

type Template = { center: Vec2; offsets: Vec2[]; values: Float32Array };

/** Up to SEARCH_POINTS samples of `image` inside `region`, as offsets from their center, values zero-mean. */
function makeTemplate(image: Gray, region: Vec2[]): Template {
  const xs = region.map((p) => p.x);
  const ys = region.map((p) => p.y);
  const inside: Vec2[] = [];
  for (let y = Math.max(0, Math.ceil(Math.min(...ys))); y <= Math.min(image.height - 1, Math.max(...ys)); y++) {
    for (let x = Math.max(0, Math.ceil(Math.min(...xs))); x <= Math.min(image.width - 1, Math.max(...xs)); x++) {
      if (insideConvex({ x, y }, region)) inside.push({ x, y });
    }
  }
  const every = Math.max(1, inside.length / SEARCH_POINTS);
  const picked = Array.from({ length: Math.min(SEARCH_POINTS, inside.length) }, (_, i) => inside[Math.floor(i * every)]);
  const center = {
    x: picked.reduce((a, p) => a + p.x, 0) / (picked.length || 1),
    y: picked.reduce((a, p) => a + p.y, 0) / (picked.length || 1),
  };
  const values = Float32Array.from(picked, (p) => image.data[p.y * image.width + p.x]);
  const mean = values.reduce((a, v) => a + v, 0) / (values.length || 1);
  return { center, offsets: picked.map((p) => ({ x: p.x - center.x, y: p.y - center.y })), values: values.map((v) => v - mean) };
}

/**
 * Where the template might be in `image` (same level), turned and scaled a
 * little: normalized cross-correlation at every SEARCH_STEP-th position, for
 * each angle and scale. Pixels near the hand are left out. Returns the best
 * few distinct places as reference -> frame similarities at full size
 * (`size`: the level's scale), best first.
 */
function searchNeck(template: Template, image: Gray, exclude: Vec2[], size: number): Homography[] {
  const { width: w, height: h, data } = image;
  const n = template.offsets.length;
  if (n < 10) return [];
  const hand = new Uint8Array(w * h);
  const r = Math.ceil(HAND_EXCLUSION / size);
  for (const p of exclude) {
    const cx = Math.round(p.x / size);
    const cy = Math.round(p.y / size);
    for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) hand[y * w + x] = 1;
    }
  }
  const t = template.values;
  const ox = new Int32Array(n);
  const oy = new Int32Array(n);
  type Hit = { score: number; x: number; y: number; angle: number; scale: number };
  const hits: Hit[] = [];
  for (let a = -SEARCH_ANGLES; a <= SEARCH_ANGLES; a++) {
    const angle = a * SEARCH_ANGLE_STEP;
    for (const scale of SEARCH_SCALES) {
      const cos = scale * Math.cos(angle);
      const sin = scale * Math.sin(angle);
      for (let i = 0; i < n; i++) {
        const o = template.offsets[i];
        ox[i] = Math.round(cos * o.x - sin * o.y);
        oy[i] = Math.round(sin * o.x + cos * o.y);
      }
      for (let cy = 0; cy < h; cy += SEARCH_STEP) {
        for (let cx = 0; cx < w; cx += SEARCH_STEP) {
          let k = 0, st = 0, stt = 0, sv = 0, svv = 0, stv = 0; // prettier-ignore
          for (let i = 0; i < n; i++) {
            const x = cx + ox[i];
            const y = cy + oy[i];
            if (x < 0 || y < 0 || x >= w || y >= h) continue;
            const j = y * w + x;
            if (hand[j]) continue;
            const v = data[j];
            const ti = t[i];
            k++;
            st += ti;
            stt += ti * ti;
            sv += v;
            svv += v * v;
            stv += ti * v;
          }
          if (k < n * SEARCH_MIN_SHARE) continue;
          const vt = stt - (st * st) / k;
          const vv = svv - (sv * sv) / k;
          if (vt <= 1e-6 || vv <= 1e-6) continue;
          const score = (stv - (st * sv) / k) / Math.sqrt(vt * vv);
          if (hits.length < SEARCH_CANDIDATES * 8 || score > hits[hits.length - 1].score) {
            hits.push({ score, x: cx, y: cy, angle, scale });
            hits.sort((p, q) => q.score - p.score);
            if (hits.length > SEARCH_CANDIDATES * 8) hits.pop();
          }
        }
      }
    }
  }
  // Distinct places only: neighbours of a peak are the same proposal.
  const picked: Hit[] = [];
  for (const hit of hits) {
    if (picked.length === SEARCH_CANDIDATES) break;
    if (picked.every((p) => Math.hypot(p.x - hit.x, p.y - hit.y) > 2 * SEARCH_STEP)) picked.push(hit);
  }
  const c = { x: template.center.x * size, y: template.center.y * size };
  return picked.map(({ x, y, angle, scale }) => {
    const cos = scale * Math.cos(angle);
    const sin = scale * Math.sin(angle);
    return [cos, -sin, x * size - (cos * c.x - sin * c.y), sin, cos, y * size - (sin * c.x + cos * c.y), 0, 0, 1];
  });
}

/**
 * Where to look for features: the calibration quad (nut to the calibrated
 * fret, outer strings), widened across to take in the fretboard's edges,
 * and lengthened both ways: back over the headstock (rigid with the neck,
 * full of corners — tuners, logo — and almost never under the fretting
 * hand, which mostly sits near the nut) and on past the calibrated fret.
 * A long baseline matters: with the hand covering the nut end, only points
 * far from it remain, and the corners near the nut are extrapolated from
 * them. Straight-line extension in the image, ignoring perspective — it's
 * only a search area.
 */
const WIDEN_ACROSS = 0.25;
const EXTEND_BACK = 0.3; // of the nut-to-fret length, over the headstock
const EXTEND_FORWARD = 0.2;
function neckRegion(corners: Vec2[]): Vec2[] {
  const [nutLow, nutHigh, fretLow, fretHigh] = corners;
  const along = (from: Vec2, to: Vec2, t: number) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
  const ends = [
    along(nutLow, fretLow, -EXTEND_BACK),
    along(nutHigh, fretHigh, -EXTEND_BACK),
    along(nutHigh, fretHigh, 1 + EXTEND_FORWARD),
    along(nutLow, fretLow, 1 + EXTEND_FORWARD),
  ];
  const [backLow, backHigh, frontHigh, frontLow] = ends;
  return [
    along(backHigh, backLow, 1 + WIDEN_ACROSS),
    along(backLow, backHigh, 1 + WIDEN_ACROSS),
    along(frontLow, frontHigh, 1 + WIDEN_ACROSS),
    along(frontHigh, frontLow, 1 + WIDEN_ACROSS),
  ];
}
