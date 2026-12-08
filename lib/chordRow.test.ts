import { test } from "node:test";
import assert from "node:assert/strict";
import { OUT_OF_REACH, chordRow, passageWindows, roman, tabFingers } from "./chordRow.ts";
import type { Tab, TabBeat } from "./tab.ts";

const single = (string: number, fret: number, position: number, bar: number): TabBeat => ({
  position,
  bar,
  duration: 0.5,
  notes: [{ string, fret, techniques: [] }],
});
const strum = (frets: string, position: number, bar: number): TabBeat => ({
  position,
  bar,
  notes: [...frets].flatMap((f, string) => (f === "x" ? [] : [{ string, fret: Number(f), techniques: [] }])),
});

test("chords, then a riff: the chord's name and fingered shape, then where the hand goes", () => {
  // Am for a bar, then a run in V that climbs to VIII on the G string.
  const riff = [5, 7, 8, 5, 7, 9, 10, 12].map((fret, i) => single(3, fret, 1 + i, 1 + Math.floor(i / 4)));
  const tab: Tab = { beats: [strum("x02210", 0, 0), ...riff] };
  assert.deepEqual(chordRow(tab), [
    { kind: "chord", from: 0, to: 1, chord: { name: "Am", frets: [-1, 0, 2, 2, 1, 0], fingers: [0, 0, 2, 3, 1, 0] } },
    { kind: "position", from: 1, to: 6, hand: 5 },
    { kind: "position", from: 6, to: 9, hand: 8 },
  ]);
});

test("open strings and rests stay in the position before them", () => {
  const beats = [single(3, 7, 0, 0), single(5, 0, 1, 0), { position: 2, bar: 0, notes: [] }, single(3, 10, 3, 0)];
  assert.deepEqual(chordRow({ beats }), [{ kind: "position", from: 0, to: 4, hand: 7 }]);
});

test("roman numerals", () => {
  assert.deepEqual([1, 4, 5, 7, 9, 12, 14, 19].map(roman), ["I", "IV", "V", "VII", "IX", "XII", "XIV", "XIX"]);
});

test("a passage that fits one position is one window: every spot once, with its finger", () => {
  const riff = [5, 7, 8, 5, 7, 9, 10, 12].map((fret, i) => single(3, fret, i, Math.floor(i / 4)));
  const tab: Tab = { beats: [...riff, single(5, 0, 8, 2)] };
  assert.deepEqual(passageWindows(tab, 0, 5), [
    { hand: 5, from: 0, to: 5, open: [], outOfReach: 0, spots: [{ string: 3, fret: 5, finger: 1 }, { string: 3, fret: 7, finger: 3 }, { string: 3, fret: 8, finger: 4 }] },
  ]);
  // The whole riff needs a shift: two windows, split where the hand moves.
  const whole = passageWindows(tab, 0, 9);
  assert.deepEqual(whole.map((w) => [w.hand, w.from, w.to, w.open]), [[5, 0, 5, []], [8, 5, 9, [5]]]);
  assert.deepEqual(whole[1].spots.map((s) => [s.fret, s.finger]), [[9, 2], [10, 3], [12, 4]]);
});

test("tapped notes belong to the picking hand: not in the fretting hand's map", () => {
  // Hammer-on riff on the e string: 8 fretted, 15 tapped, back to 12.
  const beats: TabBeat[] = [
    single(5, 8, 0, 0),
    { position: 1, bar: 0, duration: 0.5, notes: [{ string: 5, fret: 15, techniques: ["T"] }] },
    single(5, 12, 2, 0),
  ];
  const windows = passageWindows({ beats }, 0, 3);
  assert.deepEqual(windows.map((w) => [w.hand, w.spots.map((s) => s.fret)]), [[8, [8, 12]]]);
});

test("tabFingers: one per note, aligned with the tab; slides and hammer-ons read from the techniques", () => {
  const note = (string: number, fret: number | null, techniques: TabBeat["notes"][number]["techniques"] = []) => ({ string, fret, techniques });
  const beat = (position: number, ...notes: TabBeat["notes"]): TabBeat => ({ position, bar: 0, notes });
  const tab: Tab = {
    beats: [
      beat(0, note(3, 5)),
      beat(1, note(3, 7, ["/"])),
      beat(2, note(3, 9, ["/"]), note(5, null, ["x"])),
      beat(3, note(5, 0), note(2, 12, ["T"])),
    ],
  };
  // The slide stays on the ring finger; dead and tapped notes get none.
  assert.deepEqual(tabFingers(tab), [[3], [3], [3, null], [0, null]]);
});

test("tabFingers: an octave no hand spans marks the far note out of reach", () => {
  const octave = (position: number, low: number): TabBeat => ({
    position,
    bar: 0,
    notes: [
      { string: 2, fret: low, techniques: [] },
      { string: 3, fret: low + 7, techniques: [] },
    ],
  });
  const fingers = tabFingers({ beats: [octave(0, 8), octave(1, 7), octave(2, 8)] });
  for (const beat of fingers) assert.equal(beat.filter((f) => f === OUT_OF_REACH).length, 1);
});
