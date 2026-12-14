/**
 * Edge anchor for neck following: the fretboard's two long edges are lines of
 * contrast (board against the background) a fixed distance outside the outer
 * strings. Learned once on the calibration frame, they're looked for again
 * in each frame near where the tracked calibration puts them; how far off
 * they are, across the neck, is drift the optical-flow tracker can't see on
 * its own (it only knows where it started).
 *
 * Both sides are looked at, at stations along the neck; each station that
 * finds its edge says how far across the neck it moved. A line through those
 * (nut to calibrated fret) gives the shift at each end, so a tilt is caught
 * too. Distances are in string spacings, the neck's own unit.
 */
import type { Vec2 } from "./fretMapping.ts";
import { sample, type Gray } from "./neckTracking.ts";

/** Stations along the neck, nut (t = 0) to the calibrated fret (t = 1). */
const STATIONS = 24;
/** Where an edge may be learned: this far outside the outer string, in string spacings. */
const LEARN_FROM = 0.15;
const LEARN_TO = 1.2;
/** How far either side of where it should be an edge is looked for. */
const SEARCH = 0.35;
const STEP = 0.05;
/** Band each side of a candidate edge whose mean brightness is compared. */
const BAND = 0.4;
const BAND_SAMPLES = 4;
/** A station's edge counts when it's at least this bright a step (grey levels) on the calibration frame... */
const MIN_STEP = 6;
/** ...and, when looked for again, at least this share of it. */
const KEEP_SHARE = 0.5;
/** Fewer stations than this agreeing: no shift is measured. */
const MIN_STATIONS = 6;
/** Stations further than this from the median shift are left out of the line. */
const OUTLIER = 0.2;

type Station = { sign: number; step: number } | null;
export type EdgeModel = { offset: [number, number]; stations: [Station[], Station[]] };

