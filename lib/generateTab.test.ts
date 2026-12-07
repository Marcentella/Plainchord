import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Chord } from "./chords.ts";
import { EXTRA_ORDER, FEEL_ORDER, feelOptions, generateTab, type Feel, type GenerateOptions } from "./generateTab.ts";

const LIBRARY: Chord[] = JSON.parse(readFileSync(new URL("../data/chords.json", import.meta.url), "utf8"));
const chord = (name: string) => LIBRARY.find((c) => c.name === name)!;
const PLAIN = { walk: false, hammer: false, slide: false, openChange: false };

/** Bar `index` as "string:fret" + techniques per eighth, notes of a beat joined by "+". */
function bar(names: string[], options: GenerateOptions, index = 0): string[] {
  return generateTab(names.map(chord), options, "")
    .beats.filter((b) => b.bar === index)
    .map((b) => b.notes.map((n) => `${n.string}:${n.fret}${n.techniques.join("")}`).join("+"));
}
const plain = (name: string, feel: Feel) => bar([name], { feel, ...PLAIN });

test("calm: arpeggio climbs from the bass and back down", () => {
  assert.deepEqual(plain("Am", "calm"), ["1:0", "2:2", "3:2", "4:1", "5:0", "4:1", "3:2", "2:2"]);
  // Six strings: the A string is skipped, as in the usual G arpeggio.
  assert.deepEqual(plain("G", "calm"), ["0:3", "2:0", "3:0", "4:0", "5:3", "4:0", "3:0", "2:0"]);
  // Four strings: keeps bouncing over the three above the bass.
  assert.deepEqual(plain("D", "calm"), ["2:0", "3:2", "4:3", "5:2", "4:3", "3:2", "4:3", "5:2"]);
});

