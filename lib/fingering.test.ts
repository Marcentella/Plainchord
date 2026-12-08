import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Chord } from "./chords.ts";
import { assignFingering, assignHands, type Position } from "./fingering.ts";

const STANDARD = [40, 45, 50, 55, 59, 64];
const at = (notes: Position[]) => notes.map((n) => [n.string, n.fret]);
const sounds = (n: Position, tuning = STANDARD) => tuning[n.string] + n.fret;

test("assignFingering: C major scale lands in open position, open strings first", () => {
  const scale = [48, 50, 52, 53, 55, 57, 59, 60].map((p) => [p]);
  assert.deepEqual(
    assignFingering(scale).map((beat) => at(beat)[0]),
    [[1, 3], [2, 0], [2, 2], [2, 3], [3, 0], [3, 2], [4, 0], [4, 1]],
  );
});

test("assignFingering: a full open G chord gets its usual shape", () => {
  const [g] = assignFingering([[43, 47, 50, 55, 59, 67]]);
  const frets = [-1, -1, -1, -1, -1, -1];
  for (const n of g) frets[n.string] = n.fret;
  assert.deepEqual(frets, [3, 2, 0, 0, 0, 3]);
});

test("assignFingering: a line up the neck stays in one hand position instead of jumping back", () => {
  // Lowest fret for each note would be e5 e7 e8 e10 then B3: a 7-fret jump
  // at the end. Played in 7th position it never moves.
  const line = [69, 71, 72, 74, 62].map((p) => [p]);
  const placed = assignFingering(line).map((beat) => beat[0]);
  const frets = placed.map((n) => n.fret);
  assert.ok(Math.max(...frets) - Math.min(...frets) <= 4, `frets ${frets} span more than one position`);
  assert.deepEqual(at([placed[4]]), [[3, 7]]);
});

test("assignFingering: every note sounds its pitch, and never two on one string", () => {
  const beats = [[40, 47, 52, 56, 59, 64], [45, 52, 57, 60, 64], [50, 57, 62, 66], [41, 48, 53, 57, 60, 65], [64, 67], [76]];
  const result = assignFingering(beats);
  result.forEach((notes, i) => {
    assert.deepEqual(notes.map((n) => sounds(n)).sort((a, b) => a - b), beats[i]);
    assert.equal(new Set(notes.map((n) => n.string)).size, notes.length);
  });
});

test("assignFingering: rests pass through as empty beats", () => {
  const result = assignFingering([[52], [], [55]]);
  assert.deepEqual(result[1], []);
  assert.equal(result.length, 3);
});

test("assignFingering: pitches no string reaches are dropped", () => {
  assert.deepEqual(assignFingering([[30], [40]]), [[], [{ string: 0, fret: 0 }]]);
  assert.deepEqual(assignFingering([[90]], { maxFret: 20 }), [[]]);
});

test("assignFingering: pitches that can't share the neck keep the bass and top line", () => {
  // F2 only exists on the low E string, same as E2: one of them has to go.
  assert.equal(assignFingering([[40, 41]])[0].length, 1);
  // Seven notes on six strings: the lowest and highest survive.
  const [seven] = assignFingering([[40, 45, 50, 55, 59, 64, 67]]);
  const kept = seven.map((n) => sounds(n));
  assert.equal(seven.length, 6);
  assert.ok(kept.includes(40) && kept.includes(67));
});

test("assignFingering: follows the tab's tuning", () => {
  const dropD = [38, 45, 50, 55, 59, 64];
  assert.deepEqual(assignFingering([[38]], { tuning: dropD }), [[{ string: 0, fret: 0 }]]);
});

test("assignFingering: an empty sequence gives an empty result", () => {
  assert.deepEqual(assignFingering([]), []);
});

/** One note per beat on one string: a melody line. */
const line = (string: number, frets: number[]) => frets.map((fret) => [{ string, fret }]);
const hands = (beats: Position[][]) => assignHands(beats).map((h) => h.hand);

test("assignHands: 5-7-8 stays in position V, one finger per fret", () => {
  assert.deepEqual(
    assignHands(line(3, [5, 7, 8, 5])).map((h) => [h.hand, h.fingers[0]]),
    [[5, 1], [5, 3], [5, 4], [5, 1]],
  );
});

test("assignHands: the A minor pentatonic box never moves the hand", () => {
  const box = [0, 1, 2, 3, 4, 5].flatMap((string) => [[{ string, fret: 5 }], [{ string, fret: string === 2 || string === 3 ? 7 : 8 }]]);
  assert.deepEqual(new Set(hands(box)), new Set([5]));
  assert.deepEqual(assignHands(box).map((h) => h.fingers[0]).slice(0, 4), [1, 4, 1, 4]);
});

test("assignHands: a run that leaves the position shifts once, where it has to", () => {
  // 5-7-8 fits V; 9-10-12 doesn't (12 is past the pinky's stretch from 5).
  assert.deepEqual(hands(line(3, [5, 7, 8, 5, 7, 9, 10, 12, 10, 9])), [5, 5, 5, 5, 5, 8, 8, 8, 8, 8]);
});

