import { test } from "node:test";
import assert from "node:assert/strict";
import { FingerLock, LOCK_MS, ReadingStabilizer, STABLE_MS, allInPlace, checkChord, expectedFingers, chordConfidence, matchFingering, shapeMatch, type FingerReading } from "./chordFingerCheck.ts";
import type { Chord } from "./chords.ts";

// Same shapes as data/chords.json (inlined: node:test can't resolve "@/").
const C: Chord = { name: "C", frets: [-1, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0] };
const G: Chord = { name: "G", frets: [3, 2, 0, 0, 0, 3], fingers: [3, 2, 0, 0, 0, 4] };
const F: Chord = { name: "F", frets: [1, 3, 3, 2, 1, 1], fingers: [1, 3, 4, 2, 1, 1] };

const at = (string: number, fret: number): FingerReading => ({ string, fret });

test("expectedFingers: one string per finger, nothing for unused ones", () => {
  assert.deepEqual(expectedFingers(C), [
    { strings: [4], fret: 1, barre: false },
    { strings: [2], fret: 2, barre: false },
    { strings: [1], fret: 3, barre: false },
    null,
  ]);
});

test("expectedFingers: a barre's tip belongs on the bar's top string, the span kept for describing it", () => {
  assert.deepEqual(expectedFingers(F)[0], { strings: [0], fret: 1, barre: true, span: [0, 5] });
});

test("checkChord: a correct C is all in place", () => {
  const checks = checkChord(C, [at(4, 1), at(2, 2), at(1, 3), null]);
  assert.deepEqual(checks.map((c) => c.status), ["ok", "ok", "ok", "unused"]);
  assert.ok(allInPlace(checks));
});

test("checkChord: tells a wrong string from a wrong fret from neither", () => {
  // The real-camera mistake: ring finger one string off. Middle on the
  // right string a fret high. Index somewhere else entirely.
  const checks = checkChord(C, [at(3, 2), at(2, 3), at(2, 3), null]);
  assert.deepEqual(checks.map((c) => c.status), ["elsewhere", "wrongFret", "wrongString", "unused"]);
  assert.ok(!allInPlace(checks));
});

test("checkChord: a finger the chord needs but the camera doesn't see", () => {
  const checks = checkChord(G, [null, at(1, 2), at(0, 3), null]);
  assert.deepEqual(checks.map((c) => c.status), ["unused", "ok", "ok", "notSeen"]);
});

test("checkChord: an F barre's index counts with its tip on the 6th string, not just anywhere on the fret", () => {
  assert.equal(checkChord(F, [at(0, 1), at(3, 2), at(1, 3), at(2, 3)])[0].status, "ok");
  // Tip on the 1st string at fret 1: pressing one string, not barring.
  assert.equal(checkChord(F, [at(5, 1), at(3, 2), at(1, 3), at(2, 3)])[0].status, "wrongString");
});

test("ReadingStabilizer: a reading counts once it holds, a passing finger doesn't", () => {
  const s = new ReadingStabilizer();
  // Finger sliding across strings 5, 4, 3 every 60 ms, then resting on 2.
  assert.deepEqual(s.update([at(5, 1), null, null, null], 0)[0], null);
  assert.deepEqual(s.update([at(4, 1), null, null, null], 60)[0], null);
  assert.deepEqual(s.update([at(3, 1), null, null, null], 120)[0], null);
  assert.deepEqual(s.update([at(2, 1), null, null, null], 180)[0], null);
  assert.deepEqual(s.update([at(2, 1), null, null, null], 180 + STABLE_MS)[0], at(2, 1));
  // A one-frame glitch doesn't replace it.
  assert.deepEqual(s.update([at(3, 1), null, null, null], 400)[0], at(2, 1));
  assert.deepEqual(s.update([at(2, 1), null, null, null], 430)[0], at(2, 1));
});

const pos = (s: number, f: number) => ({ string: s, fret: f });

