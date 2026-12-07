// Relative imports only (no "@/*" alias) — this file is exercised directly by
// `node --test`, which can't resolve that alias (see lib/chordRank.ts's own
// note on the same constraint).
import type { Tab, TabBeat, TechniqueSymbol } from "./tab.ts";

// ponytail: 300 picked by eye as "clearly more than any real song section
// needs to render at once"; revisit after measuring render cost on a
// mid-range phone with a real long paste.
export const MAX_BEATS = 300;

export type ParseTabResult =
  | {
      ok: true;
      tab: Tab;
      /** Set when the parsed tab was longer than MAX_BEATS — the original beat count. */
      truncatedFrom?: number;
      /** Count of characters that looked like tab content but matched no known symbol (e.g. "r" for a bend release). */
      ignoredChars: number;
      /** Count of staff-line runs that weren't exactly 6 lines (7-string, bass, or a stray line). */
      skippedBlocks: number;
    }
  | {
      ok: false;
      /** No staff-line-shaped content was found at all. */
      error: "noStaff";
    }
  | {
      ok: false;
      /** Staff-line-shaped content was found, but no run of it was exactly 6 lines. */
      error: "wrongStringCount";
    };

// A line qualifies as tab staff content once its label (if any) is stripped:
// mostly tab-alphabet characters, and at least 2 dashes so a stray "|" or a
// short non-tab fragment doesn't false-positive. Two dashes rather than one
// consecutive "--" run, since tight notation ("0-2-3-5") spaces notes with
// single dashes, not a run of them.
//
// "Mostly" (not "only"): a strict whitelist used to reject the WHOLE line
// over a single unrecognized character — but tokenizeLine's own catch-all
// (below) already handles an unrecognized character gracefully (counts it
// via ignoredChars, keeps going). That made the outer gate here stricter
// than the inner tokenizer, so a single stray character a source uses that
// isn't in this specific set (tremolo picking's "^", some site's own "=",
// ...) silently dropped the entire 6-line block around it instead of just
// that one character. Tolerating a small number of stray characters here
// lets a line reach tokenizeLine's existing graceful handling instead.
const STAFF_ALPHABET_RE = /[-0-9|hpbrsxXtT~/\\()<>*.:^\s]/g;
// ponytail: 1 picked deliberately, not just "small" — see the PM/PH note
// below for exactly why raising it isn't safe on its own.
const MAX_STRAY_CHARS = 1;

// Deliberately NOT tolerated inline, at any cap: "P"/"M" are reserved for
// the separate PM/PH annotation-line convention (applyAnnotation, below).
// The "PM annotation line" test relies on a PM-only line FAILING this check
// — that's what keeps it from being swallowed into the block as a 7th line
// instead of recognized as the annotation line above it. Inline "PM"/"PH"
// written directly on a note line (as opposed to that separate line) is a
// real but different gap, deliberately left out of this fix.
function isStaffContent(s: string): boolean {
  if ((s.match(/-/g)?.length ?? 0) < 2) return false;
  const recognized = s.match(STAFF_ALPHABET_RE)?.length ?? 0;
  return s.length - recognized <= MAX_STRAY_CHARS;
}

