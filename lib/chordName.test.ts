import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Chord } from "./chords.ts";
import { chordPitchClasses } from "./chordDetection.ts";
import { EXTRA_ORDER, FEEL_ORDER, FEELS, feelOptions, generateTab, type GenerateOptions } from "./generateTab.ts";
import { nameChords } from "./chordName.ts";
import type { Tab, TabBeat } from "./tab.ts";

const LIBRARY: Chord[] = JSON.parse(readFileSync(new URL("../data/chords.json", import.meta.url), "utf8"));
const ROOTS: Record<string, number> = { C: 0, "C#": 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, "G#": 8, A: 9, Bb: 10, B: 11 };
const SUFFIX: Record<string, number[]> = {
  "": [0, 4, 7], m: [0, 3, 7], "5": [0, 7], "7": [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11],
  "6": [0, 4, 7, 9], sus2: [0, 2, 7], sus4: [0, 5, 7], add9: [0, 4, 7, 2], dim: [0, 3, 6], aug: [0, 4, 8],
};
function parse(name: string) {
  const [, root, suffix] = /^([A-G][#b]?)(.*)$/.exec(name)!;
  return { root: ROOTS[root], intervals: SUFFIX[suffix] };
}

/**
 * The generator's `generatedFrom` is the answer key. A name passes when it
 * is the chord, or a less specific reading of the same notes: same root,
 * every note it names really in the chord (a missing fifth aside). The
 * waltz plays only the top strings, so its E7 has no D and reads "E": the
 * calculator can't name a note that isn't there.
 */
function verdict(tab: Tab, bar: number, chord: Chord, rock: boolean) {
  const spans = nameChords(tab).filter((s) => tab.beats.slice(s.from, s.to).some((b) => b.bar === bar));
  if (spans.length !== 1) return spans.length ? "split" : "blank";
  const got = spans[0].name;
  if (got === chord.name) return "exact";
  const want = parse(chord.name);
  if (rock) return got === chord.name.match(/^[A-G][#b]?/)![0] + "5" ? "exact" : "wrong";
  const { root, intervals } = parse(got);
  const played = new Set(chordPitchClasses(chord));
  const fits = intervals.every((i) => i === 7 || played.has((root + i) % 12));
  return root === want.root && fits ? "subset" : "wrong";
}

function tally(extras: boolean) {
  const counts = { exact: 0, subset: 0, wrong: 0, blank: 0, split: 0 };
  for (const feel of FEEL_ORDER) {
    const options: GenerateOptions = feelOptions(feel);
    for (const e of EXTRA_ORDER) options[e] = extras && e in FEELS[feel].extras;
    for (const a of LIBRARY) {
      for (const b of LIBRARY) {
        const tab = generateTab([a, b], options, "");
        for (const [bar, chord] of [[0, a], [1, b], [2, a]] as const) counts[verdict(tab, bar, chord, feel === "rock")]++;
      }
    }
  }
  return counts;
}

test("generated tabs without extras: every chord of every feel, never wrong", () => {
  const counts = tally(false);
  assert.equal(counts.wrong + counts.blank + counts.split, 0, JSON.stringify(counts));
  // Most are the exact name; the rest are waltz voicings missing a note.
  assert.ok(counts.exact / 13500 > 0.98, JSON.stringify(counts));
});

test("generated tabs with walks, hammer-ons, slides and open changes: under 1% off", () => {
  // Passing notes can still tip a name (a hammer-on that removes C7's Bb
  // reads "C", which passes; G with a lifted E reads "G6", which doesn't).
  const counts = tally(true);
  assert.ok((counts.wrong + counts.blank + counts.split) / 13500 < 0.01, JSON.stringify(counts));
});

/** "x32010" -> one strummed beat, low E first. */
const shape = (frets: string, position: number, bar: number, duration?: number): TabBeat => ({
  position,
  bar,
  duration,
  notes: [...frets].flatMap((f, string) => (f === "x" ? [] : [{ string, fret: Number(f), techniques: [] }])),
});
const tabOf = (beats: TabBeat[], tuningMidi?: number[]): Tab => ({ beats, tuningMidi });

test("plain text (no rhythm): a bar split between two chords names both", () => {
  const beats = ["320003", "320003", "x32010", "x32010"].map((f, i) => shape(f, i, 0));
  assert.deepEqual(nameChords(tabOf(beats)).map((s) => [s.name, s.from, s.to]), [["G", 0, 2], ["C", 2, 4]]);
});

test("same notes, different bass: x02010 is Am7, x32253 is C6", () => {
  assert.equal(nameChords(tabOf([shape("x02010", 0, 0)]))[0].name, "Am7");
  assert.equal(nameChords(tabOf([shape("x32253", 0, 0)]))[0].name, "C6");
});

test("a strum on every beat names every beat; upstrokes don't start a change", () => {
  const beats = ["x02210", "x32010", "320003", "022100"].map((f, i) => shape(f, i, 0));
  assert.deepEqual(nameChords(tabOf(beats)).map((s) => s.name), ["Am", "C", "G", "E"]);
});

test("a fifth on the top strings is a lead double-stop, not a power chord", () => {
  assert.deepEqual(nameChords(tabOf([shape("xxxx13", 0, 0)])), []);
  assert.equal(nameChords(tabOf([shape("x355xx", 0, 0)]))[0].name, "C5");
});

test("repeated bars merge; frets give the shape played", () => {
  const spans = nameChords(tabOf([shape("x02210", 0, 0), shape("x02210", 1, 1)]));
  assert.deepEqual(spans, [{ name: "Am", from: 0, to: 2, frets: [-1, 0, 2, 2, 1, 0] }]);
});

test("a riff moving along the strings gets no chord name", () => {
  // A minor pentatonic box, up and back down.
  const run = [[0, 5], [0, 8], [1, 5], [1, 7], [2, 5], [2, 7], [3, 5], [3, 7], [4, 5], [4, 8], [5, 5], [5, 8]];
  const beats = run.map(([string, fret], i) => ({ position: i, bar: Math.floor(i / 8), duration: 0.5, notes: [{ string, fret, techniques: [] }] }));
  assert.deepEqual(nameChords(tabOf(beats)), []);
});

test("reads pitch from the tab's own tuning", () => {
  const dropD = [38, 45, 50, 55, 59, 64];
  assert.equal(nameChords(tabOf([shape("000xxx", 0, 0)], dropD))[0].name, "D5");
});