test("strum: down, down-up, up-down-up; ups catch the top strings", () => {
  const tab = generateTab([chord("G")], { feel: "strum", ...PLAIN }, "");
  const first = tab.beats.filter((b) => b.bar === 0);
  assert.deepEqual(first.map((b) => b.strum), ["down", "down", "up", "up", "down", "up"]);
  assert.deepEqual(first.map((b) => b.duration), [1, 0.5, 1, 0.5, 0.5, 0.5]);
  assert.deepEqual(first[0].notes.map((n) => n.string), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(first[2].notes.map((n) => n.string), [2, 3, 4, 5]);
  // The closing chord is one more downstroke.
  assert.equal(tab.beats.at(-1)!.strum, "down");
  // Before a hard change the last up hits the open strings, still strummed.
  const hard = generateTab([chord("Am"), chord("F")], feelOptions("strum"), "").beats.filter((b) => b.bar === 0).at(-1)!;
  assert.equal(hard.strum, "up");
  assert.ok(hard.notes.every((n) => n.fret === 0));
});

test("folk: travis alternates the bass on the beats and pinches beat one", () => {
  assert.deepEqual(plain("C", "folk"), ["1:3+5:0", "4:1", "2:2", "3:0", "1:3", "4:1", "2:2", "3:0"]);
  // E-string root: the thumb jumps to the D string.
  assert.deepEqual(plain("G", "folk"), ["0:3+5:3", "4:0", "2:0", "3:0", "0:3", "4:0", "2:0", "3:0"]);
  assert.deepEqual(plain("D", "folk"), ["2:0+5:2", "4:3", "3:2", "4:3", "2:0", "4:3", "3:2", "4:3"]);
});

test("rock: palm-muted power chords from the bass, the last two eighths open", () => {
  const g = plain("G", "rock");
  assert.deepEqual(g.slice(0, 2), ["0:3PM+1:5PM", "0:3PM+1:5PM"]);
  assert.deepEqual(g.slice(6), ["0:3+1:5", "0:3+1:5"]);
  assert.equal(plain("D", "rock")[7], "2:0+3:2");
});

test("ballad: three beats, bass then the top three strings up and back", () => {
  assert.deepEqual(plain("Am", "ballad"), ["1:0", "3:2", "4:1", "5:0", "4:1", "3:2"]);
  const tab = generateTab([chord("Am")], feelOptions("ballad"), "");
  assert.deepEqual(tab.timeSignature, { numerator: 3, denominator: 4 });
  assert.equal(tab.beats.at(-1)!.duration, 3);
});

test("hammer-on: a fretted note is played lifted, then hammered", () => {
  const hammer = { ...PLAIN, hammer: true };
  // Am arpeggio: D string open, then 0h2; the G string note makes room.
  assert.deepEqual(bar(["Am"], { feel: "calm", ...hammer }), ["1:0", "2:0", "2:2h", "4:1", "5:0", "4:1", "3:2", "2:2"]);
  // C Travis: B string open, then the thumb keeps its D while 0h1 lands.
  assert.deepEqual(bar(["C"], { feel: "folk", ...hammer }), ["1:3+5:0", "4:0", "2:2+4:1h", "3:0", "1:3", "4:1", "2:2", "3:0"]);
  // G: the bass is skipped; the top string goes 0h3 while the B string rings.
  assert.deepEqual(bar(["G"], { feel: "calm", ...hammer }).slice(4, 6), ["5:0", "4:0+5:3h"]);
  // Under a barre a lifted finger sounds the barre's fret: F's D string goes 1h3.
  assert.deepEqual(bar(["F"], { feel: "calm", ...hammer }).slice(1, 3), ["2:1", "2:3h"]);
});

test("walking bass steps through the key into the next chord", () => {
  const walk = { feel: "calm" as const, ...PLAIN, walk: true };
  // G -> Em: F# on the low E's 2nd fret.
  assert.deepEqual(bar(["G", "Em"], walk).slice(-1), ["0:2"]);
  // C -> G: B then A, down the A string.
  assert.deepEqual(bar(["C", "G"], walk).slice(-2), ["1:2", "1:0"]);
  // In G, D walks home through C, B, A; alone, D -> G reads as D major (C#).
  assert.deepEqual(bar(["G", "D"], walk, 1).slice(-3), ["1:3", "1:2", "1:0"]);
  assert.deepEqual(bar(["D", "G"], walk).slice(-3), ["1:4", "1:2", "1:0"]);
  // C -> Dm: neighbours, nothing between; the pattern stays.
  assert.deepEqual(bar(["C", "Dm"], walk), plain("C", "calm"));
  // The last chord walks back home to the closing bar: Em -> G.
  assert.deepEqual(bar(["G", "Em"], walk, 1).slice(-1), ["0:2"]);
});

test("slide: two frets below the next bass, sliding into it", () => {
  const slide = { feel: "rock" as const, ...PLAIN, slide: true };
  // Am -> C: the A string's 1st fret on the last eighth, then "/" into the 3rd.
  assert.deepEqual(bar(["Am", "C"], slide).slice(-1), ["1:1"]);
  assert.equal(bar(["Am", "C"], slide, 1)[0], "1:3PM/+2:5PM");
  // Into an open or 1st-fret bass there's no room below: no slide.
  assert.deepEqual(bar(["C", "Am"], slide), plain("C", "rock"));
});

test("a hard change rings open on its last eighth instead of walking", () => {
  const options = { feel: "calm" as const, ...PLAIN, walk: true, openChange: true };
  // Am -> F is hard; the last eighth (D string) is played open.
  assert.deepEqual(bar(["Am", "F"], options).slice(-1), ["2:0"]);
});

test("every chord pair gets playable notes in every feel with everything on", () => {
  const all = Object.fromEntries(EXTRA_ORDER.map((e) => [e, true]));
  for (const a of LIBRARY) {
    for (const b of LIBRARY) {
      for (const feel of FEEL_ORDER) {
        const tab = generateTab([a, b], { feel, ...all } as GenerateOptions, "");
        const notes = tab.beats.flatMap((beat) => beat.notes);
        const label = `${a.name} ${b.name} ${feel}`;
        assert.ok(notes.every((n) => n.fret !== null && n.fret >= 0 && n.fret <= 12 && n.string >= 0 && n.string <= 5), label);
        const bar0 = tab.beats.filter((beat) => beat.bar === 0);
        assert.equal(bar0.length, feel === "ballad" || feel === "strum" ? 6 : 8, label);
        assert.equal(bar0.reduce((sum, beat) => sum + beat.duration!, 0), feel === "ballad" ? 3 : 4, label);
        // Only chords are strummed; a walk or slide note never gets an arrow.
        assert.ok(tab.beats.every((beat) => !beat.strum || beat.notes.length > 1), label);
      }
    }
  }
});

test("one bar per chord, then the first chord rung out with the feel's tempo", () => {
  const tab = generateTab([chord("G"), chord("D")], { feel: "calm", ...PLAIN }, "G - D");
  assert.equal(tab.beats.length, 17);
  assert.deepEqual(tab.beats.map((b) => b.bar), [...Array(8).fill(0), ...Array(8).fill(1), 2]);
  assert.equal(tab.beats[16].duration, 4);
  assert.deepEqual(tab.beats[16].notes.map((n) => `${n.fret}${n.techniques.join("")}`), ["3~", "2~", "0", "0", "0", "3~"]);
  assert.deepEqual(tab.beats.map((b) => b.position), [...Array(17).keys()]);
  assert.equal(tab.tempo, 70);
  // The closing chord is strummed down in every feel; the bars before it aren't (outside Rasgueo).
  assert.equal(tab.beats[16].strum, "down");
  assert.ok(tab.beats.slice(0, 16).every((b) => !b.strum));
  // Kept on the tab, so history and reloads can regenerate it.
  assert.deepEqual(tab.generatedFrom, { chords: ["G", "D"], options: { feel: "calm", ...PLAIN } });
});

test("each feel's options turn on only what it offers", () => {
  assert.deepEqual(feelOptions("rock"), { feel: "rock", walk: false, hammer: false, slide: true, openChange: false });
  assert.deepEqual(feelOptions("folk"), { feel: "folk", walk: true, hammer: true, slide: false, openChange: true });
});
