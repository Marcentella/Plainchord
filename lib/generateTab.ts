// Relative imports only: exercised directly by `node --test`.
import type { Chord } from "./chords.ts";
import { assignFingering } from "./fingering.ts";
import { STEPS, detectKey } from "./keys.ts";
import type { Tab, TabBeat, TabNote, TechniqueSymbol } from "./tab.ts";
import { transitionDifficulty } from "./transitionDifficulty.ts";

/**
 * A tab built from a chord progression (/acordes "Ver como tablatura"):
 * one bar per chord, picked from that chord's own shape in data/chords.json,
 * so every note is already under the fingers. Ends on the first chord, rung
 * out for a bar, since a progression usually comes back home. Own material,
 * so no copyright issue.
 *
 * Built in layers. A feel (named preset) sets the pattern, tempo, metre and
 * which extras it offers. The pattern picks strings from the shape; then
 * passes rewrite a bar, one musical idea each, and are where techniques come
 * from (a hammer-on pass tags "h", a slide "/", Rock's pattern "PM"). A new
 * technique is one more pass, with the same rule: only notes the hand can
 * reach from the chord it's holding or moving to.
 */
export type Feel = "calm" | "strum" | "folk" | "rock" | "ballad";
type Pattern = "arpeggio" | "strum" | "travis" | "power" | "waltz";
export type Extra = "walk" | "hammer" | "slide" | "openChange";

type FeelSpec = {
  pattern: Pattern;
  tempo: number;
  beatsPerBar: number;
  /** The extras this feel offers, each with its default. */
  extras: Partial<Record<Extra, boolean>>;
  /** Vibrato on the closing chord's fretted notes. */
  vibratoEnd: boolean;
};

export const FEELS: Record<Feel, FeelSpec> = {
  calm: { pattern: "arpeggio", tempo: 70, beatsPerBar: 4, extras: { walk: false, hammer: false, slide: false, openChange: true }, vibratoEnd: true },
  strum: { pattern: "strum", tempo: 90, beatsPerBar: 4, extras: { openChange: true }, vibratoEnd: false },
  folk: { pattern: "travis", tempo: 90, beatsPerBar: 4, extras: { walk: true, hammer: true, slide: false, openChange: true }, vibratoEnd: false },
  rock: { pattern: "power", tempo: 110, beatsPerBar: 4, extras: { walk: false, slide: true }, vibratoEnd: false },
  ballad: { pattern: "waltz", tempo: 72, beatsPerBar: 3, extras: { walk: false, hammer: true, slide: true, openChange: true }, vibratoEnd: true },
};
export const FEEL_ORDER: Feel[] = ["calm", "strum", "folk", "rock", "ballad"];
export const EXTRA_ORDER: Extra[] = ["walk", "hammer", "slide", "openChange"];

export type GenerateOptions = { feel: Feel } & Record<Extra, boolean>;

/** A feel with its own defaults; extras it doesn't offer are off. */
export function feelOptions(feel: Feel): GenerateOptions {
  const { extras } = FEELS[feel];
  return { feel, walk: !!extras.walk, hammer: !!extras.hammer, slide: !!extras.slide, openChange: !!extras.openChange };
}

const EIGHTH = 0.5;
const STANDARD_TUNING = [40, 45, 50, 55, 59, 64];
/** A walk longer than this is a run, not a lead-in. */
const MAX_WALK = 3;

/** One slot's notes (an eighth, unless the pattern's rhythm says otherwise). */
type Slot = TabNote[];

type Strum = NonNullable<TabBeat["strum"]>;
/**
 * The strum: down, down-up, up-down-up, the first pattern most teachers
 * give. Its rests are folded into the strum before them (the first down
 * lasts a quarter, so does the up across beat three), so each slot is one
 * stroke. Every other pattern is straight eighths with no strokes.
 */
const STRUM_RHYTHM = [1, 0.5, 1, 0.5, 0.5, 0.5];
const STRUM_STROKES: Strum[] = ["down", "down", "up", "up", "down", "up"];

