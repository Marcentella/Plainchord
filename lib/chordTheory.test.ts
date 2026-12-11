import { test } from "node:test";
import assert from "node:assert/strict";
import { role, rootPc, scaleOnString, spell, stringPcs } from "./chordTheory.ts";

test("rootPc reads the root off a chord name", () => {
  assert.equal(rootPc("C"), 0);
  assert.equal(rootPc("C#m"), 1);
  assert.equal(rootPc("Bb"), 10);
  assert.equal(rootPc("Am7"), 9);
});

test("scaleOnString starts each key on the bass string nearer the nut", () => {
  assert.deepEqual(scaleOnString(0), { string: 1, frets: [3, 5, 7, 8, 10, 12, 14, 15] });
  assert.deepEqual(scaleOnString(7), { string: 0, frets: [3, 5, 7, 8, 10, 12, 14, 15] });
  assert.deepEqual(scaleOnString(9).frets.slice(0, 2), [0, 2]);
  assert.equal(scaleOnString(4).string, 0);
});

test("role names each string of an open chord", () => {
  const c = [-1, 3, 2, 0, 1, 0];
  assert.deepEqual(stringPcs(c).map((pc) => (pc === null ? null : role(pc, 0))), [null, "1", "3", "5", "1", "3"]);
  assert.equal(role(7, 4), "3"); // Em's G: the minor third
  assert.equal(role(2, 0, true), "9");
  assert.equal(role(2, 0), "2");
});

test("spell writes the 7th of a 7 chord with a flat", () => {
  assert.equal(spell(10, 0), "Bb");
  assert.equal(spell(1, 9), "C#");
  assert.equal(spell(8, 4), "G#");
});
