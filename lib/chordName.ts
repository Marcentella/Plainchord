// Relative imports only: exercised directly by `node --test`.
import { groupIntoBars } from "./groupIntoBars.ts";
import type { Tab, TabBeat } from "./tab.ts";

/**
 * Names the chords a tab plays, from its notes alone: the row of chord
 * names above the tab. Works the same on any source (generated, Guitar Pro,
 * MusicXML, plain text). A generated tab's `generatedFrom` is never read
 * here; it's the answer key lib/chordName.test.ts checks this against.
 *
 * Two steps. First, which notes belong together: one bar, split in half
 * (and again, down to one beat) wherever the second half starts a new
 * chord: a strum, or its own root in the bass, under a chord the first
 * half's isn't part of (an arpeggio's second half restating the same shape
 * doesn't count). Notes
 * count by length and beat, and less when they look like passing notes: a
 * hammer-on's lifted note, a slide's start, a lead-in in the bar's last
 * beat. Second, naming: every root x quality template is tried, and the
 * one whose notes carry the most of the weight wins; the bass breaks ties
 * (C6 and Am7 are the same notes). When unsure, no name: a blank is better
 * than a wrong chord.
 */

export type ChordSpan = {
  /** American spelling, like data/chords.json ("F#m", "Bb", "A5"). */
  name: string;
  /** First beat (TabBeat.position) and the one after the last. */
  from: number;
  to: number;
  /** The shape actually played, low E to high e (-1 = not played), for the
   *  diagram: per string, the fret that rang longest in the span. */
  frets: number[];
};

const STANDARD_TUNING = [40, 45, 50, 55, 59, 64];
// The library's spellings (C#m, F#m, G#m, Bb).
// ponytail: fixed spelling per root, so Ab major reads "G#"; spell from the
// detected key (lib/keys.ts noteName) if flat-key imports start showing it.
const ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];

/** Suffix -> semitones above the root: root, third (or sus), fifth, then
 *  the added note, if any. */
const QUALITIES: [string, number[]][] = [
  ["", [0, 4, 7]],
  ["m", [0, 3, 7]],
  ["5", [0, 7]],
  ["7", [0, 4, 7, 10]],
  ["m7", [0, 3, 7, 10]],
  ["maj7", [0, 4, 7, 11]],
  ["6", [0, 4, 7, 9]],
  ["sus2", [0, 2, 7]],
  ["sus4", [0, 5, 7]],
  ["add9", [0, 4, 7, 2]],
  ["dim", [0, 3, 6]],
  ["aug", [0, 4, 8]],
];

/** Calibration knobs, tuned on generated tabs (see the test). */
export const NAMING = {
  /** A template's every note must carry this share of the span's weight,
   *  so a passing note can't turn C into Cadd9. */
  minTone: 0.12,
  /** Same, for an added 6th, 7th or 9th: higher, since a passing note
   *  landing on one is common (a hammer-on's lifted note). */
  minAdded: 0.13,
  /** Share of the weight the chord's notes must cover. */
  minInside: 0.6,
  /** Share of the weight on each string's main fret. A held shape is near
   *  1; a riff moving along the strings is low, and gets no chord name. */
  minHeld: 0.7,
  /** Added when the root is the bass note. */
  bassBonus: 0.3,
  /** Offbeat notes count this much of a downbeat's. */
  offbeat: 0.75,
  /** A note left by hammer-on, pull-off or slide (the next note on its
   *  string is tagged h, p or /) is an ornament: a hammer-on's lifted
   *  note, a slide's starting fret. It counts this much. */
  legato: 0.25,
  /** Notes in a bar's last beat often lead into the next chord (a bass
   *  walk, open strings while the hand moves). They count this much. */
  lastBeat: 0.25,
};

/** onset: quarters from the bar's start; last: in the bar's last beat. */
type Timed = { beat: TabBeat; onset: number; last: boolean };

/** opensChange: this span could start a new chord — it opens on a strum
 *  (three or more notes at once, not an upstroke) or on its own root in
 *  the bass. An
 *  arpeggio's second half, opening on a treble note, doesn't. */
type Named = Omit<ChordSpan, "from" | "to"> & { tones: number[]; opensChange: boolean };

/** Chords whose fifth may be missing (C7 as x3231x, a two-note shell). */
const SHELLS = new Set(["", "m", "7", "m7", "maj7"]);

