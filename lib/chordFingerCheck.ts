/**
 * Compares what the camera reads for each finger with a chord's diagram
 * (plan: Step 3). Pure, tested under node:test. Descriptive, not a score:
 * each finger gets where it is and where the diagram puts it, nothing more.
 */
import type { Chord } from "./chords";
import { findBarres } from "./chordShape.ts";

/** String 0-5 (low E..high e) and fret, as lib/fretMapping.ts reads them; null = not on the neck. */
export type FingerReading = { string: number; fret: number } | null;

export type FingerStatus =
  /** On one of the strings and the fret the diagram gives this finger. */
  | "ok"
  /** Right fret, different string. */
  | "wrongString"
  /** Right string, different fret. */
  | "wrongFret"
  /** Neither. */
  | "elsewhere"
  /** The chord uses this finger, but it isn't over the neck. */
  | "notSeen"
  /** The chord doesn't use this finger. */
  | "unused";

/**
 * Where the diagram puts a finger. `strings`: where the camera expects its
 * TIP (one string). `span`: for a barre, the strings the bar covers, lowest
 * to highest index, for describing it.
 */
export type Expected = { strings: number[]; fret: number; barre: boolean; span?: [number, number] };

export type FingerCheck = { finger: number; status: FingerStatus; expected: Expected | null; detected: FingerReading };

/** Fingers 1-4 (index..pinky), with where the chord puts each one; null if unused. */
export function expectedFingers(chord: Chord): (Expected | null)[] {
  const barres = findBarres(chord);
  return [1, 2, 3, 4].map((finger) => {
    const barre = barres.find((b) => b.finger === finger);
    if (barre) {
      // The camera sees the fingertip, not the finger lying across the
      // strings. Fretting, the finger reaches up from the high-e edge, so a
      // real barre's tip ends on the bar's top string (the 6th for an F).
      // Accepting the tip anywhere along the bar (first version) also took a
      // finger pressing only the 1st string, and locked on it while it slid
      // across the whole fret (real-camera test, 2026-11-09).
      const lo = Math.min(...barre.strings);
      const hi = Math.max(...barre.strings);
      return { strings: [lo], fret: barre.fret, barre: true, span: [lo, hi] };
    }
    const string = chord.fingers.findIndex((f, s) => f === finger && chord.frets[s] > 0);
    return string >= 0 ? { strings: [string], fret: chord.frets[string], barre: false } : null;
  });
}

export function checkChord(chord: Chord, readings: FingerReading[]): FingerCheck[] {
  return expectedFingers(chord).map((expected, i) => {
    const detected = readings[i] ?? null;
    const finger = i + 1;
    if (!expected) return { finger, status: "unused", expected, detected };
    if (!detected) return { finger, status: "notSeen", expected, detected };
    const onString = expected.strings.includes(detected.string);
    const onFret = detected.fret === expected.fret;
    const status: FingerStatus = onString && onFret ? "ok" : onFret ? "wrongString" : onString ? "wrongFret" : "elsewhere";
    return { finger, status, expected, detected };
  });
}

/**
 * The chord with the fingering the readings put the most fingers right on:
 * its diagram's, or one of its `alternates`. Ties keep the diagram's.
 */
export function matchFingering(chord: Chord, readings: FingerReading[]): Chord {
  const right = (c: Chord) => checkChord(c, readings).filter((check) => check.status === "ok").length;
  let best = chord;
  let bestRight = chord.alternates ? right(chord) : 0;
  for (const fingers of chord.alternates ?? []) {
    const alternate = { ...chord, fingers };
    const r = right(alternate);
    if (r > bestRight) [best, bestRight] = [alternate, r];
  }
  return best;
}

/** Every finger the chord uses is where the diagram puts it. */
export function allInPlace(checks: FingerCheck[]): boolean {
  const used = checks.filter((c) => c.status !== "unused");
  return used.length > 0 && used.every((c) => c.status === "ok");
}

/** How long a finger's reading must hold before it counts. */
export const STABLE_MS = 150;

/**
 * Passes a finger's reading on only once it has held for STABLE_MS. A
 * finger moving across the neck goes through every string and fret on its
 * way; without this the comparison would flicker through all of them. It
 * also stands in for "pressing, not passing by", which a camera can't see.
 */
export class ReadingStabilizer {
  private candidate: FingerReading[] = [null, null, null, null];
  private since: number[] = [0, 0, 0, 0];
  private stable: FingerReading[] = [null, null, null, null];

