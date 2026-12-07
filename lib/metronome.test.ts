import { test } from "node:test";
import assert from "node:assert/strict";
import { upcomingBeats } from "./metronome.ts";

const round = (beats: { time: number; delay: number }[]) => beats.map((b) => [+b.time.toFixed(3), +b.delay.toFixed(3)]);

test("free-running: the beats in the window, with how far away each is", () => {
  assert.deepEqual(round(upcomingBeats(0.9, 0.5, 0.5)), [[1, 0.1]]);
  assert.deepEqual(round(upcomingBeats(1, 0.12, 0.5)), [[1, 0]]);
});

test("a loop books the next pass's first beat before the wrap happens", () => {
  // Loop 2 s to 4 s, beats every 0.5 s; at 3.9 s the 4 s beat isn't played
  // (it's the loop's end), the next click is the loop start, 0.1 s away.
  assert.deepEqual(round(upcomingBeats(3.9, 0.2, 0.5, { start: 2, end: 4 })), [[2, 0.1]]);
});

test("inside a loop the grid starts at the loop, even off the song's own grid", () => {
  assert.deepEqual(round(upcomingBeats(1.3, 0.5, 0.5, { start: 1.25, end: 3 })), [[1.75, 0.45]]);
});
