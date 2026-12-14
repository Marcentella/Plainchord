import { test } from "node:test";
import assert from "node:assert/strict";
import { JUMP_FRAMES, JumpGate } from "./jumpGate.ts";

// A 21-point hand ~100 px across in a 1000 x 1000 frame, wrist at (x, y).
const hand = (x: number, y: number) => Array.from({ length: 21 }, (_, i) => ({ x: x + (i % 5) * 0.02, y: y + Math.floor(i / 5) * 0.025 }));

test("JumpGate: small moves pass straight through", () => {
  const g = new JumpGate();
  g.gate(hand(0.5, 0.5), 1000, 1000);
  const moved = hand(0.51, 0.5);
  assert.equal(g.gate(moved, 1000, 1000), moved);
});

test("JumpGate: a teleport that comes back is never shown", () => {
  const g = new JumpGate();
  const home = hand(0.5, 0.5);
  g.gate(home, 1000, 1000);
  assert.equal(g.gate(hand(0.1, 0.1), 1000, 1000), home);
  assert.equal(g.gate(hand(0.1, 0.1), 1000, 1000), home);
  const back = hand(0.5, 0.5);
  assert.equal(g.gate(back, 1000, 1000), back);
});

test("JumpGate: a jump that holds is accepted after JUMP_FRAMES frames", () => {
  const g = new JumpGate();
  const home = hand(0.5, 0.5);
  g.gate(home, 1000, 1000);
  for (let n = 1; n < JUMP_FRAMES; n++) assert.equal(g.gate(hand(0.1, 0.1), 1000, 1000), home);
  const there = hand(0.1, 0.1);
  assert.equal(g.gate(there, 1000, 1000), there);
});

test("JumpGate: a jump that keeps jumping elsewhere is held, reset starts over", () => {
  const g = new JumpGate();
  const home = hand(0.5, 0.5);
  g.gate(home, 1000, 1000);
  for (let n = 0; n < 8; n++) assert.equal(g.gate(hand(n % 2 ? 0.1 : 0.85, 0.1), 1000, 1000), home);
  g.reset();
  const fresh = hand(0.1, 0.8);
  assert.equal(g.gate(fresh, 1000, 1000), fresh);
});
