// Relative imports only: exercised directly by `node --test`.
import type { Chord } from "./chords.ts";
import { nameChords } from "./chordName.ts";
import { assignHands, type HandNote, type Position } from "./fingering.ts";
import type { Tab, TabNote } from "./tab.ts";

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
/** Notes the fretting hand plays: not dead (no fret), not tapped (the
 *  picking hand's). */
const fretted = (n: TabNote) => n.fret !== null && !n.techniques.includes("T");

/** What the fretting hand plays each beat, with the source's written
 *  fingers and what ties a note to the previous beat's on its string. */
function tabPositions(tab: Tab): HandNote[][] {
  return tab.beats.map((b, i) =>
    b.notes.filter(fretted).map((n) => {
      const note: HandNote = { string: n.string, fret: n.fret!, ...(n.finger && { finger: n.finger }) };
      // Only from the beat right before: a "/7" sliding in from nowhere, or
      // a slide-out tag on its origin, has no note to tie to.
      const from = tab.beats[i - 1]?.notes.find((p) => p.string === n.string && fretted(p))?.fret;
      if (from != null && n.techniques.includes("/")) note.slideFrom = from;
      else if (from != null && n.techniques.some((t) => t === "h" || t === "p")) note.legato = true;
      return note;
    }),
  );
}

/** A note no hand position reaches together with the rest of its beat
 *  (see assignHands): two parts written on one staff. */
export const OUT_OF_REACH = -1;

/** Each note's finger, aligned with tab.beats[i].notes: 0 = open string,
 *  1-4 = index..pinky, OUT_OF_REACH, or null when the fretting hand doesn't
 *  play it (a dead or tapped note). */
export function tabFingers(tab: Tab): (number | null)[][] {
  const hands = assignHands(tabPositions(tab));
  return tab.beats.map((b, i) => {
    let k = 0;
    return b.notes.map((n) => (fretted(n) ? (hands[i].fingers[k++] ?? OUT_OF_REACH) : null));
  });
}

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
        w.spots.push({ string: p.string, fret: p.fret, finger });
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