  update(readings: FingerReading[], timeMs: number): FingerReading[] {
    readings.forEach((reading, i) => {
      const same =
        reading === this.candidate[i] ||
        (reading !== null && this.candidate[i] !== null && reading.string === this.candidate[i]!.string && reading.fret === this.candidate[i]!.fret);
      if (!same) {
        this.candidate[i] = reading;
        this.since[i] = timeMs;
      }
      if (timeMs - this.since[i] >= STABLE_MS) this.stable[i] = this.candidate[i];
    });
    return [...this.stable];
  }

  reset() {
    this.candidate = [null, null, null, null];
    this.since = [0, 0, 0, 0];
    this.stable = [null, null, null, null];
  }
}

/** Where a fingertip is on the neck, continuous: string 0-5 (2.5 = between D and G), fret position as lib/fretMapping.ts's fretPosition gives it (2.5 = halfway between wires 2 and 3). */
export type FingerPosition = { string: number; fret: number } | null;

/** How long a finger must read exactly right before it locks. */
export const LOCK_MS = 300;
/**
 * How far a locked finger may wobble before the lock breaks, in string
 * spacings from its target. Below 1 on purpose: a finger on the
 * neighbouring string — the commonest beginner mistake — is a full spacing
 * away and always breaks it, so the lock only absorbs jitter, never an
 * actual error.
 */
export const LOCK_STRING_RADIUS = 0.85;
/** Fret-space margin on either side of the target fret's cell while locked. */
export const LOCK_FRET_MARGIN = 0.35;
/** A locked finger can drop out of view this long (a blink of occlusion) before unlocking. */
export const LOCK_GRACE_MS = 500;

/** An area around a target: string spacings either side of its string, fret-space margin outside its fret's cell. */
export type LockZone = { string: number; fret: number };
const HOLD_ZONE: LockZone = { string: LOCK_STRING_RADIUS, fret: LOCK_FRET_MARGIN };

/**
 * Experiments on /dev/camera after the 2026-11-19 demo, where a correct finger
 * failed to count; the real check uses neither yet.
 * `wide`: a locked finger may wobble further before the lock breaks. One way
 * only: the lock still starts from an exact reading, so a finger sliding in
 * from the wrong fret isn't caught on its way (live test, 2026-11-25).
 * `covered`: per finger, its target spot looks covered next to the empty-neck
 * picture (lib/neckCover.ts). A fingertip near its target with the spot
 * covered counts too: the rescue.
 */
export type LockMode = { wide?: boolean; covered?: boolean[] };
export const WIDE_HOLD_ZONE: LockZone = { string: 0.85, fret: 0.5 };
export const RESCUE_ZONE: LockZone = { string: 0.9, fret: 0.6 };
/** Which rule started a finger's lock, for the dev page. */
export type LockVia = "exact" | "rescue";

/**
 * "Snap" for a calmer check: once a finger has read exactly where the
 * diagram puts it for LOCK_MS, it stays there while it's still near,
 * instead of flickering with every wobble of the hand landmarks. Strict by
 * design: it only ever starts from an exact match (it never pulls a nearby
 * finger into place), and moving a whole string breaks it, so it steadies a
 * right answer without being able to hide a wrong one.
 */
export class FingerLock {
  private locked: (Expected | null)[] = [null, null, null, null];
  private okSince: (number | null)[] = [null, null, null, null];
  private lastNear: number[] = [0, 0, 0, 0];
  private via: (LockVia | null)[] = [null, null, null, null];
  private chordKey: string | null = null;

