// Relative imports only: exercised directly by `node --test`.
import type { Chord } from "./chords.ts";
import { nameChords } from "./chordName.ts";
import { assignHands, type Position } from "./fingering.ts";
import type { Tab } from "./tab.ts";

/**
 * The row above the tab: what the hand is doing, beat range by beat range.
 * A chord where lib/chordName.ts names one (its shape fingered by
 * lib/fingering.ts, for the diagram); elsewhere, the hand position as a
 * Roman numeral wherever it changes, the way classical guitar marks it.
 * from/to are beat positions, `to` exclusive.
 */
export type RowLabel =
  | { kind: "chord"; from: number; to: number; chord: Chord }
  | { kind: "position"; from: number; to: number; hand: number };

const notesOf = (frets: number[]): Position[] => frets.flatMap((fret, string) => (fret < 0 ? [] : [{ string, fret }]));
/** What the fretting hand plays each beat. Dead notes (no fret) and
 *  tapped ones (the picking hand's) are left out. */
const tabPositions = (tab: Tab): Position[][] =>
  tab.beats.map((b) =>
    b.notes.flatMap((n) => (n.fret === null || n.techniques.includes("T") ? [] : [{ string: n.string, fret: n.fret }])),
  );

export function chordRow(tab: Tab): RowLabel[] {
  const chords: RowLabel[] = nameChords(tab).map(({ name, frets, from, to }) => {
    const notes = notesOf(frets);
    const [{ fingers }] = assignHands([notes]);
    const byString = frets.map(() => 0);
    notes.forEach((n, i) => (byString[n.string] = fingers[i] ?? 0));
    return { kind: "chord", from, to, chord: { name, frets, fingers: byString } };
  });
  const positions = tabPositions(tab);
  const hands = assignHands(positions);

  const labels: RowLabel[] = [];
  let next = 0;
  let open: Extract<RowLabel, { kind: "position" }> | null = null;
  for (let i = 0; i < tab.beats.length; i++) {
    const chord = chords[next];
    if (chord && i >= chord.from) {
      labels.push(chord);
      next++;
      i = chord.to - 1;
      open = null;
      continue;
    }
    // Open strings and rests keep the hand where it was.
    if (!positions[i].some((p) => p.fret > 0) || open?.hand === hands[i].hand) {
      if (open) open.to = i + 1;
      continue;
    }
    open = { kind: "position", from: i, to: i + 1, hand: hands[i].hand };
    labels.push(open);
  }
  return labels;
}

export type NeckSpot = Position & { finger: number };

/** One hand position over a stretch of a passage: every spot the fingers
 *  press there (each once), the strings played open, and how many notes in
 *  it the hand can't reach from there (see assignHands). */
export type HandWindow = { hand: number; from: number; to: number; spots: NeckSpot[]; open: number[]; outOfReach: number };

/**
 * A passage (beats from..to, `to` exclusive) as the hand plays it: one
 * window per hand position, in order. One window means the whole passage
 * is played without moving the hand. Hands come from the whole tab, so
 * they agree with the numerals in the row.
 */
export function passageWindows(tab: Tab, from: number, to: number): HandWindow[] {
  const positions = tabPositions(tab);
  const hands = assignHands(positions);
  const windows: HandWindow[] = [];
  for (let i = Math.max(0, from); i < Math.min(to, positions.length); i++) {
    const { hand, fingers } = hands[i];
    let w = windows.at(-1);
    const fretted = positions[i].some((p) => p.fret > 0);
    // Open strings before the first fretted note go in that note's window.
    if (w && !w.spots.length && fretted) w.hand = hand;
    else if (!w || (fretted && w.hand !== hand)) {
      w = { hand, from: i, to: i, spots: [], open: [], outOfReach: 0 };
      windows.push(w);
    }
    w.to = i + 1;
    positions[i].forEach((p, n) => {
      const finger = fingers[n];
      if (finger === null) w.outOfReach++;
      else if (p.fret === 0) {
        if (!w.open.includes(p.string)) w.open.push(p.string);
      } else if (!w.spots.some((s) => s.string === p.string && s.fret === p.fret)) {
        w.spots.push({ ...p, finger });
      }
    });
  }
  return windows;
}

const ROMAN: [number, string][] = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];

/** 7 -> "VII", 12 -> "XII". */
export function roman(n: number): string {
  for (const [value, numeral] of ROMAN) if (n >= value) return numeral + roman(n - value);
  return "";
}
