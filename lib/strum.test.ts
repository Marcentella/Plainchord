import { test } from "node:test";
import assert from "node:assert/strict";
import { chordsTab } from "./strum.ts";
import type { Chord } from "./chords.ts";

test("chordsTab: one downstroke per chord, muted strings left out, the last one rings a whole bar", () => {
  const C = { name: "C", frets: [-1, 3, 2, 0, 1, 0] } as Chord;
  const G = { name: "G", frets: [3, 2, 0, 0, 0, 3] } as Chord;
  const tab = chordsTab([C, G]);
  assert.deepEqual(
    tab.beats.map((b) => [b.bar, b.duration, b.strum, b.notes.map((n) => `${n.string}:${n.fret}`).join(" ")]),
    [
      [0, 1, "down", "1:3 2:2 3:0 4:1 5:0"],
      [1, 4, "down", "0:3 1:2 2:0 3:0 4:0 5:3"],
    ],
  );
});