  update(
    chord: Chord,
    stable: FingerReading[],
    positions: FingerPosition[],
    timeMs: number,
    mode: LockMode = {},
  ): { readings: FingerReading[]; locked: boolean[]; via: (LockVia | null)[] } {
    // A new chord, or the same one played with another fingering: the targets moved.
    const key = `${chord.name}:${chord.fingers.join()}`;
    if (key !== this.chordKey) {
      this.reset();
      this.chordKey = key;
    }
    const expected = expectedFingers(chord);
    const checks = checkChord(chord, stable);
    const readings = stable.map((reading, i) => {
      const target = expected[i];
      if (!target) {
        this.locked[i] = null;
        this.okSince[i] = null;
        return reading;
      }
      const p = positions[i];
      const rescued = !!(mode.covered?.[i] && p && isNear(p, target, RESCUE_ZONE));
      if (this.locked[i]) {
        if (p && (isNear(p, target, mode.wide ? WIDE_HOLD_ZONE : HOLD_ZONE) || rescued)) this.lastNear[i] = timeMs;
        else if (p || timeMs - this.lastNear[i] > LOCK_GRACE_MS) this.locked[i] = null;
      } else {
        const via: LockVia | null = checks[i].status === "ok" ? "exact" : rescued ? "rescue" : null;
        if (via) {
          this.okSince[i] ??= timeMs;
          // The latest rule that held counts: the dev page shows what got the finger over the line.
          this.via[i] = via;
          if (timeMs - this.okSince[i]! >= LOCK_MS) {
            this.locked[i] = target;
            this.lastNear[i] = timeMs;
          }
        } else {
          this.okSince[i] = null;
        }
      }
      if (!this.locked[i]) return reading;
      this.okSince[i] = null;
      // Locked: report the target cell. For a barre, the string the finger is nearest along the bar.
      const string = p ? nearestOf(target.strings, p.string) : (reading?.string ?? target.strings[0]);
      return { string, fret: target.fret };
    });
    const locked = this.locked.map((l) => l !== null);
    return { readings, locked, via: this.via.map((v, i) => (locked[i] ? v : null)) };
  }

  reset() {
    this.locked = [null, null, null, null];
    this.okSince = [null, null, null, null];
    this.lastNear = [0, 0, 0, 0];
    this.via = [null, null, null, null];
    this.chordKey = null;
  }
}

function nearestOf(strings: number[], s: number): number {
  return strings.reduce((best, x) => (Math.abs(x - s) < Math.abs(best - s) ? x : best));
}

function isNear(p: NonNullable<FingerPosition>, target: Expected, zone: LockZone): boolean {
  const stringDistance = Math.abs(nearestOf(target.strings, p.string) - p.string);
  return stringDistance < zone.string && p.fret > target.fret - 1 - zone.fret && p.fret < target.fret + zone.fret;
}

/** How far a finger may sit from where the shape puts it, relative to the other fingers, before its pairs stop counting: string spacings, fret cells. */
export const SHAPE_STRING_TOL = 0.7;
export const SHAPE_FRET_TOL = 0.6;

/**
 * How much the fingertips' layout looks like the chord's, 0-1: every pair of
 * the chord's fingers compares its offset on the neck (strings and frets
 * apart) with the diagram's. Relative only, so a grid sitting a string or a
 * fret off still reads a right shape as right; a whole shape played a string
 * off also reads right, which the sound catches. An unseen finger's pairs
 * count 0. Null below two fingers: one finger has no shape.
 */
// ponytail: tolerances guessed, not measured on recordings; tune on /dev/camera replays if the bar fills on wrong shapes.
export function shapeMatch(chord: Chord, positions: FingerPosition[]): number | null {
  const expected = expectedFingers(chord);
  const used = [0, 1, 2, 3].filter((i) => expected[i]);
  if (used.length < 2) return null;
  let total = 0;
  let pairs = 0;
  used.forEach((a, n) =>
    used.slice(n + 1).forEach((b) => {
      pairs++;
      const pa = positions[a];
      const pb = positions[b];
      if (!pa || !pb) return;
      const ds = pb.string - pa.string - (expected[b]!.strings[0] - expected[a]!.strings[0]);
      const df = pb.fret - pa.fret - (expected[b]!.fret - expected[a]!.fret);
      total += Math.exp(-((ds / SHAPE_STRING_TOL) ** 2) - (df / SHAPE_FRET_TOL) ** 2);
    }),
  );
  return total / pairs;
}

/**
 * The shape bar: the hand tracker's verdict and the shape together, 0-1.
 * A finger the check has in place (`readings`: stable, locks applied) counts
 * as sitting exactly on its target, so locked fingers don't wobble the shape;
 * the bar shows whichever says more, the share of fingers in place or the
 * shape. Every finger in place fills it; a right shape on a slightly off grid
 * fills it too.
 */
export function chordConfidence(chord: Chord, readings: FingerReading[], positions: FingerPosition[]): number {
  const checks = checkChord(chord, readings);
  const used = checks.filter((c) => c.expected);
  if (!used.length) return 0;
  const inPlace = used.filter((c) => c.status === "ok");
  // Inside the target fret's cell, where a pressing fingertip sits (fretPosition: wire n at n).
  const placed = positions.map((p, i) => (checks[i].status === "ok" ? { string: checks[i].expected!.strings[0], fret: checks[i].expected!.fret - 0.4 } : p));
  return Math.max(inPlace.length / used.length, shapeMatch(chord, placed) ?? 0);
}