test("assignHands: open strings and rests leave the hand where it was", () => {
  // 7 and 10 share position VII (10 on the pinky); the open string and
  // the rest between them don't pull the hand anywhere.
  assert.deepEqual(hands([[{ string: 3, fret: 7 }], [{ string: 5, fret: 0 }], [], [{ string: 3, fret: 10 }]]), [7, 7, 7, 7]);
  assert.deepEqual(assignHands([[{ string: 5, fret: 0 }]])[0].fingers, [0]);
});

const LIBRARY: Chord[] = JSON.parse(readFileSync(new URL("../data/chords.json", import.meta.url), "utf8"));
const shapeOf = (chord: Chord) => chord.frets.flatMap((fret, string) => (fret < 0 ? [] : [{ string, fret }]));

test("assignHands: every library chord gets a playable fingering", () => {
  for (const chord of LIBRARY) {
    const notes = shapeOf(chord);
    const [{ hand, fingers }] = assignHands([notes]);
    notes.forEach((n, i) => {
      assert.equal(fingers[i] === 0, n.fret === 0, `${chord.name}: open strings and only those get no finger`);
      // A higher fret never takes a lower finger, and two notes share a finger only as a barre.
      notes.forEach((m, j) => {
        if (n.fret > 0 && m.fret > n.fret) assert.ok(fingers[j] > fingers[i], `${chord.name}: fingers cross`);
        if (n.fret > 0 && i !== j && fingers[i] === fingers[j]) assert.equal(m.fret, n.fret, `${chord.name}: one finger, two frets`);
      });
    });
    const fretted = notes.filter((n) => n.fret > 0).map((n) => n.fret);
    if (fretted.length >= 2) assert.equal(hand, Math.min(...fretted), `${chord.name}: index on the lowest fret`);
  }
});

test("assignHands: barre chords and the usual open shapes match the chart", () => {
  // The rest of the library gets the other common fingering (G as 2-1-3
  // instead of 3-2-4): one finger per fret from the lowest fret, a choice,
  // not a mistake.
  for (const name of ["F", "Bm", "B", "Bb", "F#m", "C", "Am", "D", "E", "A", "Dm", "E7", "D7", "G7", "C7", "B7"]) {
    const chord = LIBRARY.find((c) => c.name === name)!;
    const notes = shapeOf(chord);
    const [{ fingers }] = assignHands([notes]);
    assert.deepEqual(fingers, notes.map((n) => (n.fret > 0 ? chord.fingers[n.string] : 0)), name);
  }
});

test("assignHands: a beat no hand spans keeps the notes it can reach, the rest out of reach", () => {
  // Octaves on the B and e strings, seven frets apart, alternating 8/15 and 7/14.
  const octave = (low: number) => [{ string: 4, fret: low }, { string: 5, fret: low + 7 }];
  const result = assignHands([octave(8), octave(7), octave(8)]);
  // One line is followed without moving (the lower one: closer to the nut).
  assert.deepEqual(result.map((h) => h.hand), [result[0].hand, result[0].hand, result[0].hand]);
  assert.deepEqual(result.map((h) => h.fingers[1]), [null, null, null]);
  assert.ok(result.every((h) => h.fingers[0]! >= 1));
});

test("assignHands: a hammer-on or pull-off never moves the hand; the shift waits for a picked note", () => {
  // 5h7 8h10: untied, the hand moves on the hammer-on to 10.
  assert.deepEqual(hands(line(3, [5, 7, 8, 10])), [5, 5, 5, 6]);
  const tied = assignHands([[{ string: 3, fret: 5 }], [{ string: 3, fret: 7, legato: true }], [{ string: 3, fret: 8 }], [{ string: 3, fret: 10, legato: true }]]);
  assert.deepEqual(tied.map((h) => h.hand), [5, 5, 6, 6]);
});

test("assignHands: a slide keeps its finger, not the pinky, and the hand travels with it", () => {
  const slide = assignHands([[{ string: 3, fret: 5 }], [{ string: 3, fret: 7, slideFrom: 5 }], [{ string: 3, fret: 9, slideFrom: 7 }]]);
  assert.deepEqual(slide.map((h) => [h.hand, h.fingers[0]]), [[3, 3], [5, 3], [7, 3]]);
});

test("assignHands: a finger written in the source wins and sets the hand", () => {
  // Unwritten, fret 5 then 7 sit low in IV (middle, pinky); the file says index on 5.
  assert.deepEqual(assignHands(line(3, [5, 7])).map((h) => [h.hand, h.fingers[0]]), [[4, 2], [4, 4]]);
  const written = assignHands([[{ string: 3, fret: 5, finger: 1 }], [{ string: 3, fret: 7 }]]);
  assert.deepEqual(written.map((h) => [h.hand, h.fingers[0]]), [[5, 1], [5, 3]]);
  // Kept as written even where the hand model would pick another finger.
  assert.deepEqual(assignHands([[{ string: 2, fret: 2, finger: 2 }, { string: 3, fret: 2, finger: 1 }]])[0].fingers, [2, 1]);
});
