// Relative imports only: exercised directly by `node --test` (see lib/parseTab.ts).
import { parseTab } from "./parseTab.ts";
import { EXAMPLE_TAB, EXAMPLE_TEMPO, EXAMPLE_RHYTHM } from "./exampleTab.ts";
import type { Tab, TabBeat } from "./tab.ts";

/**
 * /tablatura's "Ejercicios": common technique drills, written for PlainChord
 * (no song, per the no-hosting rule), each loaded into the same renderer and
 * practice tools as any tab. A suggested order, never tracked: no checkmarks,
 * no unlocking. Never saved to the tab history — that list is the user's own.
 * Names and one-line descriptions live in i18n (exercise.<id>.title/.body).
 */

type StringName = "e" | "B" | "G" | "D" | "A" | "E";
const LINES: StringName[] = ["e", "B", "G", "D", "A", "E"];

/** One beat: what each string plays (a parseTab token: "5", "h7", "7b9", "/9", "5~"), its length in quarter notes, and a strum direction for chords. */
type Step = { cell: Partial<Record<StringName, string>>; dur: number; strum?: "down" | "up" };

const one = (string: StringName, token: string, dur: number): Step => ({ cell: { [string]: token }, dur });
/** The same note pattern, one note per beat, on one string. */
const run = (string: StringName, tokens: string[], durs: number[]): Step[] => tokens.map((tok, i) => one(string, tok, durs[i]));
const chord = (shape: string, dur: number, strum?: "down" | "up"): Step => {
  // shape low E -> high e, "x" = not played: "x32010" is C.
  const cell: Step["cell"] = {};
  [...shape].forEach((ch, i) => {
    if (ch !== "x") cell[LINES[5 - i]] = ch;
  });
  return { cell, dur, strum };
};
const eighths = (n: number) => Array(n).fill(0.5);

export type ExerciseGroup = "hands" | "scales" | "chords";
export const EXERCISE_GROUPS: ExerciseGroup[] = ["hands", "scales", "chords"];

type ExerciseSpec = {
  id: string;
  group: ExerciseGroup;
  tempo: number;
  /** Guía article that explains it (data/guide.json id). */
  guide?: string;
} & ({ bars: Step[][] } | { text: string; rhythm: number[] });