test("FingerLock: locks after reading right for LOCK_MS, then rides out wobble", () => {
  const lock = new FingerLock();
  const right = [at(4, 1), at(2, 2), at(1, 3), null];
  const exact = [pos(4, 0.5), pos(2, 1.5), pos(1, 2.5), null];
  assert.deepEqual(lock.update(C, right, exact, 0).locked, [false, false, false, false]);
  assert.deepEqual(lock.update(C, right, exact, LOCK_MS).locked, [true, true, true, false]);
  // The index wobbles 0.7 of a string toward the G string and its raw
  // reading flips to the wrong string: still locked, still reads right.
  const r = lock.update(C, [at(3, 1), at(2, 2), at(1, 3), null], [pos(3.3, 0.6), pos(2, 1.5), pos(1, 2.5), null], LOCK_MS + 100);
  assert.equal(r.locked[0], true);
  assert.deepEqual(r.readings[0], at(4, 1));
});

test("FingerLock: a finger on the neighbouring string always breaks the lock", () => {
  const lock = new FingerLock();
  lock.update(C, [at(4, 1), null, null, null], [pos(4, 0.5), null, null, null], 0);
  lock.update(C, [at(4, 1), null, null, null], [pos(4, 0.5), null, null, null], LOCK_MS);
  const r = lock.update(C, [at(3, 1), null, null, null], [pos(3.05, 0.5), null, null, null], LOCK_MS + 50);
  assert.equal(r.locked[0], false);
  assert.deepEqual(r.readings[0], at(3, 1));
});

test("FingerLock: never snaps a nearby but wrong finger into place", () => {
  const lock = new FingerLock();
  // Held a long time just off target (its reading says string 3): no lock, ever.
  for (let t = 0; t <= 2000; t += 100) {
    const r = lock.update(C, [at(3, 1), null, null, null], [pos(3.4, 0.5), null, null, null], t);
    assert.equal(r.locked[0], false);
  }
});

test("FingerLock: survives a brief occlusion, not a long one; a new chord starts over", () => {
  const lock = new FingerLock();
  lock.update(C, [at(4, 1), null, null, null], [pos(4, 0.5), null, null, null], 0);
  lock.update(C, [at(4, 1), null, null, null], [pos(4, 0.5), null, null, null], LOCK_MS);
  assert.equal(lock.update(C, [null, null, null, null], [null, null, null, null], LOCK_MS + 300).locked[0], true);
  assert.equal(lock.update(C, [null, null, null, null], [null, null, null, null], LOCK_MS + 900).locked[0], false);
  lock.update(C, [at(4, 1), null, null, null], [pos(4, 0.5), null, null, null], 2000);
  lock.update(C, [at(4, 1), null, null, null], [pos(4, 0.5), null, null, null], 2000 + LOCK_MS);
  assert.equal(lock.update(G, [at(4, 1), null, null, null], [pos(4, 0.5), null, null, null], 2400).locked[0], false);
});

test("FingerLock: a locked barre unlocks when its tip slides down the fret", () => {
  // The real-camera bug: locked with the tip on the 6th string, it then
  // stayed locked while the finger slid across the whole fret.
  const lock = new FingerLock();
  const read = [at(0, 1), at(3, 2), at(1, 3), at(2, 3)];
  const where = [pos(0.1, 0.5), pos(3, 1.5), pos(1, 2.5), pos(2, 2.5)];
  lock.update(F, read, where, 0);
  assert.equal(lock.update(F, read, where, LOCK_MS).locked[0], true);
  const slid = lock.update(F, [at(3, 1), ...read.slice(1)], [pos(3, 0.6), ...where.slice(1)], LOCK_MS + 50);
  assert.equal(slid.locked[0], false);
  assert.equal(checkChord(F, slid.readings)[0].status, "wrongString");
});

test("FingerLock wide: holds a locked finger further along the fret, but never starts a lock off target", () => {
  const wide = { wide: true };
  // Sliding in from the wrong fret toward the target: no lock on the way.
  const sliding = new FingerLock();
  for (let t = 0; t <= 1000; t += 100) assert.equal(sliding.update(C, [at(4, 2), null, null, null], [pos(4, 1.2), null, null, null], t, wide).locked[0], false);
  // Locked exactly, then drifting 0.4 of a fret past the wire: held with wide, lost without.
  const drift = [at(4, 2), null, null, null];
  const past = [pos(4, 1.4), null, null, null];
  for (const [mode, held] of [[wide, true], [{}, false]] as const) {
    const lock = new FingerLock();
    lock.update(C, [at(4, 1), null, null, null], [pos(4, 0.5), null, null, null], 0, mode);
    lock.update(C, [at(4, 1), null, null, null], [pos(4, 0.5), null, null, null], LOCK_MS, mode);
    assert.equal(lock.update(C, drift, past, LOCK_MS + 50, mode).locked[0], held);
  }
});

