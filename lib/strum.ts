/**
 * Chords to hear. strumAt is a synthesized strum: each sounding string as
 * one oscillator, low to high like a downstroke. Harmonics 1-12 at 1/h, the
 * tone the chord-detection tests' synthChord uses, so /acordes?demo
 * (lib/micInput.ts) can feed it to the real detector; it stays synthetic on
 * purpose. What people listen to goes through the guitar soundfont instead
 * (chordsTab).
 */
import type { Chord } from "./chords.ts";
import type { Tab } from "./tab.ts";
import { OPEN_STRINGS } from "./chordDetection.ts";

export function strumWave(ctx: BaseAudioContext): PeriodicWave {
  const real = new Float32Array(13);
  const imag = Float32Array.from({ length: 13 }, (_, h) => (h ? 1 / h : 0));
  return ctx.createPeriodicWave(real, imag);
}

/** Schedules one strum of `chord` into `dest`, starting at `at` (AudioContext time). */
export function strumAt(ctx: BaseAudioContext, wave: PeriodicWave, dest: AudioNode, chord: Chord, at: number) {
  chord.frets.forEach((fret, string) => {
    if (fret < 0) return;
    const t = at + string * 0.015;
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(wave);
    osc.frequency.value = 440 * 2 ** ((OPEN_STRINGS[string] + fret - 69) / 12);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.15, t + 0.005);
    env.gain.exponentialRampToValueAtTime(0.001, t + 2.5);
    osc.connect(env).connect(dest);
    osc.start(t);
    osc.stop(t + 2.5);
  });
}

/** Tempo for chordsTab: one quarter per chord, 0.9 s apart. */
export const CHORDS_BPM = 67;

/**
 * `chords` as a tab to hear on the site's guitar (lib/useAudioPlayback.ts):
 * one downstroke each, a quarter apart, the last one left to ring for a
 * whole bar. Each chord is its own bar, so no bar is padded with silence.
 */
export function chordsTab(chords: Chord[]): Tab {
  return {
    beats: chords.map((chord, i) => ({
      position: i,
      bar: i,
      duration: i === chords.length - 1 ? 4 : 1,
      strum: "down",
      notes: chord.frets.flatMap((fret, string) => (fret < 0 ? [] : [{ string, fret, techniques: [] }])),
    })),
  };
}
