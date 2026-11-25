/**
 * Is the picture good enough to read fingers from? Brightness, contrast and
 * sharpness of the area that matters (the calibrated neck, or around the
 * hands before calibrating), measured on the 480 px grayscale tracking copy.
 *
 * Thresholds from our own recordings at that size (neck area, 70 frames):
 * normal footage has mean ≥ 105, contrast ≥ 47 and sharpness ≥ 0.50;
 * darkened copies sit near 26, washed-out ones near 16 contrast, and a
 * Gaussian blur of σ 2 px at full size drops sharpness to ≤ 0.23.
 * Thresholds sit between the two, closer to the bad side so a dim-but-usable
 * room doesn't nag. Tune them from the numbers /dev/camera shows.
 */
import type { Gray } from "./neckTracking";
import type { Vec2 } from "./fretMapping";

export type LightIssue = "dark" | "flat" | "blurry";
export type LightStats = { mean: number; contrast: number; sharpness: number };

const DARK_BELOW = 50; // mean luminance, 0-255
const FLAT_BELOW = 25; // standard deviation of luminance
// Laplacian variance / contrast². 0.3 flagged a clean lens too often live (2026-11-24); a σ 2 px
// blur reads ≤ 0.23 on our recordings, so 0.2 still catches a smeared lens.
const BLURRY_BELOW = 0.2;
/**
 * Whole picture (no hand found yet): large plain areas (a wall, a shirt) lower
 * sharpness without the camera being at fault, so only a clearly smeared
 * picture counts. Live test 2026-11-24: a sharp dark room read 0.41 whole;
 * a fingerprinted lens 0.01, lamp glare in the lens 0.00.
 */
const BLURRY_WHOLE_BELOW = 0.1;
/** A problem shows after holding this long (a hand moving fast blurs a frame or two), and clears after this long fixed. */
const SHOW_AFTER_MS = 2000;
const CLEAR_AFTER_MS = 1000;

/** Pixel box around normalized points, grown by `pad` of its larger side, clipped to the image; null when it's too small to judge. */
export function boxAround(points: Vec2[], pad: number, width: number, height: number) {
  if (points.length === 0) return null;
  const xs = points.map((p) => p.x * width);
  const ys = points.map((p) => p.y * height);
  const grow = pad * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const box = {
    x0: Math.max(0, Math.floor(Math.min(...xs) - grow)),
    y0: Math.max(0, Math.floor(Math.min(...ys) - grow)),
    x1: Math.min(width, Math.ceil(Math.max(...xs) + grow)),
    y1: Math.min(height, Math.ceil(Math.max(...ys) + grow)),
  };
  return box.x1 - box.x0 >= 8 && box.y1 - box.y0 >= 8 ? box : null;
}

export function lightStats(gray: Gray, box = { x0: 0, y0: 0, x1: gray.width, y1: gray.height }): LightStats {
  const { data, width } = gray;
  let sum = 0;
  let sumSq = 0;
  let lapSum = 0;
  let lapSq = 0;
  let n = 0;
  let m = 0;
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++) {
      const i = y * width + x;
      const v = data[i];
      sum += v;
      sumSq += v * v;
      n++;
      if (y > box.y0 && y < box.y1 - 1 && x > box.x0 && x < box.x1 - 1) {
        const lap = 4 * v - data[i - 1] - data[i + 1] - data[i - width] - data[i + width];
        lapSum += lap;
        lapSq += lap * lap;
        m++;
      }
    }
  }
  const mean = sum / n;
  const contrast = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  const lapVar = m ? lapSq / m - (lapSum / m) ** 2 : 0;
  // Laplacian variance grows with contrast squared; dividing it out leaves how sharp the edges are.
  return { mean, contrast, sharpness: lapVar / Math.max(contrast, 1) ** 2 };
}

/**
 * Worst problem first: a dark picture is also flat, and sharpness means
 * nothing without contrast. `wholePicture` when there's no hand or neck to
 * look at: blur needs to be much clearer there (see BLURRY_WHOLE_BELOW).
 */
export function lightIssue(s: LightStats, wholePicture = false): LightIssue | null {
  if (s.mean < DARK_BELOW) return "dark";
  if (s.contrast < FLAT_BELOW) return "flat";
  if (s.sharpness < (wholePicture ? BLURRY_WHOLE_BELOW : BLURRY_BELOW)) return "blurry";
  return null;
}

/** Holds a problem back until it lasts, so one blurry frame from a chord change doesn't flash a warning. */
export class LightWatch {
  private badSince: number | null = null;
  private goodSince: number | null = null;
  private shown: LightIssue | null = null;

  update(issue: LightIssue | null, timeMs: number): LightIssue | null {
    if (issue) {
      this.goodSince = null;
      this.badSince ??= timeMs;
      if (timeMs - this.badSince >= SHOW_AFTER_MS) this.shown = issue;
    } else {
      this.badSince = null;
      this.goodSince ??= timeMs;
      if (timeMs - this.goodSince >= CLEAR_AFTER_MS) this.shown = null;
    }
    return this.shown;
  }
}
