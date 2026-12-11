/**
 * Moving chords up or down by half steps, and a progression shape played in
 * a key: the guide's "Acordes que van juntos" figures (progressions, capo).
 * Pure, names only, so lib/transpose.test.ts runs under plain Node.
 */
import { keyChords, noteName, parse } from "./keys.ts";
import type { Chord } from "./chords.ts";

/**
 * "G" up 2 -> "A"; the suffix rides along ("Em7" up 3 -> "Gm7"). Roots are
 * spelled as their key would write them: a major chord as its own key (Bb,
 * not A#), a minor one as its relative major's (G#m, since B uses sharps).
 * Null when `name` isn't a chord name.
 */
export function transposeChord(name: string, halfSteps: number): string | null {
  const c = parse(name);
  if (!c) return null;
  const pc = (((c.pc + halfSteps) % 12) + 12) % 12;
  const rootLength = name[1] === "#" || name[1] === "b" ? 2 : 1;
  return noteName(pc, c.family === "m" ? (pc + 3) % 12 : pc) + name.slice(rootLength);
}

/** A shape from lib/keys.ts SHAPES (degree indexes) as chords in the major key on `tonic`. */
export function shapeChords(shape: number[], tonic: number): string[] {
  const chords = keyChords(tonic);
  return shape.map((d) => chords[d]);
}

/** The same fingering with a capo at `capo`: every fretted and open string moves up; muted stay muted. */
export function withCapo(chord: Chord, capo: number): Chord {
  return { ...chord, frets: chord.frets.map((f) => (f < 0 ? f : f + capo)) };
}