type Frame = { at: (t: number) => { low: Vec2; high: Vec2 } };
function geometry(corners: Vec2[]): Frame {
  const [nutLow, nutHigh, fretLow, fretHigh] = corners;
  const lerp = (a: Vec2, b: Vec2, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  return { at: (t) => ({ low: lerp(nutLow, fretLow, t), high: lerp(nutHigh, fretHigh, t) }) };
}

const stationT = (k: number) => (k + 0.5) / STATIONS;

/** Brightness step outward at `o` spacings outside side `side`'s outer string, at `t` along the neck: + = brighter outside. */
function edgeStep(g: Gray, f: Frame, t: number, side: 0 | 1, o: number): number {
  const { low, high } = f.at(t);
  const spacing = Math.hypot(low.x - high.x, low.y - high.y) / 5;
  if (spacing < 0.5) return 0;
  // Outward unit: away from the other outer string.
  const [from, other] = side === 0 ? [low, high] : [high, low];
  const ux = (from.x - other.x) / (5 * spacing);
  const uy = (from.y - other.y) / (5 * spacing);
  let outside = 0;
  let inside = 0;
  for (let k = 1; k <= BAND_SAMPLES; k++) {
    const d = (BAND * k) / BAND_SAMPLES;
    outside += sample(g, from.x + ux * (o + d) * spacing, from.y + uy * (o + d) * spacing);
    inside += sample(g, from.x + ux * (o - d) * spacing, from.y + uy * (o - d) * spacing);
  }
  return (outside - inside) / BAND_SAMPLES;
}

/** Learns where the board's edges are on the calibration frame; null when neither side has a clear one. */
export function learnEdges(g: Gray, corners: Vec2[]): EdgeModel | null {
  const f = geometry(corners);
  const offset: [number, number] = [0, 0];
  const stations: [Station[], Station[]] = [[], []];
  let usable = 0;
  for (const side of [0, 1] as const) {
    // One offset per side (the board is as wide all along it), the one where the
    // stations' steps are strongest, whichever way each one goes (the background
    // changes along the neck).
    let best = -1;
    for (let o = LEARN_FROM; o <= LEARN_TO + 1e-9; o += STEP) {
      let total = 0;
      for (let k = 0; k < STATIONS; k++) total += Math.abs(edgeStep(g, f, stationT(k), side, o));
      if (total > best) [best, offset[side]] = [total, o];
    }
    for (let k = 0; k < STATIONS; k++) {
      const step = edgeStep(g, f, stationT(k), side, offset[side]);
      stations[side].push(Math.abs(step) >= MIN_STEP ? { sign: Math.sign(step), step: Math.abs(step) } : null);
    }
    // A board's edge is a line along the whole neck (16-24 stations a side on own
    // videos); a few scattered steps are texture, not an edge: that side is left out.
    const count = stations[side].filter(Boolean).length;
    if (count < STATIONS / 2) stations[side].fill(null);
    else usable += count;
  }
  return usable > 0 ? { offset, stations } : null;
}

/**
 * How far across the neck (string spacings, toward the low string = +) the
 * board's edges are from where `corners` put them, at the nut and at the
 * calibrated fret; null when too few stations found their edge. Stations whose
 * edge is within `excludeRadius` of an `exclude` point (hand landmarks) are skipped.
 */
export function measureShift(g: Gray, corners: Vec2[], model: EdgeModel, exclude: Vec2[] = [], excludeRadius = 0): { nut: number; fret: number } | null {
  const f = geometry(corners);
  const found: { t: number; d: number }[] = [];
  for (const side of [0, 1] as const) {
    for (let k = 0; k < STATIONS; k++) {
      const learned = model.stations[side][k];
      if (!learned) continue;
      const t = stationT(k);
      // A hand over the edge makes an edge of its own.
      const { low, high } = f.at(t);
      const [from, other] = side === 0 ? [low, high] : [high, low];
      const reach = model.offset[side] / 5;
      const edge = { x: from.x + (from.x - other.x) * reach, y: from.y + (from.y - other.y) * reach };
      if (exclude.some((p) => Math.hypot(p.x - edge.x, p.y - edge.y) < excludeRadius)) continue;
      // The peak nearest to where the edge should be, not the strongest: the outer
      // string is a line of contrast too, and drift between frames is small.
      const n = Math.round(SEARCH / STEP);
      const steps = Array.from({ length: 2 * n + 1 }, (_, j) => learned.sign * edgeStep(g, f, t, side, model.offset[side] + (j - n) * STEP));
      let at: number | null = null;
      // Ends of the window left out: an edge further out would peak there too.
      for (let j = 1; j < steps.length - 1; j++) {
        if (steps[j] < learned.step * KEEP_SHARE || steps[j] < steps[j - 1] || steps[j] < steps[j + 1]) continue;
        const o = (j - n) * STEP;
        if (at === null || Math.abs(o) < Math.abs(at)) at = o;
      }
      if (at === null) continue;
      // Outward on the low side is toward the low string; on the high side, away from it.
      found.push({ t, d: side === 0 ? at : -at });
    }
  }
  if (found.length < MIN_STATIONS) return null;
  const median = [...found].sort((a, b) => a.d - b.d)[found.length >> 1].d;
  const kept = found.filter((p) => Math.abs(p.d - median) <= OUTLIER);
  if (kept.length < MIN_STATIONS) return null;
  // Least-squares line d(t); stations bunched at one end only give a shift.
  const n = kept.length;
  const mt = kept.reduce((s, p) => s + p.t, 0) / n;
  const md = kept.reduce((s, p) => s + p.d, 0) / n;
  const stt = kept.reduce((s, p) => s + (p.t - mt) ** 2, 0);
  const slope = stt > 0.02 * n ? kept.reduce((s, p) => s + (p.t - mt) * (p.d - md), 0) / stt : 0;
  return { nut: md - slope * mt, fret: md + slope * (1 - mt) };
}

/** `corners` moved across the neck by `shift` (string spacings, + toward the low string). */
export function shiftCorners(corners: Vec2[], shift: { nut: number; fret: number }): Vec2[] {
  const [nutLow, nutHigh, fretLow, fretHigh] = corners;
  const move = (low: Vec2, high: Vec2, d: number) => {
    const dx = ((low.x - high.x) / 5) * d;
    const dy = ((low.y - high.y) / 5) * d;
    return [{ x: low.x + dx, y: low.y + dy }, { x: high.x + dx, y: high.y + dy }];
  };
  const [nl, nh] = move(nutLow, nutHigh, shift.nut);
  const [fl, fh] = move(fretLow, fretHigh, shift.fret);
  return [nl, nh, fl, fh];
}