test("FingerLock rescue: a tip close to its target locks only while the spot is covered", () => {
  const lock = new FingerLock();
  const off = [at(3, 1), null, null, null];
  // 0.88 of a string off: past the normal hold area (0.85), inside the rescue's (0.9).
  const near = [pos(3.12, 0.5), null, null, null];
  for (let t = 0; t <= 1000; t += 100) assert.equal(lock.update(C, off, near, t, { covered: [false, false, false, false] }).locked[0], false);
  const covered = { covered: [true, false, false, false] };
  lock.update(C, off, near, 1100, covered);
  const r = lock.update(C, off, near, 1100 + LOCK_MS, covered);
  assert.equal(r.locked[0], true);
  assert.equal(r.via[0], "rescue");
  assert.equal(lock.update(C, off, near, 1500 + LOCK_MS, covered).locked[0], true);
  // Uncovered (the finger lifted) with the tip still read there: only the rescue held it, so it breaks.
  assert.equal(lock.update(C, off, near, 1600 + LOCK_MS, {}).locked[0], false);
});

test("matchFingering: G with middle and index on the low strings is accepted, the diagram's 3-2 still is", () => {
  const g: Chord = { ...G, alternates: [[2, 1, 0, 0, 0, 3], [2, 1, 0, 0, 0, 4]] };
  const twoOne = matchFingering(g, [{ string: 1, fret: 2 }, { string: 0, fret: 3 }, { string: 5, fret: 3 }, null]);
  assert.deepEqual(twoOne.fingers, [2, 1, 0, 0, 0, 3]);
  assert.ok(allInPlace(checkChord(twoOne, [{ string: 1, fret: 2 }, { string: 0, fret: 3 }, { string: 5, fret: 3 }, null])));
  assert.equal(matchFingering(g, [null, { string: 1, fret: 2 }, { string: 0, fret: 3 }, { string: 5, fret: 3 }]), g);
  // Nothing placed yet: the diagram's fingering; a chord without alternates comes back as is.
  assert.equal(matchFingering(g, [null, null, null, null]), g);
  assert.equal(matchFingering(C, [at(1, 3), null, null, null]), C);
});

test("shapeMatch: a right G shape fills, even a string off; a wrong one or a missing finger doesn't", () => {
  // G: middle on A 2, ring on low E 3, pinky on high e 3 (fret positions sit inside the cell).
  const g = (ds: number, df: number) => [null, { string: 1 + ds, fret: 1.6 + df }, { string: 0 + ds, fret: 2.6 + df }, { string: 5 + ds, fret: 2.6 + df }];
  assert.ok(shapeMatch(G, g(0, 0))! > 0.99);
  assert.ok(shapeMatch(G, g(0.6, 0.4))! > 0.99); // grid a bit off: still the shape
  const pinkyDown = g(0, 0);
  pinkyDown[3] = { string: 4, fret: 2.6 }; // pinky on B instead of high e
  assert.ok(shapeMatch(G, pinkyDown)! < 0.5); // two of three pairs broken
  assert.ok(shapeMatch(G, [null, g(0, 0)[1], g(0, 0)[2], null])! < 0.4); // pinky unseen
  assert.equal(shapeMatch({ name: "E5", frets: [0, 2, 0, 0, 0, 0], fingers: [0, 1, 0, 0, 0, 0] }, g(0, 0)), null);
});

test("chordConfidence: fingers in place fill it even when their raw tips wobble", () => {
  const wobbly = [null, { string: 1.45, fret: 1.2 }, { string: 0.4, fret: 2.9 }, { string: 4.6, fret: 2.2 }];
  assert.equal(chordConfidence(G, [null, at(1, 2), at(0, 3), at(5, 3)], wobbly), 1);
  // Two of three in place, the third unseen: at least two thirds.
  assert.ok(chordConfidence(G, [null, at(1, 2), at(0, 3), null], [null, wobbly[1], wobbly[2], null]) >= 2 / 3 - 1e-9);
  assert.equal(chordConfidence(G, [null, null, null, null], [null, null, null, null]), 0);
});
