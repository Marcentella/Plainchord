import { test } from "node:test";
import assert from "node:assert/strict";
import { Spread } from "./spread.ts";

test("Spread is max − min over the window, and forgets older samples", () => {
  const s = new Spread(1000);
  assert.equal(s.get(), null);
  s.push(2.0, 0);
  s.push(2.6, 100);
  s.push(1.9, 200);
  assert.ok(Math.abs(s.get()! - 0.7) < 1e-9);
  s.push(2.0, 1150); // the 2.0 and 2.6 at 0 and 100 ms fall out
  assert.ok(Math.abs(s.get()! - 0.1) < 1e-9);
  s.push(null, 1200); // a missing reading isn't a sample
  assert.equal(s.count, 2);
});
