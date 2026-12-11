import { test } from "node:test";
import assert from "node:assert/strict";
import { shapeChords, transposeChord, withCapo } from "./transpose.ts";
import { SHAPES } from "./keys.ts";

test("transposeChord moves the root and keeps the suffix", () => {
  assert.equal(transposeChord("G", 2), "A");
  assert.equal(transposeChord("C", 0), "C");
  assert.equal(transposeChord("Em7", 3), "Gm7");
  assert.equal(transposeChord("A", -2), "G");
  assert.equal(transposeChord("Bb", 1), "B");
  assert.equal(transposeChord("nope", 1), null);
});

test("transposeChord spells roots the way their key writes them", () => {
  assert.equal(transposeChord("G", 3), "Bb");
  assert.equal(transposeChord("D", 1), "Eb");
  assert.equal(transposeChord("C", 6), "F#");
  assert.equal(transposeChord("Em", 4), "G#m");
  assert.equal(transposeChord("Am", 1), "Bbm");
  assert.equal(transposeChord("Em", 2), "F#m");
});

test("shapeChords plays a shape in any key", () => {
  assert.deepEqual(shapeChords(SHAPES[0], 7), ["G", "C", "D"]);
  assert.deepEqual(shapeChords(SHAPES[1], 0), ["C", "G", "Am", "F"]);
  assert.deepEqual(shapeChords(SHAPES[4], 4), ["F#m", "B", "E"]);
});

test("withCapo raises fretted and open strings, never muted ones", () => {
  const c = { name: "C", frets: [-1, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0] };
  assert.deepEqual(withCapo(c, 2).frets, [-1, 5, 4, 2, 3, 2]);
  assert.deepEqual(withCapo(c, 0).frets, c.frets);
});
