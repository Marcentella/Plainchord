import { test } from "node:test";
import assert from "node:assert/strict";
import { LightWatch, boxAround, lightIssue, lightStats } from "./lightCheck.ts";

const W = 120;
const H = 80;
/** Stripes 6 px wide between `lo` and `hi`, like fret wires against the fretboard. */
function stripes(lo: number, hi: number) {
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = Math.floor(x / 6) % 2 ? hi : lo;
  return { data, width: W, height: H };
}
/** Box blur of the given radius, run twice (close to a Gaussian). */
function blur(img: ReturnType<typeof stripes>, r: number) {
  let src = img.data;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(src.length);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let s = 0;
        let n = 0;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < W) {
            s += src[y * W + xx];
            n++;
          }
        }
        out[y * W + x] = s / n;
      }
    src = out;
  }
  return { ...img, data: src };
}

test("lightIssue: sharp, dark, washed out and blurry pictures", () => {
  assert.equal(lightIssue(lightStats(stripes(40, 200))), null);
  assert.equal(lightIssue(lightStats(stripes(5, 60))), "dark");
  assert.equal(lightIssue(lightStats(stripes(110, 150))), "flat");
  assert.equal(lightIssue(lightStats(blur(stripes(40, 200), 2))), "blurry");
  // Whole picture: soft counts as fine, only a clearly smeared one is blurry; a blown-out one is flat.
  assert.equal(lightIssue({ mean: 110, contrast: 60, sharpness: 0.2 }, true), null);
  assert.equal(lightIssue({ mean: 110, contrast: 78, sharpness: 0.01 }, true), "blurry");
  assert.equal(lightIssue({ mean: 255, contrast: 0, sharpness: 0 }, true), "flat");
});

test("lightStats: only the box counts", () => {
  const img = stripes(40, 200);
  img.data.fill(0, 0, W * 40); // top half black
  assert.equal(lightIssue(lightStats(img, { x0: 0, y0: 40, x1: W, y1: H })), null);
  assert.equal(lightIssue(lightStats(img, { x0: 0, y0: 0, x1: W, y1: 40 })), "dark");
});

test("boxAround: grows, clips, and refuses a box too small to judge", () => {
  assert.deepEqual(boxAround([{ x: 0.25, y: 0.25 }, { x: 0.5, y: 0.5 }], 0.5, 100, 100), { x0: 12, y0: 12, x1: 63, y1: 63 });
  assert.deepEqual(boxAround([{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }], 0.5, 100, 100), { x0: 0, y0: 0, x1: 75, y1: 75 });
  assert.equal(boxAround([{ x: 0.5, y: 0.5 }], 0.5, 100, 100), null);
  assert.equal(boxAround([], 0.5, 100, 100), null);
});

test("LightWatch: a problem shows only once it lasts, and clears once fixed for a while", () => {
  const watch = new LightWatch();
  assert.equal(watch.update("blurry", 0), null);
  assert.equal(watch.update(null, 500), null); // one blurry moment: nothing
  assert.equal(watch.update("dark", 1000), null);
  assert.equal(watch.update("dark", 2900), null);
  assert.equal(watch.update("dark", 3000), "dark");
  assert.equal(watch.update(null, 3500), "dark"); // a good moment doesn't clear it yet
  assert.equal(watch.update("dark", 3700), "dark");
  assert.equal(watch.update(null, 4000), "dark");
  assert.equal(watch.update(null, 5000), null);
});
