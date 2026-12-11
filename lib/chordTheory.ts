/**
 * The guide's theory figures (components/guide/ChordsTheory.tsx): the major
 * scale laid along one string, and which note of a chord each string plays.
 * Pure, so lib/chordTheory.test.ts runs it under plain Node.
 */
import { OPEN_STRINGS } from "./chordDetection.ts";
import { STEPS, noteName } from "./keys.ts";

/** "C#m7" -> 1. The natural notes sit on C major's own steps (C=0, D=2, E=4…). */
export function rootPc(name: string): number {
  const m = /^([A-G])([#b]?)/.exec(name);
  if (!m) return -1;
  return (STEPS["CDEFGAB".indexOf(m[1])] + (m[2] === "#" ? 1 : m[2] === "b" ? 11 : 0)) % 12;
}

/**
 * The major scale from `tonic` up one octave along a single string: the 6th
 * or 5th, whichever starts it nearer the nut (C on the 5th at fret 3, G on
 * the 6th at fret 3). Eight frets, the last one the octave.
 */
export function scaleOnString(tonic: number): { string: number; frets: number[] } {
  const start = (s: number) => (tonic - OPEN_STRINGS[s] + 120) % 12;
  const string = start(1) < start(0) ? 1 : 0;
  return { string, frets: [...STEPS, 12].map((step) => start(string) + step) };
}

/** The pitch class each string sounds (0 = C), null when muted. */
export function stringPcs(frets: number[]): (number | null)[] {
  return frets.map((f, s) => (f < 0 ? null : (OPEN_STRINGS[s] + f) % 12));
}

/**
 * A chord tone's place counted from the root: "1" the root, "3" the third
 * (major or minor), "5" the fifth, then the notes the suffixes add ("7",
 * "2"/"9", "4"). The add9's note is the same pitch as sus2's, so its name
 * depends on the chord: `ninth` says which.
 */
export function role(pc: number, root: number, ninth = false): string {
  const label: Record<number, string> = { 0: "1", 2: ninth ? "9" : "2", 3: "3", 4: "3", 5: "4", 7: "5", 10: "7", 11: "7" };
  return label[(pc - root + 12) % 12] ?? "";
}

/**
 * A chord tone's name, spelled in the key that holds the chord: the root's
 * own key, except the 7th of a "7" chord, which is spelled from the key a
 * fourth up (C7's Bb, never A#).
 */
export function spell(pc: number, root: number): string {
  return noteName(pc, pc === (root + 10) % 12 ? (root + 5) % 12 : root);
}