const note = (string: number, fret: number, techniques: TechniqueSymbol[] = []): TabNote => ({ string, fret, techniques });
const soundedStrings = (chord: Chord) => chord.frets.flatMap((fret, string) => (fret >= 0 ? [string] : []));
const bassString = (chord: Chord) => soundedStrings(chord)[0];
const bassPitch = (chord: Chord) => STANDARD_TUNING[bassString(chord)] + chord.frets[bassString(chord)];

/** Root and fifth from the chord's bass: the two-finger rock shape. */
function powerChord(chord: Chord, techniques: TechniqueSymbol[] = []): TabNote[] {
  const s = bassString(chord);
  const fret = chord.frets[s];
  return [note(s, fret, techniques), note(s + 1, fret + 2, techniques)];
}

/** One bar of eighths, by pattern, read off one chord's shape. */
function patternBar(chord: Chord, pattern: Pattern): Slot[] {
  const sounded = soundedStrings(chord);
  const bass = sounded[0];
  const pick = (strings: number[][]) => strings.map((group) => group.map((s) => note(s, chord.frets[s])));
  if (pattern === "strum") {
    // Downs hit every string of the shape; ups catch the top four or fewer.
    const top = sounded.filter((s) => s >= 2);
    return pick(STRUM_STROKES.map((stroke) => (stroke === "down" ? sounded : top)));
  }
  if (pattern === "power") {
    // Palm-muted eighths, the last two let open into the change.
    return Array.from({ length: 8 }, (_, i) => powerChord(chord, i < 6 ? ["PM"] : []));
  }
  if (pattern === "arpeggio" || pattern === "waltz") {
    // Bass, then up and down the strings above it. A six-string shape skips
    // the A string, as the usual G and E arpeggios do. The waltz is the same
    // climb in three beats: bass, up three strings, back down two.
    const up = sounded.length === 6 ? sounded.filter((s) => s !== 1) : sounded;
    const above = up.slice(1);
    const bounce = [...above, ...above.slice(1, -1).reverse()];
    if (pattern === "waltz") {
      const top = above.slice(-3);
      return pick([[bass], ...top.map((s) => [s]), [top.at(-2)!], [top[0]]]);
    }
    return pick(Array.from({ length: 8 }, (_, i) => [i === 0 ? bass : bounce[(i - 1) % bounce.length]]));
  }
  // Travis: the thumb alternates the bass with a string above it on every
  // beat (E-string roots jump to the D string), the fingers fill the
  // off-beats, and beat one pinches the bass with the top string.
  const alt = sounded.find((s) => s >= Math.max(bass + 1, 2))!;
  const treble = sounded.filter((s) => s > alt);
  const [hi, mid, lo] = [treble.at(-1)!, treble.at(-2) ?? treble.at(-1)!, treble[0]];
  return pick([[bass, hi], [mid], [alt], [lo], [bass], [mid], [alt], [lo]]);
}

/**
 * The first fretted note that isn't the bass is played with its finger
 * lifted, and the next eighth hammers it on: the sus2/sus4 colour of C, D,
 * Am and the like. Lifted under a barre, a string sounds the barre's fret,
 * not open (F's D string goes 1h3). Thumb notes below it keep playing; the
 * pattern's notes above it make room.
 */
function hammerPass(bar: Slot[], chord: Chord): Slot[] {
  const bass = bassString(chord);
  const barreFinger = chord.fingers.find((f, i) => f > 0 && chord.fingers.indexOf(f) !== i);
  const under = chord.fingers.flatMap((f, i) => (f === barreFinger ? [i] : []));
  const lifted = (string: number) =>
    barreFinger !== undefined && string >= under[0] && string <= under.at(-1)! ? chord.frets[under[0]] : 0;
  const canHammer = (n: TabNote) =>
    n.string !== bass &&
    n.fret !== null &&
    chord.fingers[n.string] !== barreFinger &&
    n.fret - lifted(n.string) >= 1 &&
    n.fret - lifted(n.string) <= 3;
  for (let i = 1; i < bar.length - 1; i++) {
    const target = bar[i].find(canHammer);
    if (!target) continue;
    const out = [...bar];
    out[i] = bar[i].map((n) => (n === target ? note(n.string, lifted(n.string)) : n));
    out[i + 1] = [...bar[i + 1].filter((n) => n.string < target.string), note(target.string, target.fret!, ["h"])];
    return out;
  }
  return bar;
}