function nameSpan(span: Timed[], tuning: number[], ornaments: Set<string>): Named | null {
  const pcWeight = new Array<number>(12).fill(0);
  const fretWeight = tuning.map(() => new Map<number, number>());
  let total = 0;
  let bass: number | null = null;
  let bassString = 0;
  let firstNotes = 0;
  let firstLow = Infinity;
  let lowest = Infinity;
  for (const { beat, onset, last } of span) {
    const weight =
      (beat.duration ?? 1) * (Number.isInteger(onset) ? 1 : NAMING.offbeat) * (last ? NAMING.lastBeat : 1);
    const pitches: number[] = [];
    for (const n of beat.notes) {
      if (n.fret === null || tuning[n.string] === undefined) continue;
      const pitch = tuning[n.string] + n.fret;
      const w = ornaments.has(`${beat.position}:${n.string}`) ? weight * NAMING.legato : weight;
      pitches.push(pitch);
      pcWeight[pitch % 12] += w;
      fretWeight[n.string].set(n.fret, (fretWeight[n.string].get(n.fret) ?? 0) + w);
      total += w;
    }
    if (!pitches.length) continue;
    lowest = Math.min(lowest, ...pitches);
    if (bass === null) {
      firstLow = Math.min(...pitches);
      bass = firstLow % 12;
      bassString = beat.notes.find((n) => n.fret !== null && tuning[n.string] + n.fret === firstLow)!.string;
      // An upstroke only catches the top strings, and a change never starts on one.
      firstNotes = beat.strum === "up" ? 0 : pitches.length;
    }
  }
  if (!total) return null;
  const lowestFirst = firstLow === lowest;
  const held = fretWeight.reduce((sum, frets) => sum + Math.max(0, ...frets.values()), 0) / total;
  if (held < NAMING.minHeld) return null;

  const w = pcWeight.map((x) => x / total);
  // A full chord takes three strings; on two, only a power chord.
  const strings = fretWeight.filter((m) => m.size).length;
  let best: { name: string; score: number; root: number; tones: number[] } | null = null;
  for (let root = 0; root < 12; root++) {
    for (const [suffix, intervals] of QUALITIES) {
      if (strings < 3 && suffix !== "5") continue;
      // A power chord sits on the low strings, root in the bass; two notes a
      // fifth apart on the B and e strings are a lead double-stop.
      if (suffix === "5" && (root !== bass || bassString > 2)) continue;
      const tones = intervals.map((i) => (root + i) % 12);
      // The fifth is often left out of a triad or seventh chord (C7 as
      // x3231x), when the bass already says which note is the root.
      const fifthOptional = root === bass && SHELLS.has(suffix);
      const missing = (t: number, i: number) =>
        w[t] < (i >= 3 ? NAMING.minAdded : NAMING.minTone) && !(fifthOptional && i === 2);
      if (tones.some(missing)) continue;
      const inside = tones.reduce((sum, t) => sum + w[t], 0);
      if (inside < NAMING.minInside) continue;
      const score = inside + (root === bass ? NAMING.bassBonus : 0);
      if (!best || score > best.score) best = { name: ROOTS[root] + suffix, score, root, tones };
    }
  }
  if (!best) return null;
  const frets = fretWeight.map((m) =>
    m.size ? [...m.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0] : -1,
  );
  const opensChange = firstNotes >= 3 || (lowestFirst && bass === best.root);
  return { name: best.name, frets, tones: best.tones, opensChange };
}

/** The tab's chords in order, consecutive repeats merged. Spans with no
 *  clear chord are simply absent. */
export function nameChords(tab: Tab): ChordSpan[] {
  const tuning = tab.tuningMidi ?? STANDARD_TUNING;
  const ornaments = new Set<string>();
  const lastOn = new Map<number, number>(); // string -> position of its latest note
  for (const beat of tab.beats) {
    for (const n of beat.notes) {
      const from = lastOn.get(n.string);
      if (from !== undefined && n.techniques.some((t) => t === "h" || t === "p" || t === "/")) ornaments.add(`${from}:${n.string}`);
      lastOn.set(n.string, beat.position);
    }
  }

  const spans: ChordSpan[] = [];
  const contains = (a: Named, b: Named) => b.tones.every((t) => a.tones.includes(t));
  const add = (part: Timed[], named: Named | null) => {
    if (!named || !part.length) return;
    const { name, frets } = named;
    const from = part[0].beat.position;
    const to = part.at(-1)!.beat.position + 1;
    const prev = spans.at(-1);
    if (prev && prev.name === name && prev.to === from) prev.to = to;
    else spans.push({ name, frets, from, to });
  };
  // The renderer's own bars, so a bar-less paste is cut where it's drawn.
  for (const beats of groupIntoBars(tab.beats)) {
    const bar: Timed[] = [];
    for (const beat of beats) {
      const prev = bar.at(-1);
      bar.push({ beat, onset: prev ? prev.onset + (prev.beat.duration ?? 1) : 0, last: false });
    }
    const length = bar.at(-1)!.onset + (bar.at(-1)!.beat.duration ?? 1);
    // A one-beat bar (a closing chord) has no lead-in to discount.
    for (const t of bar) t.last = length > 1 && t.onset >= length - 1;
    const whole = nameSpan(bar, tuning, ornaments);
    const halvesOf = (part: Timed[]) => {
      const mid = (part[0].onset + part.at(-1)!.onset + (part.at(-1)!.beat.duration ?? 1)) / 2;
      return [part.filter((t) => t.onset < mid), part.filter((t) => t.onset >= mid)];
    };
    // A chord change splits the part in two, then each half is tried again,
    // down to one beat: a strum on every beat names every beat.
    const segment = (part: Timed[], named: Named | null): void => {
      const halves = halvesOf(part);
      const [first, second] = halves.map((h) => (h.length ? nameSpan(h, tuning, ornaments) : null));
      if (part.length > 1 && first && second && second.opensChange && !contains(first, second) && !contains(second, first)) {
        segment(halves[0], first);
        segment(halves[1], second);
      } else add(part, named);
    };
    if (whole) segment(bar, whole);
    else {
      // No chord for the whole bar: whatever each half names on its own.
      const halves = halvesOf(bar);
      for (const h of halves) if (h.length) segment(h, nameSpan(h, tuning, ornaments));
    }
  }
  return spans;
}
