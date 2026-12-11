"use client";

import { useState } from "react";
import type { Chord } from "./chords";
import { chordsTab, CHORDS_BPM } from "./strum";
import { useAudioPlayback } from "./useAudioPlayback";

/**
 * Chords on the site's guitar (the soundfont tabs play): /acordes's speaker
 * buttons, and what the room hears of a ?demo strum. Follows the site's
 * mute, like tab playback.
 */
export function useChordSound() {
  const audio = useAudioPlayback(() => {});
  const [loading, setLoading] = useState(false);

  /** Loads the soundfont (first time only) and `chords`. Call it straight
   *  from the click: the first call builds the AudioContext. False if audio
   *  is unavailable. */
  async function prepare(chords: Chord[]): Promise<boolean> {
    setLoading(audio.status !== "ready");
    const ok = await audio.ensureReady(chordsTab(chords), CHORDS_BPM);
    setLoading(false);
    return ok;
  }

  /** Plays what prepare() loaded, replacing whatever still rings. Returns
   *  the seconds until it's actually heard (the worklet buffers first). */
  function start(): number {
    audio.seek(0);
    audio.play();
    return audio.getStartLatency();
  }

  async function play(chords: Chord[]) {
    if (await prepare(chords)) start();
  }

  /** 0-1 while the first click downloads the soundfont, else null (see components/LoadOutline.tsx). */
  const progress = loading ? audio.progress : null;

  return { play, prepare, start, stop: audio.stop, progress };
}