/**
 * Scale notes strictly between this bass and the next, placed by
 * lib/fingering.ts near the open position; null when the basses are
 * neighbours (nothing to walk through) or too far apart.
 */
function walkNotes(chord: Chord, next: Chord, scale: Set<number>): TabNote[] | null {
  const from = bassPitch(chord);
  const to = bassPitch(next);
  const dir = Math.sign(to - from);
  const between: number[] = [];
  for (let p = from + dir; dir !== 0 && p !== to; p += dir) if (scale.has(p % 12)) between.push(p);
  if (between.length === 0 || between.length > MAX_WALK) return null;
  const placed = assignFingering([[from], ...between.map((p) => [p]), [to]], { maxFret: 5 }).slice(1, -1);
  return placed.every((spot) => spot?.length === 1) ? placed.map(([spot]) => note(spot.string, spot.fret)) : null;
}

export function generateTab(chords: Chord[], options: GenerateOptions, title: string): Tab {
  const spec = FEELS[options.feel];
  const fit = detectKey(chords.map((c) => c.name));
  const scale = new Set(STEPS.map((step) => ((fit?.tonic ?? 0) + step) % 12));
  const home = chords[0];
  // Bars whose bass is reached by a slide from the bar before.
  const slidInto = new Set<number>();

  const bars: Slot[][] = chords.map((chord, i) => {
    let bar = patternBar(chord, spec.pattern);
    if (options.hammer) bar = hammerPass(bar, chord);
    const next = chords[i + 1] ?? home;
    const last = bar.length - 1;
    const walk = options.walk ? walkNotes(chord, next, scale) : null;
    const nextBass = bassString(next);
    if (options.openChange && transitionDifficulty(chord, next) === "dificil") {
      // Before a hard change the last eighth rings open while the hand moves.
      bar[last] = bar[last].map((n) => note(n.string, 0));
    } else if (walk) {
      bar = [...bar.slice(0, bar.length - walk.length), ...walk.map((n) => [n])];
    } else if (options.slide && next.frets[nextBass] >= 2) {
      // Two frets below the next bass, sliding up into it on the downbeat.
      bar[last] = [note(nextBass, next.frets[nextBass] - 2)];
      slidInto.add(i + 1);
    }
    return bar;
  });

  const beats: TabBeat[] = [];
  const push = (notes: TabNote[], bar: number, duration: number, strum?: Strum) =>
    beats.push({
      position: beats.length,
      bar,
      duration,
      // A slot a pass turned into a single note (a walk, a slide) isn't strummed.
      ...(strum && notes.length > 1 && { strum }),
      notes: slidInto.has(bar) && !beats.some((b) => b.bar === bar)
        ? notes.map((n) => (n.string === bassString(chords[bar] ?? home) ? { ...n, techniques: [...n.techniques, "/"] } : n))
        : notes,
    });
  const strummed = spec.pattern === "strum";
  bars.forEach((bar, b) =>
    bar.forEach((notes, i) => push(notes, b, strummed ? STRUM_RHYTHM[i] : EIGHTH, strummed ? STRUM_STROKES[i] : undefined)),
  );
  if (home) {
    let notes = spec.pattern === "power" ? powerChord(home) : soundedStrings(home).map((s) => note(s, home.frets[s]));
    // The hand shakes the whole chord it holds; open strings don't wobble.
    if (spec.vibratoEnd) notes = notes.map((n) => (n.fret! > 0 ? { ...n, techniques: ["~"] } : n));
    // Whatever the feel, the closing chord is one strum down, left to ring.
    push(notes, bars.length, spec.beatsPerBar, "down");
  }
  return {
    beats,
    title,
    tempo: spec.tempo,
    timeSignature: { numerator: spec.beatsPerBar, denominator: 4 },
    generatedFrom: { chords: chords.map((c) => c.name), options },
  };
}