// Tried in order; the first one whose stripped remainder qualifies wins.
// Labels vary a lot between sources: "e|", "E |", "B:", "1|", or none at all.
// A note-name label is the string's tuning ("D|" at the bottom = drop D), kept as `name` (group 1).
const LABEL_PATTERNS = [
  /^\s*([A-Ga-g](?:#|b)?)\s*[|:]\s*/,
  /^\s*[1-6]\s*[|:]\s*/,
  /^\s*([A-Ga-g](?:#|b)?)(?=[\s-])/,
];

// A repeat count written after the staff ("|  x2", "| (x4)", "--0-- 2x"):
// the count is for the reader, and left in, its "x" and digits would read
// as a dead note and a fret.
const TRAILING_REPEAT_RE = /(\||\s)\s*\(?\s*(?:[x×]\s*\d+|\d+\s*[x×])\s*\)?\s*$/i;

type StaffLine = {
  text: string;
  /** Where `text` starts in the raw line: an annotation line above the staff is aligned to the raw line, label included. */
  offset: number;
  /** The label's note name, if it had one ("e", "D", "Eb"). */
  name?: string;
};

/** Strips a line's own label (and a trailing repeat count), or null if the line isn't a staff line at all. */
function toStaffLine(raw: string): StaffLine | null {
  const line = raw.replace(TRAILING_REPEAT_RE, "$1");
  // Label patterns first, raw line only as a fallback: now that
  // isStaffContent tolerates a stray character or two, a LABELED line's raw
  // form (e.g. "e|--0--") could itself pass (only the label letter and "|"
  // are non-tab-alphabet — within the tolerance) and get returned with the
  // label still attached, silently breaking column alignment. The label
  // patterns are narrow/anchored enough that they don't spuriously fire on
  // genuine unlabeled staff content, so trying them first is safe.
  for (const re of LABEL_PATTERNS) {
    const m = line.match(re);
    if (m) {
      const rest = line.slice(m[0].length);
      if (isStaffContent(rest)) return { text: rest, offset: m[0].length, name: m[1] };
    }
  }
  return isStaffContent(line) ? { text: line, offset: 0 } : null;
}

// Letters immediately before a fret number describe the transition INTO that
// note; all normalize to one of these three ("\\" and "s" are alternate
// slide spellings some sources use).
const CONNECTOR_MAP: Record<string, TechniqueSymbol> = {
  h: "h",
  p: "p",
  "/": "/",
  "\\": "/",
  s: "/",
  t: "T",
  T: "T",
};

type LineNote = {
  string: number;
  // Raw character columns of the fret's own digits in the (label-stripped)
  // line. Beats are grouped on these: an ASCII tab is a grid where the
  // writer pads every line so simultaneous notes share a column, so a
  // technique's letters on one line ("5h7", "8b10~") are matched by dashes
  // on the others. Counting only notes and dashes instead (an earlier
  // version did) pushed every note after a technique out of step with the
  // other five strings.
  startCol: number;
  endCol: number;
  fret: number | null;
  techniques: TechniqueSymbol[];
  bendTo?: number;
  bendAmount?: number;
};

/** Digits at `i`, or with `parens`, digits wrapped in "(…)" too: returns the number and the index after it. */
function readNumber(line: string, i: number, parens = false): { value: number; end: number } | null {
  const open = parens && line[i] === "(" ? 1 : 0;
  let k = i + open;
  while (k < line.length && /[0-9]/.test(line[k])) k++;
  if (k === i + open) return null;
  if (open && line[k] !== ")") return null;
  return { value: parseInt(line.slice(i + open, k), 10), end: k + open };
}

/** Scans one label-stripped staff line into its notes, left to right. */
function tokenizeLine(line: string): { notes: Omit<LineNote, "string">[]; ignoredChars: number } {
  const notes: Omit<LineNote, "string">[] = [];
  let ignoredChars = 0;
  let pendingConnector: TechniqueSymbol | undefined;
  let i = 0;

  const take = (): TechniqueSymbol[] => {
    const techniques = pendingConnector ? [pendingConnector] : [];
    pendingConnector = undefined;
    return techniques;
  };

  while (i < line.length) {
    const ch = line[i];

    if (ch === "-" || ch === "|" || /\s/.test(ch)) {
      i++;
      continue;
    }

    // Repeat signs around a bar line ("|:", ":|", "*|", "|*"): nothing to play.
    if ((ch === ":" || ch === "*") && (line[i - 1] === "|" || line[i + 1] === "|")) {
      i++;
      continue;
    }

    // "<12>": a natural harmonic on that fret.
    if (ch === "<") {
      const n = readNumber(line, i + 1);
      if (n && line[n.end] === ">") {
        notes.push({ startCol: i + 1, endCol: n.end, fret: n.value, techniques: [...take(), "NH"] });
        i = n.end + 1;
        continue;
      }
    }

    if (/[0-9]/.test(ch)) {
      const fretNumber = readNumber(line, i)!;
      const startCol = i;
      const endCol = fretNumber.end;
      const fret = fretNumber.value;
      const techniques = take();
      i = endCol;

      // A bend: "7b9", "7b(9)", "7^9", a pre-bend "7pb9", or "7b" with no
      // written target. Then an optional release back down: "r7", "r(7)", "r".
      let bendTo: number | undefined;
      let bendAmount: number | undefined;
      const marker = line.startsWith("pb", i) ? 2 : line[i] === "b" || (line[i] === "^" && /[0-9]/.test(line[i + 1] ?? "")) ? 1 : 0;
      if (marker) {
        techniques.push("b");
        i += marker;
        const target = readNumber(line, i, true);
        if (target) {
          bendTo = target.value;
          // Quarter-tones, matching Guitar Pro's own bend-amount units (see
          // TabNote.bendAmount) — a written fret target is always a whole
          // semitone apart, so this is exact, never an estimate.
          bendAmount = (bendTo - fret) * 2;
          i = target.end;
        }
        if (line[i] === "r") i = readNumber(line, i + 1, true)?.end ?? i + 1;
      }
      if (line[i] === "~") {
        techniques.push("~");
        while (line[i] === "~") i++;
      }

      notes.push({ startCol, endCol, fret, techniques, bendTo, bendAmount });
      continue;
    }

    if (ch === "x" || ch === "X") {
      notes.push({ startCol: i, endCol: i + 1, fret: null, techniques: ["x", ...take()] });
      i++;
      continue;
    }

    if (ch in CONNECTOR_MAP) {
      pendingConnector = CONNECTOR_MAP[ch];
      i++;
      continue;
    }

    // Unrecognized but tab-alphabet char: grace-note/ghost marks ("(", ")"),
    // a lone "<" or ">", "*", ".". The note itself was already captured;
    // this is just an articulation we don't model yet.
    ignoredChars++;
    i++;
  }

  return { notes, ignoredChars };
}

const STANDARD_TUNING_MIDI = [40, 45, 50, 55, 59, 64];
const PITCH_CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/**
 * The tuning the labels spell, low string to high, when all six name a
 * note and it isn't standard: e.g. "D A D G B E" for drop D. Each label's
 * octave is the one nearest that string's standard pitch (a label carries
 * no octave; tunings stay within a few semitones of standard).
 */
function tuningFromLabels(block: StaffLine[]): Pick<Tab, "tuning" | "tuningMidi"> {
  const names = block.map((l) => l.name).reverse();
  if (names.some((n) => !n)) return {};
  const tuningMidi = names.map((name, string) => {
    const pc = PITCH_CLASS[name![0].toUpperCase()] + (name![1] === "#" ? 1 : name![1] === "b" ? -1 : 0);
    const standard = STANDARD_TUNING_MIDI[string];
    const below = standard - ((((standard - pc) % 12) + 12) % 12);
    return standard - below <= 6 ? below : below + 12;
  });
  if (tuningMidi.every((m, i) => m === STANDARD_TUNING_MIDI[i])) return {};
  return { tuning: names.map((n) => n![0].toUpperCase() + n!.slice(1)), tuningMidi };
}

/** Columns where every line in the block has "|" at once — a bar line. */
function findBarColumns(lines: string[]): number[] {
  const minLen = Math.min(...lines.map((l) => l.length));
  const cols: number[] = [];
  for (let c = 0; c < minLen; c++) {
    if (lines.every((l) => l[c] === "|")) cols.push(c);
  }
  return cols;
}

// "PM", "P.M.", "PH", "P.H.", "NH", "N.H." on the line above the staff.
const ANNOTATION_RE = /([PN])\.?\s?([MH])\.?/g;
const ANNOTATION_SYMBOLS: Record<string, TechniqueSymbol> = { PM: "PM", PH: "PH", NH: "NH" };

/**
 * Applies a "PM------" / "P.H.----" annotation line to every note it spans.
 * The annotation is aligned to the raw lines, label included, hence `offset`.
 */
function applyAnnotation(notes: Omit<LineNote, "string">[], annotation: string | undefined, offset: number) {
  if (!annotation) return;
  let m: RegExpExecArray | null;
  ANNOTATION_RE.lastIndex = 0;
  while ((m = ANNOTATION_RE.exec(annotation))) {
    const symbol = ANNOTATION_SYMBOLS[m[1] + m[2]];
    if (!symbol) continue;
    let end = m.index + m[0].length;
    while (end < annotation.length && annotation[end] !== " ") end++;
    for (const note of notes) {
      if (note.startCol + offset < end && note.endCol + offset > m.index && !note.techniques.includes(symbol)) note.techniques.push(symbol);
    }
  }
}

/** Groups notes whose digits share a column (across strings) into simultaneous beats. */
function clusterIntoBeats(allNotes: LineNote[]): LineNote[][] {
  const sorted = [...allNotes].sort((a, b) => a.startCol - b.startCol);
  const clusters: LineNote[][] = [];
  let clusterEnd = -Infinity;
  for (const note of sorted) {
    if (clusters.length && note.startCol < clusterEnd) {
      clusters[clusters.length - 1].push(note);
      clusterEnd = Math.max(clusterEnd, note.endCol);
    } else {
      clusters.push([note]);
      clusterEnd = note.endCol;
    }
  }
  return clusters;
}

export function parseTab(text: string): ParseTabResult {
  const rawLines = text.replace(/[–—]/g, "-").split(/\r\n|\r|\n/);
  const staffByLine = rawLines.map(toStaffLine);

  const blocks: StaffLine[][] = [];
  const annotations: (string | undefined)[] = [];
  let skippedBlocks = 0;

  let i = 0;
  while (i < rawLines.length) {
    if (staffByLine[i] == null) {
      i++;
      continue;
    }
    const runStart = i;
    while (i < rawLines.length && staffByLine[i] != null) i++;
    const run = staffByLine.slice(runStart, i) as StaffLine[];

    if (run.length === 6) {
      const annoLine = runStart > 0 && staffByLine[runStart - 1] == null ? rawLines[runStart - 1] : undefined;
      blocks.push(run);
      annotations.push(annoLine && /[PN]\.?\s?[MH]/.test(annoLine) ? annoLine : undefined);
    } else {
      skippedBlocks++;
    }
  }

  if (blocks.length === 0) {
    return { ok: false, error: skippedBlocks > 0 ? "wrongStringCount" : "noStaff" };
  }

  let ignoredChars = 0;
  let runningBar = 0;
  const allBeats: TabBeat[] = [];

  blocks.forEach((block, blockIdx) => {
    const barCols = findBarColumns(block.map((l) => l.text));
    const allNotes: LineNote[] = [];

    // Top line is the highest string (index 5, high e); bottom is index 0.
    block.forEach((line, lineIdx) => {
      const stringIndex = 5 - lineIdx;
      const { notes, ignoredChars: ig } = tokenizeLine(line.text);
      ignoredChars += ig;
      applyAnnotation(notes, annotations[blockIdx], line.offset);
      for (const note of notes) allNotes.push({ ...note, string: stringIndex });
    });

    for (const cluster of clusterIntoBeats(allNotes)) {
      const startCol = Math.min(...cluster.map((n) => n.startCol));
      const barsBefore = barCols.filter((c) => c < startCol).length;
      allBeats.push({
        position: allBeats.length,
        bar: runningBar + barsBefore,
        notes: cluster.map(({ string, fret, techniques, bendTo, bendAmount }) => ({
          string,
          fret,
          techniques,
          ...(bendTo != null && { bendTo }),
          ...(bendAmount != null && { bendAmount }),
        })),
      });
    }

    runningBar += barCols.length + 1; // the next block always starts a fresh bar
  });

  const truncated = allBeats.length > MAX_BEATS;
  return {
    ok: true,
    tab: { beats: truncated ? allBeats.slice(0, MAX_BEATS) : allBeats, ...tuningFromLabels(blocks[0]) },
    truncatedFrom: truncated ? allBeats.length : undefined,
    ignoredChars,
    skippedBlocks,
  };
}