const SPECS = [
  {
    // Fingers 1-2-3-4 on frets 1-4, every string up and back: independence and alternate picking.
    id: "arana",
    group: "hands",
    tempo: 60,
    guide: "dedos",
    bars: [
      [...run("E", ["1", "2", "3", "4"], eighths(4)), ...run("A", ["1", "2", "3", "4"], eighths(4))],
      [...run("D", ["1", "2", "3", "4"], eighths(4)), ...run("G", ["1", "2", "3", "4"], eighths(4))],
      [...run("B", ["1", "2", "3", "4"], eighths(4)), ...run("e", ["1", "2", "3", "4"], eighths(4))],
      [...run("e", ["4", "3", "2", "1"], eighths(4)), ...run("B", ["4", "3", "2", "1"], eighths(4))],
      [...run("G", ["4", "3", "2", "1"], eighths(4)), ...run("D", ["4", "3", "2", "1"], eighths(4))],
      [...run("A", ["4", "3", "2", "1"], eighths(4)), ...run("E", ["4", "3", "2", "1"], eighths(4))],
    ],
  },
  {
    // Trills on one string at a time: only the first note is picked.
    id: "ligados",
    group: "hands",
    tempo: 70,
    guide: "tablatura",
    bars: (
      [
        ["D", "7"],
        ["G", "7"],
        ["B", "8"],
        ["e", "8"],
      ] as [StringName, string][]
    ).map(([string, top]) => run(string, ["5", `h${top}`, "p5", `h${top}`, "p5", `h${top}`, "p5"], [...eighths(6), 1])),
  },
  {
    // Up the A minor pentatonic, one slide per string pair.
    id: "slides",
    group: "hands",
    tempo: 70,
    guide: "tablatura",
    bars: [
      [...run("D", ["5", "/7"], [1, 1]), ...run("G", ["5", "/7"], [1, 1])],
      [...run("G", ["7", "/9"], [1, 1]), ...run("B", ["8", "/10"], [1, 1])],
      [...run("e", ["5", "/8"], [1, 1]), ...run("e", ["8", "/10"], [1, 1])],
      [one("e", "10~", 4)],
    ],
  },
  {
    // Hear the target first, then reach it with the bend.
    id: "bends",
    group: "hands",
    tempo: 60,
    guide: "tablatura",
    bars: [
      run("G", ["9", "7b9", "9", "7b9"], [1, 1, 1, 1]),
      run("B", ["10", "8b10", "10", "8b10"], [1, 1, 1, 1]),
      run("e", ["10", "8b10", "10", "8b10"], [1, 1, 1, 1]),
      [one("G", "7b9~", 2), one("D", "7~", 2)],
    ],
  },
  {
    // C major in open position, two octaves' worth of turns, landing on a C chord.
    id: "escala-mayor",
    group: "scales",
    tempo: 70,
    guide: "escala-mayor",
    bars: [
      [one("A", "3", 0.5), ...run("D", ["0", "2", "3"], eighths(3)), ...run("G", ["0", "2"], eighths(2)), ...run("B", ["0", "1"], eighths(2))],
      [one("B", "3", 0.5), ...run("e", ["0", "1", "3", "1", "0"], eighths(5)), ...run("B", ["3", "1"], eighths(2))],
      [one("B", "0", 0.5), ...run("G", ["2", "0"], eighths(2)), ...run("D", ["3", "2", "0"], eighths(3)), one("A", "3", 1)],
      [chord("x32010", 4, "down")],
    ],
  },
  {
    // A minor pentatonic, box 1 (5th fret): up, turn, down, end on the root.
    id: "pentatonica",
    group: "scales",
    tempo: 70,
    bars: [
      [...run("E", ["5", "8"], eighths(2)), ...run("A", ["5", "7"], eighths(2)), ...run("D", ["5", "7"], eighths(2)), ...run("G", ["5", "7"], eighths(2))],
      [...run("B", ["5", "8"], eighths(2)), ...run("e", ["5", "8", "5"], eighths(3)), ...run("B", ["8", "5"], eighths(2)), one("G", "7", 0.5)],
      [one("G", "5", 0.5), ...run("D", ["7", "5"], eighths(2)), ...run("A", ["7", "5"], eighths(2)), one("E", "8", 0.5), one("E", "5", 1)],
      [one("D", "7~", 4)],
    ],
  },
  {
    // One open chord per bar, picked string by string up and back: C, Am, Em, G.
    id: "arpegios",
    group: "chords",
    tempo: 70,
    guide: "que-es-un-acorde",
    bars: [
      [one("A", "3", 0.5), one("D", "2", 0.5), one("G", "0", 0.5), one("B", "1", 0.5), one("e", "0", 0.5), one("B", "1", 0.5), one("G", "0", 0.5), one("D", "2", 0.5)],
      [one("A", "0", 0.5), one("D", "2", 0.5), one("G", "2", 0.5), one("B", "1", 0.5), one("e", "0", 0.5), one("B", "1", 0.5), one("G", "2", 0.5), one("D", "2", 0.5)],
      [one("E", "0", 0.5), one("D", "2", 0.5), one("G", "0", 0.5), one("B", "0", 0.5), one("e", "0", 0.5), one("B", "0", 0.5), one("G", "0", 0.5), one("D", "2", 0.5)],
      [one("E", "3", 0.5), one("D", "0", 0.5), one("G", "0", 0.5), one("B", "0", 0.5), one("e", "3", 0.5), one("B", "0", 0.5), one("G", "0", 0.5), one("D", "0", 0.5)],
    ],
  },
  {
    // The common "down, down-up, up-down-up" pattern over G, C, D, G.
    id: "rasgueo",
    group: "chords",
    tempo: 70,
    guide: "rasgueo",
    bars: ["320003", "x32010", "xx0232", "320003"].map((shape) => [
      chord(shape, 1, "down"),
      chord(shape, 0.5, "down"),
      chord(shape, 1, "up"),
      chord(shape, 0.5, "up"),
      chord(shape, 0.5, "down"),
      chord(shape, 0.5, "up"),
    ]),
  },
  {
    // The original /tablatura example: arpeggios, then a run through h, p, slide, bend and vibrato.
    id: "recorrido",
    group: "hands",
    tempo: EXAMPLE_TEMPO,
    text: EXAMPLE_TAB,
    rhythm: EXAMPLE_RHYTHM,
  },
] as const satisfies ExerciseSpec[];

export type ExerciseId = (typeof SPECS)[number]["id"];
export type Exercise = { id: ExerciseId; group: ExerciseGroup; tempo: number; guide?: string };

export const EXERCISES: Exercise[] = SPECS.map(({ id, group, tempo, ...rest }) => ({
  id,
  group,
  tempo,
  guide: "guide" in rest ? rest.guide : undefined,
}));

export function isExerciseId(id: string | null): id is ExerciseId {
  return SPECS.some((s) => s.id === id);
}

/** A spec's beats as a six-line text tab, each column as wide as its longest token. */
function toText(bars: Step[][]): string {
  return LINES.map(
    (line) =>
      `${line}|` +
      bars.map((bar) => bar.map((step) => {
        const width = Math.max(...Object.values(step.cell).map((tok) => tok!.length));
        return `-${(step.cell[line] ?? "").padEnd(width, "-")}`;
      }).join("") + "-|").join(""),
  ).join("\n");
}

/** The exercise's text (what the paste box shows) and its parsed tab, with tempo, 4/4, rhythm and strums. */
export function buildExercise(id: ExerciseId, title: string): { text: string; tab: Tab } {
  const spec: ExerciseSpec = SPECS.find((s) => s.id === id)!;
  const steps = "bars" in spec ? spec.bars.flat() : null;
  const text = "bars" in spec ? toText(spec.bars) : spec.text;
  const rhythm = "bars" in spec ? steps!.map((s) => s.dur) : spec.rhythm;
  const result = parseTab(text);
  if (!result.ok) throw new Error(`exercise ${id} must parse`);
  const beats: TabBeat[] = result.tab.beats.map((beat, i) => ({
    ...beat,
    duration: rhythm[i],
    ...(steps?.[i]?.strum ? { strum: steps[i].strum } : {}),
  }));
  return { text, tab: { ...result.tab, title, tempo: spec.tempo, timeSignature: { numerator: 4, denominator: 4 }, beats } };
}
