import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTab, MAX_BEATS } from "./parseTab.ts";
import { TECHNIQUE_SYMBOLS } from "./tab.ts";
import glossaryData from "../data/glossary.json" with { type: "json" };

const SIX_LINE_LABELS = ["e|", "B|", "G|", "D|", "A|", "E|"];

/** Builds a labeled 6-line block from top (high e) to bottom (low E). */
function tab(lines: [string, string, string, string, string, string]): string {
  return lines.map((l, i) => `${SIX_LINE_LABELS[i]}${l}`).join("\n");
}

test("every TechniqueSymbol still exists as a glossary entry symbol", () => {
  const glossarySymbols = new Set(glossaryData.map((e: { symbol: string }) => e.symbol));
  for (const symbol of TECHNIQUE_SYMBOLS) {
    assert.ok(glossarySymbols.has(symbol), `"${symbol}" has no matching glossary entry`);
  }
});

test("parses a single fretted note", () => {
  // Third line of a labeled block (e,B,G,D,A,E) is G, which is string index 3
  // (E A D G B e — see lib/chords.ts's own string-order convention).
  const result = parseTab(
    tab(["-----", "-----", "--0--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats.length, 1);
  assert.deepEqual(result.tab.beats[0].notes, [{ string: 3, fret: 0, techniques: [] }]);
});

test("a plain-text beat has no duration — no rhythm notation to read one from", () => {
  const result = parseTab(
    tab(["-----", "-----", "--0--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats[0].duration, undefined);
});

test("labels of different widths still align columns per-line", () => {
  // "e|" (2 chars) vs "E |" (3 chars) — each line's own label is stripped
  // independently, so both remainders start at column 0.
  const result = parseTab(
    ["e|--0--", "B |--0--", "G  |--0--", "D|--0--", "A|--0--", "E |--0--"].join("\n"),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  // All 6 strings fretted at the same column -> one beat, 6 notes.
  assert.equal(result.tab.beats.length, 1);
  assert.equal(result.tab.beats[0].notes.length, 6);
});

test("a hammer-on tags the arriving note, not the origin", () => {
  const result = parseTab(
    tab(["-----", "-----", "--5h7--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats.length, 2);
  assert.deepEqual(result.tab.beats[0].notes[0], { string: 3, fret: 5, techniques: [] });
  assert.deepEqual(result.tab.beats[1].notes[0], { string: 3, fret: 7, techniques: ["h"] });
});

test("a bend keeps the written target fret", () => {
  const result = parseTab(
    tab(["-----", "-----", "--7b9--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats.length, 1);
  assert.deepEqual(result.tab.beats[0].notes[0], {
    string: 3,
    fret: 7,
    techniques: ["b"],
    bendTo: 9,
    // 7 -> 9 is a whole step (2 semitones) -> 4 quarter-tones, same units
    // as Guitar Pro's own bend amount (see lib/tab.ts's TabNote.bendAmount).
    bendAmount: 4,
  });
});

test("a half-step bend (one fret) computes bendAmount 2, not the full-step 4", () => {
  const result = parseTab(
    tab(["-----", "-----", "--7b8--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats[0].notes[0].bendAmount, 2);
});

test("a bend followed by vibrato stacks both technique tags", () => {
  const result = parseTab(
    tab(["-----", "-----", "--7b9~--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.tab.beats[0].notes[0], {
    string: 3,
    fret: 7,
    techniques: ["b", "~"],
    bendTo: 9,
    bendAmount: 4,
  });
});

test("a dead note has no fret", () => {
  const result = parseTab(
    tab(["-----", "-----", "--x--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.tab.beats[0].notes[0], { string: 3, fret: null, techniques: ["x"] });
});

test("a two-digit fret merges with an overlapping single-digit fret into one beat", () => {
  const result = parseTab(
    tab(["--12---", "-------", "---5---", "-------", "-------", "-------"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats.length, 1);
  const frets = result.tab.beats[0].notes.map((n) => n.fret).sort((a, b) => a! - b!);
  assert.deepEqual(frets, [5, 12]);
});

test("a bend release ('r7') belongs to the bent note: no extra note, nothing ignored", () => {
  const result = parseTab(
    tab(["-----", "-----", "--7b9r7--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.ignoredChars, 0);
  assert.equal(result.tab.beats.length, 1);
  assert.deepEqual(result.tab.beats[0].notes[0], { string: 3, fret: 7, techniques: ["b"], bendTo: 9, bendAmount: 4 });
});

test("a single stray character (e.g. tremolo picking's '^') no longer drops the whole block", () => {
  const result = parseTab(
    tab(["-----", "-----", "--5^--7--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.skippedBlocks, 0);
  assert.equal(result.tab.beats.length, 2);
  assert.equal(result.ignoredChars, 1);
});

test("two stray characters on one line still causes that block to be skipped (MAX_STRAY_CHARS is deliberate, not an oversight)", () => {
  const result = parseTab(
    tab(["-----", "-----", "--5&--7=--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, "wrongStringCount");
});

test("inline PM/PH written directly on a note line (not the separate annotation-line convention) is still out of scope, and its block is skipped", () => {
  const result = parseTab(
    tab(["-----", "-----", "--5PM--7--", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, "wrongStringCount");
});

test("a PM annotation line tags every note under its span", () => {
  const input = [
    "  PM--------|",
    "e|----------|",
    "B|----------|",
    "G|--0---0---|",
    "D|----------|",
    "A|----------|",
    "E|----------|",
  ].join("\n");
  const result = parseTab(input);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats.length, 2);
  assert.ok(result.tab.beats[0].notes[0].techniques.includes("PM"));
  assert.ok(result.tab.beats[1].notes[0].techniques.includes("PM"));
});

test("a bar line advances every beat after it to the next bar", () => {
  const result = parseTab(
    tab(["--0--|--0--", "-----|-----", "-----|-----", "-----|-----", "-----|-----", "-----|-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats.length, 2);
  assert.equal(result.tab.beats[0].bar, 0);
  assert.equal(result.tab.beats[1].bar, 1);
});

test("two separate systems keep counting position and bar upward", () => {
  const input = [
    tab(["--0--", "-----", "-----", "-----", "-----", "-----"]),
    "",
    tab(["--0--", "-----", "-----", "-----", "-----", "-----"]),
  ].join("\n");
  const result = parseTab(input);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats.length, 2);
  assert.equal(result.tab.beats[0].position, 0);
  assert.equal(result.tab.beats[1].position, 1);
  assert.ok(result.tab.beats[1].bar > result.tab.beats[0].bar);
});

test("a 4-line block is skipped, not misread as 6 strings", () => {
  const fourLine = ["e|--0--", "B|-----", "G|-----", "D|-----"].join("\n");
  const sixLine = tab(["--0--", "-----", "-----", "-----", "-----", "-----"]);
  const result = parseTab([fourLine, "", sixLine].join("\n"));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.skippedBlocks, 1);
});

test("wrong string count with no valid 6-line block anywhere", () => {
  const result = parseTab(["e|--0--", "B|-----", "G|-----", "D|-----"].join("\n"));
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, "wrongStringCount");
});

test("prose with no staff lines at all", () => {
  const result = parseTab("Este es un ejercicio de práctica, no una canción.");
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, "noStaff");
});

test("truncates past MAX_BEATS and reports the real total", () => {
  const beatCount = MAX_BEATS + 10;
  const line = Array.from({ length: beatCount }, () => "0-").join("");
  const result = parseTab(
    tab([line, "", "", "", "", ""].map((l, i) => (i === 0 ? l : "-".repeat(line.length)))),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.tab.beats.length, MAX_BEATS);
  assert.equal(result.truncatedFrom, beatCount);
});

// The writer pads every line so simultaneous notes share a column: a
// technique's letters on one string are matched by dashes on the others.
test("techniques on one string don't push the other strings out of step", () => {
  const input = [
    "e|------------------|-----------------|",
    "B|-----8b10~---8----|--5h6-----5------|",
    "G|-----7b9-----7----|--5-------5------|",
    "D|------------------|--7-------7------|",
    "A|------------------|-----------------|",
    "E|------------------|-----------------|",
  ].join("\n");
  const result = parseTab(input);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const beats = result.tab.beats.map((b) => [b.bar, b.notes.map((n) => `${n.string}:${n.fret}`).sort().join(" ")]);
  assert.deepEqual(beats, [
    [0, "3:7 4:8"],
    [0, "3:7 4:8"],
    [1, "2:7 3:5 4:5"],
    [1, "4:6"],
    [1, "2:7 3:5 4:5"],
  ]);
});

test("other bend spellings: target in parentheses, '^', pre-bend 'pb', and no written target", () => {
  const result = parseTab(
    tab(["-----", "--7b(9)--5^7--3pb5--8b--", "-----", "-----", "-----", "-----"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.ignoredChars, 0);
  assert.deepEqual(
    result.tab.beats.map((b) => [b.notes[0].fret, b.notes[0].bendTo]),
    [[7, 9], [5, 7], [3, 5], [8, undefined]],
  );
  assert.ok(result.tab.beats.every((b) => b.notes[0].techniques.includes("b")));
});

test("'<12>' is a natural harmonic on fret 12, in step with the other strings", () => {
  const result = parseTab(
    tab(["--<12>--", "--<12>--", "--<12>--", "-------", "-------", "-------"]),
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.ignoredChars, 0);
  assert.equal(result.tab.beats.length, 1);
  assert.deepEqual(result.tab.beats[0].notes.map((n) => [n.fret, n.techniques]), [[12, ["NH"]], [12, ["NH"]], [12, ["NH"]]]);
});

test("repeat signs and a trailing repeat count are not notes and not noise", () => {
  const input = [
    "e||:--0--:||  x2",
    "B||*-----*||",
    "G||:-----:||",
    "D||:-----:||",
    "A||:-----:||",
    "E||:-----:||   (x4)",
  ].join("\n");
  const result = parseTab(input);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.ignoredChars, 0);
  assert.equal(result.tab.beats.length, 1);
  assert.deepEqual(result.tab.beats[0].notes, [{ string: 5, fret: 0, techniques: [] }]);
});

test("a 'P.M.' annotation tags only the notes under it, counted from the raw line (label included)", () => {
  const input = [
    "  P.M.----     ",
    "e|------------|",
    "B|------------|",
    "G|------------|",
    "D|------------|",
    "A|--3--3---3--|",
    "E|--1--1---1--|",
  ].join("\n");
  const result = parseTab(input);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(
    result.tab.beats.map((b) => b.notes.every((n) => n.techniques.includes("PM"))),
    [true, true, false],
  );
});

test("an 'N.H.' annotation line tags natural harmonics", () => {
  const input = ["  N.H.", "e|--12--|", "B|------|", "G|------|", "D|------|", "A|------|", "E|------|"].join("\n");
  const result = parseTab(input);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.tab.beats[0].notes[0].techniques, ["NH"]);
});

test("the labels' tuning is kept when it isn't standard (drop D, a half step down)", () => {
  const block = (labels: string[]) => labels.map((l) => `${l}|--0--|`).join("\n");
  const dropD = parseTab(block(["e", "B", "G", "D", "A", "D"]));
  assert.equal(dropD.ok, true);
  if (!dropD.ok) return;
  assert.deepEqual(dropD.tab.tuning, ["D", "A", "D", "G", "B", "E"]);
  assert.deepEqual(dropD.tab.tuningMidi, [38, 45, 50, 55, 59, 64]);

  const halfDown = parseTab(block(["eb", "Bb", "Gb", "Db", "Ab", "Eb"]));
  assert.equal(halfDown.ok, true);
  if (!halfDown.ok) return;
  assert.deepEqual(halfDown.tab.tuningMidi, [39, 44, 49, 54, 58, 63]);

  const standard = parseTab(block(["e", "B", "G", "D", "A", "E"]));
  assert.equal(standard.ok, true);
  if (!standard.ok) return;
  assert.equal(standard.tab.tuning, undefined);
});

test("the example tab parses cleanly and every bar of its rhythm adds up to 4/4", async () => {
  const { EXAMPLE_TAB, buildExampleTab } = await import("./exampleTab.ts");
  const result = parseTab(EXAMPLE_TAB);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.ignoredChars, 0);
  assert.equal(result.skippedBlocks, 0);
  const techniques = new Set(result.tab.beats.flatMap((b) => b.notes.flatMap((n) => n.techniques)));
  assert.deepEqual([...techniques].sort(), ["/", "b", "h", "p", "~"]);

  const tab = buildExampleTab("Ejemplo");
  assert.equal(tab.tempo, 80);
  const perBar = new Map<number, number>();
  for (const beat of tab.beats) {
    assert.ok(beat.duration! > 0);
    perBar.set(beat.bar, (perBar.get(beat.bar) ?? 0) + beat.duration!);
  }
  assert.deepEqual([...perBar.values()], [4, 4, 4, 4, 4]);
  assert.equal(tab.beats.at(-1)!.notes.length, 5); // the closing Am
});
