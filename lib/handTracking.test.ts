import { test } from "node:test";
import assert from "node:assert/strict";
import { pickFrettingHand } from "./handTracking.ts";

const hand = (x: number, y: number) => ({ landmarks: [{ x, y }] });

test("pickFrettingHand: keeps the hand already read unless another is clearly more on the neck", () => {
  const real = hand(0.5, 0.6);
  const forearm = hand(0.7, 0.8);
  const wasReal = { x: 0.51, y: 0.6 };
  // Nothing read yet: most fingertips over the neck wins.
  assert.equal(pickFrettingHand([{ hand: real, onNeck: 3 }, { hand: forearm, onNeck: 4 }], null), forearm);
  // Reading the real hand: a forearm one fingertip ahead doesn't take over, two ahead does.
  assert.equal(pickFrettingHand([{ hand: real, onNeck: 3 }, { hand: forearm, onNeck: 4 }], wasReal), real);
  assert.equal(pickFrettingHand([{ hand: real, onNeck: 2 }, { hand: forearm, onNeck: 4 }], wasReal), forearm);
  // The read hand gone from the neck: whatever is left on it; nothing on it: no hand.
  assert.equal(pickFrettingHand([{ hand: real, onNeck: 0 }, { hand: forearm, onNeck: 1 }], wasReal), forearm);
  assert.equal(pickFrettingHand([{ hand: real, onNeck: 0 }], wasReal), null);
});
