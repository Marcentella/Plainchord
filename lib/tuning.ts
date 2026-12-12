/**
 * Pure pitch/note math for the tuner (components/TunerModal.tsx) — no audio
 * or DOM here, so it stays testable with the plain node:test runner the rest
 * of lib/ uses (same split as lib/cssTiming.ts's parseCssDuration/
 * cssDurationMs, or lib/importGuitarPro.ts's scoreToTab/importGuitarProFile:
 * the math is tested, the browser-API wrapper around it isn't).
 */

import { formatNote, type Notation } from "./notation.ts";

export type Accuracy = "inTune" | "close" | "off";

export type TuningPreset = {
  id: string;
  labelKey: string;
  /** MIDI note numbers, low string to high. null = chromatic (match any note, not just these strings). */
  strings: number[] | null;
  /** The note the tuning is named after ("Drop D", "Open G"), when that isn't just its lowest string. */
  root?: number;
};

export type TunerReading = {
  targetMidi: number;
  noteName: string;
  cents: number;
  accuracy: Accuracy;
};

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export function midiToFrequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

// Sharps only (D#2, not Eb2) — standard for a chromatic tuner display and
// keeps this table a single fixed array. ponytail: per-preset enharmonic
// spelling (an Eb-tuning player expects "Eb2") is a real ceiling here, add
// it if a real user asks for it.
export function noteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${octave}`;
}

/** Note name without octave ("F#", or "Gb" with `flat`). */
export function pitchClass(midi: number, flat = false): string {
  return (flat ? FLAT_NAMES : NOTE_NAMES)[((midi % 12) + 12) % 12];
}

/**
 * Fills the note names into a preset's label template (i18n "tuner.preset.*")
 * instead of baking "EADGBE" into the dictionary, so they follow the active
 * notation. American runs the letters together ("EADGBE", how tunings are
 * written); Latin needs spaces ("Mi La Re Sol Si Mi"). {note} is spelled
 * with a flat: a half-step-down tuning is called "Eb", never "D#".
 */
export function presetLabelVars(preset: TuningPreset, notation: Notation = "american"): Record<string, string> {
  if (!preset.strings) return {};
  const name = (midi: number, flat = false) => formatNote(pitchClass(midi, flat), notation);
  return {
    notes: preset.strings.map((m) => name(m)).join(notation === "latin" ? " " : ""),
    root: name(preset.root ?? preset.strings[0]),
    note: name(preset.strings[0], true),
  };
}

export function centsBetween(hz: number, targetHz: number): number {
  return 1200 * Math.log2(hz / targetHz);
}

/** Nearest MIDI note to a detected frequency — among `targets` if given, otherwise any chromatic note. */
export function nearestMidi(hz: number, targets: number[] | null): number {
  if (targets === null) {
    return Math.round(69 + 12 * Math.log2(hz / 440));
  }
  return targets.reduce((best, midi) =>
    Math.abs(centsBetween(hz, midiToFrequency(midi))) < Math.abs(centsBetween(hz, midiToFrequency(best))) ? midi : best,
  );
}

export function accuracyFor(cents: number): Accuracy {
  const abs = Math.abs(cents);
  if (abs <= 5) return "inTune";
  if (abs <= 15) return "close";
  return "off";
}

export function readingFor(hz: number, targets: number[] | null): TunerReading {
  const targetMidi = nearestMidi(hz, targets);
  const cents = centsBetween(hz, midiToFrequency(targetMidi));
  return { targetMidi, noteName: noteName(targetMidi), cents, accuracy: accuracyFor(cents) };
}

/**
 * Raw per-frame pitch readings jitter by several cents even from a steady
 * string — without this, the on-screen needle visibly vibrates and reads as
 * broken rather than as "in tune." A median (not a mean) also rejects a
 * single wild outlier frame instead of being dragged toward it.
 */
export function medianFrequency(recent: number[]): number {
  const sorted = [...recent].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Time-based median with a short hold, for the tuner's needle. As a string
 * decays its clarity hovers around isPlausiblePitch's threshold, so frames
 * alternate pass/fail, then stay below it; clearing on every failed frame
 * made the needle snap to center and back, and the tail went blank early.
 * - A note starts only on a frame that passes isPlausiblePitch.
 * - While one is showing, a weaker frame (clarity >= KEEP_CLARITY) still
 *   counts if it lands within KEEP_CENTS of it: it can confirm the note on
 *   screen, never move it somewhere new, so accuracy holds.
 * - A failed frame keeps the median of the last good WINDOW_MS until HOLD_MS
 *   passes with no good frame.
 * Windows are in ms, not frames, so a 144 Hz monitor smooths like a 60 Hz one.
 */
const WINDOW_MS = 200;
const HOLD_MS = 250;
const KEEP_CLARITY = 0.6;
const KEEP_CENTS = 50;

export class PitchSmoother {
  private samples: { t: number; hz: number }[] = [];

  push(hz: number, clarity: number, now: number): number | null {
    const shown = this.samples.length ? medianFrequency(this.samples.map((s) => s.hz)) : null;
    const keeps = shown !== null && clarity >= KEEP_CLARITY && hz > 0 && Math.abs(centsBetween(hz, shown)) <= KEEP_CENTS;
    if (isPlausiblePitch(hz, clarity) || keeps) this.samples.push({ t: now, hz });
    const last = this.samples.at(-1);
    if (!last || now - last.t > HOLD_MS) {
      this.samples = [];
      return null;
    }
    this.samples = this.samples.filter((s) => last.t - s.t <= WINDOW_MS);
    return medianFrequency(this.samples.map((s) => s.hz));
  }

  reset() {
    this.samples = [];
  }
}

/** Guards against Pitchy returning a low-confidence guess or an out-of-guitar-range frequency (room noise, footsteps, a cough). */
export function isPlausiblePitch(hz: number, clarity: number): boolean {
  return clarity >= 0.85 && hz >= 60 && hz <= 1400;
}

export const TUNING_PRESETS: TuningPreset[] = [
  { id: "standard", labelKey: "tuner.preset.standard", strings: [40, 45, 50, 55, 59, 64] },
  { id: "dropD", labelKey: "tuner.preset.dropD", strings: [38, 45, 50, 55, 59, 64] },
  { id: "halfStepDown", labelKey: "tuner.preset.halfStepDown", strings: [39, 44, 49, 54, 58, 63] },
  { id: "openG", labelKey: "tuner.preset.openG", strings: [38, 43, 50, 55, 59, 62], root: 43 },
  { id: "openD", labelKey: "tuner.preset.openD", strings: [38, 45, 50, 54, 57, 62] },
  { id: "dadgad", labelKey: "tuner.preset.dadgad", strings: [38, 45, 50, 55, 57, 62] },
  { id: "chromatic", labelKey: "tuner.preset.chromatic", strings: null },
];
