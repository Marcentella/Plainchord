"use client";

import { useSyncExternalStore } from "react";
import { startMetronome, type Metronome } from "./metronome";

/**
 * The floating metronome (components/MetronomePanel.tsx), as one store for
 * the whole app: the nav menu and /acordes's "Metrónomo" pill open the same
 * panel, and since the panel lives in the header, it keeps ticking while you
 * move between pages. Tempo and beats per bar are remembered in this
 * browser; nothing else is.
 */

export const MIN_BPM = 30;
export const MAX_BPM = 250;
export const BEAT_CHOICES = [2, 3, 4] as const;
const STORAGE_KEY = "metronome";
const TAP_RESET_MS = 2000;

export type MetronomeToolState = {
  open: boolean;
  minimized: boolean;
  running: boolean;
  bpm: number;
  beatsPerBar: number;
  /** The beat sounding now within the bar (0 = the accented one), -1 when stopped. */
  beat: number;
};

const INITIAL: MetronomeToolState = { open: false, minimized: false, running: false, bpm: 80, beatsPerBar: 4, beat: -1 };
let state = INITIAL;
let restored = false;
const listeners = new Set<() => void>();
let engine: { ctx: AudioContext; metronome: Metronome } | null = null;
let taps: number[] = [];

function set(patch: Partial<MetronomeToolState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ bpm: state.bpm, beatsPerBar: state.beatsPerBar }));
  } catch {}
}

function restore() {
  if (restored) return;
  restored = true;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (saved && typeof saved.bpm === "number") set({ bpm: clampBpm(saved.bpm) });
    if (saved && BEAT_CHOICES.includes(saved.beatsPerBar)) set({ beatsPerBar: saved.beatsPerBar });
  } catch {}
}

const clampBpm = (bpm: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));

// The grid starts at `t0` on the context clock; a tempo change restarts it
// from the next moment, so the new beat never lands off the old grid.
function run() {
  engine?.metronome.stop();
  const ctx = engine?.ctx ?? new AudioContext();
  void ctx.resume();
  const t0 = ctx.currentTime + 0.05;
  const secondsPerBeat = 60 / state.bpm;
  const index = (time: number) => Math.round(time / secondsPerBeat);
  const metronome = startMetronome({
    ctx,
    bpm: state.bpm,
    clock: () => ctx.currentTime - t0,
    isAccent: (time) => index(time) % state.beatsPerBar === 0,
    onBeat: (time) => set({ beat: index(time) % state.beatsPerBar }),
  });
  engine = { ctx, metronome };
}

export const metronomeTool = {
  open() {
    restore();
    set({ open: true, minimized: false });
  },
  close() {
    metronomeTool.stop();
    set({ open: false });
  },
  toggleMinimized() {
    set({ minimized: !state.minimized });
  },
  /** Call from a click: the first start builds the AudioContext, which needs that gesture. */
  start() {
    set({ running: true });
    run();
  },
  stop() {
    engine?.metronome.stop();
    set({ running: false, beat: -1 });
  },
  setBpm(bpm: number) {
    const next = clampBpm(bpm);
    if (next === state.bpm) return;
    set({ bpm: next });
    persist();
    if (state.running) run();
  },
  setBeatsPerBar(beats: number) {
    set({ beatsPerBar: beats });
    persist();
  },
  /** Tap tempo: the average of the last few taps, restarting after a pause. */
  tap() {
    const now = performance.now();
    if (taps.length && now - taps[taps.length - 1] > TAP_RESET_MS) taps = [];
    taps = [...taps, now].slice(-5);
    if (taps.length < 2) return;
    const average = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
    metronomeTool.setBpm(60000 / average);
  },
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMetronomeTool(): MetronomeToolState {
  return useSyncExternalStore(subscribe, () => state, () => INITIAL);
}
