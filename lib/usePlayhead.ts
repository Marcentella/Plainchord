"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Tab } from "./tab";
import { groupIntoBars } from "./groupIntoBars";
import { buildTimeline, locateAtElapsedWithFraction, loopSeconds, startSecondsFor, type BeatLocation, type LoopSpan } from "./playhead";
import { useAudioPlayback } from "./useAudioPlayback";
import { toneFor } from "./toneChain";
import { scheduleClick, startMetronome } from "./metronome";

/** The practice toolbox's settings (components/PracticeToolbox.tsx). */
export type PracticeOptions = {
  /** Notes to repeat, start through end inclusive; null plays through. */
  loop: LoopSpan | null;
  /** One bar of clicks before playback starts. */
  countIn: boolean;
  /** A click on every beat while playing, in time with what's heard. */
  click: boolean;
};

const NO_PRACTICE: PracticeOptions = { loop: null, countIn: false, click: false };
/** Head start before the first count-in click, so it never lands in the past. */
const COUNT_IN_LEAD = 0.1;

export type PlayheadTarget = {
  // animate: true only for an explicit seek() — a genuine, non-continuous
  // relocation. Every natural tick-driven advance omits it (defaults to
  // false/instant) — see setPlayheadProgress's own comment for why easing
  // the jump on top of the creep would double-animate the same handoff.
  setPlayheadPosition: (location: BeatLocation | null, animate?: boolean) => void;
  // Fired every frame during playback with how far through the CURRENT beat
  // elapsed time is (0→1) — drives the pill's within-beat creep. Never
  // dedup-gated like setPlayheadPosition; the beat itself might not have
  // changed, but the fraction always has.
  setPlayheadProgress: (progress: BeatLocation & { fraction: number }) => void;
};

/**
 * Drives a visual playhead purely via `targetRef` — the current beat never
 * becomes React state. TabRenderer's whole notation tree re-renders on
 * every state change with no memoization, so routing a value that changes
 * several times a second through setState/props would force that full tree
 * to re-render at that frequency for as long as playback runs. Calling
 * targetRef.current.setPlayheadPosition directly from inside the RAF tick
 * bypasses React's render cycle entirely for beat-to-beat movement.
 *
 * Kept in its own file (not inlined where it's used) because it has two
 * consumers — the transport controls and TabRenderer's imperative handle —
 * and because it's the one place that knows where time comes from. Each
 * play() picks the clock: the synth's (lib/useAudioPlayback.ts), so the pill
 * follows what's actually heard, or — when audio can't start (soundfont
 * fetch failed, AudioContext blocked) — plain performance.now()-diffing, the
 * silent visual tempo guide this hook always was. Callers can't tell which.
 */
export function usePlayhead(
  tab: Tab | null,
  bpm: number | null,
  targetRef: RefObject<PlayheadTarget | null>,
  practice: PracticeOptions = NO_PRACTICE,
) {
  const [isPlaying, setIsPlaying] = useState(false);
  const startedAtRef = useRef<number | null>(null); // performance.now() that maps to elapsed=0
  const pausedElapsedRef = useRef(0); // elapsed seconds banked at last pause/stop
  const lastLocationRef = useRef<BeatLocation | null>(null); // dedupe key — avoids redundant DOM writes
  const usingAudioRef = useRef(false); // which clock the current/last play() chose
  // Bumped by anything that should cancel a play() still waiting on audio
  // setup (stop, pause, a new tab) — the first Play downloads the soundfont,
  // and a user who gave up in the meantime mustn't get sound seconds later.
  const playRequestRef = useRef(0);
  const [isLoading, setIsLoading] = useState(false);
  const audio = useAudioPlayback(() => stop());

  // A pure derivation of tab/bpm, not an imperative concern — useMemo, not
  // the ref+deps-less-effect pattern used elsewhere in this file for things
  // that actually need to survive outside React's render cycle.
  const timeline = useMemo(() => {
    return tab && bpm ? buildTimeline(groupIntoBars(tab.beats), bpm) : [];
  }, [tab, bpm]);

  // Keyed on the seconds, not the loop object: a handle drag hands over a
  // new object on every move, but the range only changes at a beat boundary.
  const looped = practice.loop ? loopSeconds(timeline, practice.loop) : null;
  const loopKey = looped ? `${looped.start}-${looped.end}` : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const loopRange = useMemo(() => looped, [loopKey]);
  const loopRef = useRef(loopRange);
  // Bar starts, for the click's accent on each bar's first beat.
  const barStarts = useMemo(() => timeline.filter((e) => e.colIdx === 0).map((e) => e.startSeconds), [timeline]);
  // A count-in in progress: its booked clicks and the timer that starts playback.
  const countInRef = useRef<{ timer: ReturnType<typeof setTimeout>; clicks: OscillatorNode[]; ticks: ReturnType<typeof setTimeout>[] } | null>(null);
  // Beats left in the count-in (4, 3, 2, 1), shown on the Cuenta button; null otherwise.
  const [countdown, setCountdown] = useState<number | null>(null);
  const metronomeRef = useRef<ReturnType<typeof startMetronome> | null>(null);

  // "Adjusting state when a prop changes," React's own documented pattern
  // for this exact case, not a useEffect+setState: a new tab (reimport /
  // history pick) always means "not playing anymore," computed during
  // render rather than reset via an effect that would itself call setState.
  // Refs can't be written here too (a stricter lint rule than the "adjust
  // state during render" pattern itself allows — it flags any ref write
  // during render, full stop) — those reset in the effect below instead.
  const [prevTab, setPrevTab] = useState(tab);
  if (tab !== prevTab) {
    setPrevTab(tab);
    setIsPlaying(false);
    setIsLoading(false);
  }

  // Ref resets + clearing the DOM playhead (an imperative call into
  // TabRenderer's exposed handle) — none of this calls setState, so an
  // effect is the correctly-scoped place for it, unlike the state reset
  // above. Runs before any repaint the user could act on, so play()'s
  // isPlaying-false guard never races a stale ref value here.
  useEffect(() => {
    pausedElapsedRef.current = 0;
    lastLocationRef.current = null;
    playRequestRef.current++;
    cancelCountIn();
    if (usingAudioRef.current) audio.stop();
    targetRef.current?.setPlayheadPosition(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // BPM only changes while stopped/paused (the field is disabled during
  // playback). One tempo means every time in the song scales by the same
  // ratio, so rescaling the banked position keeps the playhead on the same
  // beat instead of wherever the old seconds land at the new speed.
  const bpmRef = useRef(bpm);
  useEffect(() => {
    if (bpmRef.current && bpm) pausedElapsedRef.current *= bpmRef.current / bpm;
    bpmRef.current = bpm;
  }, [bpm]);

  // The synth repeats the loop on its own, but its position arrives ~10
  // times a second and is extrapolated in between, so a reading can run past
  // the loop's end before the next report: fold it back. The silent clock
  // never wraps by itself, so this is also what loops it.
  function elapsedSeconds(): number {
    const raw = usingAudioRef.current ? audio.getElapsedSeconds() : (performance.now() - startedAtRef.current!) / 1000;
    const loop = loopRef.current;
    if (!loop || raw < loop.end) return raw;
    const wrapped = loop.start + ((raw - loop.end) % (loop.end - loop.start));
    if (!usingAudioRef.current) startedAtRef.current = performance.now() - wrapped * 1000;
    return wrapped;
  }

  function cancelCountIn() {
    const countIn = countInRef.current;
    if (!countIn) return;
    clearTimeout(countIn.timer);
    countIn.ticks.forEach(clearTimeout);
    countIn.clicks.forEach((click) => click.stop());
    countInRef.current = null;
  }

  // A new or cleared loop applies at once, also mid-playback; a position
  // outside it jumps to its start.
  useEffect(() => {
    loopRef.current = loopRange;
    audio.setLoop(loopRange);
    if (!loopRange) return;
    const at = isPlaying ? elapsedSeconds() : pausedElapsedRef.current;
    if (at >= loopRange.start && at < loopRange.end) return;
    pausedElapsedRef.current = loopRange.start;
    if (isPlaying) {
      if (usingAudioRef.current) audio.seek(loopRange.start);
      else startedAtRef.current = performance.now() - loopRange.start * 1000;
    }
    metronomeRef.current?.resync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loopRange]);

  // Must be called straight from the click/keypress: the first call builds
  // the AudioContext, which browsers only allow inside a user gesture. That
  // happens synchronously, before ensureReady's first await.
  async function play() {
    if (isPlaying || isLoading || !bpm || !tab) return;
    const request = ++playRequestRef.current;
    setIsLoading(true);
    audio.setTone(toneFor(tab));
    const withAudio = await audio.ensureReady(tab, bpm);
    if (request !== playRequestRef.current) return; // cancelled while loading
    setIsLoading(false);
    usingAudioRef.current = withAudio;
    const loop = loopRef.current;
    let from = pausedElapsedRef.current;
    if (loop && (from < loop.start || from >= loop.end)) from = loop.start;
    pausedElapsedRef.current = from;
    if (withAudio) {
      // The worker drops messages sent before its pipeline existed: re-send.
      audio.setLoop(loop);
      // Always seek: a reload (new bpm) restarts the synth at 0, and a
      // stopped synth is at 0 while the playhead may have been clicked elsewhere.
      audio.seek(from);
    }
    const begin = () => {
      countInRef.current = null;
      setCountdown(null);
      if (withAudio) audio.play();
      else startedAtRef.current = performance.now() - from * 1000;
    };
    setIsPlaying(true);
    const ctx = audio.getContext();
    if (practice.countIn && ctx) {
      // One bar of clicks on the audio clock; playback is posted early by the
      // synth's measured start-up time so its first note follows the last click.
      const beats = tab.timeSignature?.denominator === 4 ? tab.timeSignature.numerator : 4;
      const secondsPerBeat = 60 / bpm;
      const first = ctx.currentTime + COUNT_IN_LEAD;
      const clicks = Array.from({ length: beats }, (_, i) => scheduleClick(ctx, first + i * secondsPerBeat, i === 0));
      const lead = COUNT_IN_LEAD + beats * secondsPerBeat - (withAudio ? audio.getStartLatency() : 0);
      setCountdown(beats);
      // The number follows each click, on the same audio clock.
      const ticks = clicks.map((_, i) => setTimeout(() => setCountdown(beats - i), (first + i * secondsPerBeat - ctx.currentTime) * 1000));
      countInRef.current = { timer: setTimeout(begin, Math.max(0, lead * 1000)), clicks, ticks };
    } else {
      begin();
    }
  }

  function pause() {
    playRequestRef.current++;
    setIsLoading(false);
    if (!isPlaying) return;
    if (countInRef.current) {
      cancelCountIn();
      setIsPlaying(false);
      return;
    }
    pausedElapsedRef.current = elapsedSeconds();
    if (usingAudioRef.current) audio.pause();
    setIsPlaying(false);
  }

  function stop() {
    playRequestRef.current++;
    setIsLoading(false);
    cancelCountIn();
    if (usingAudioRef.current) audio.stop();
    setIsPlaying(false);
    pausedElapsedRef.current = 0;
    lastLocationRef.current = null;
    targetRef.current?.setPlayheadPosition(null);
  }

  // Never touches isPlaying — a seek only ever relocates the current
  // position, whether or not playback is running. If playing, rebase
  // startedAtRef so the RAF loop's very next tick reads the correct elapsed
  // time from the new anchor; if not, just bank it in pausedElapsedRef for
  // whenever play() is next called. lastLocationRef is set directly (not
  // left for the RAF loop to discover) so tick()'s own dedup check doesn't
  // redundantly re-paint the same spot on its next frame.
  function seek(location: BeatLocation) {
    const startSeconds = startSecondsFor(timeline, location);
    if (startSeconds === null) return;
    pausedElapsedRef.current = startSeconds;
    if (isPlaying && !countInRef.current) {
      if (usingAudioRef.current) audio.seek(startSeconds);
      else startedAtRef.current = performance.now() - startSeconds * 1000;
    }
    metronomeRef.current?.resync();
    lastLocationRef.current = location;
    targetRef.current?.setPlayheadPosition(location, true);
  }

  // `timeline` is a plain value closed over inside tick() below, not a ref
  // — unlike a ref (always current regardless of closure age), it has to be
  // a real dependency here or this effect could keep running against a
  // stale timeline after a tab change. (In practice a tab change also
  // resets isPlaying above, which independently forces this effect to
  // re-run — but that's a coincidental coupling between two different
  // pieces of logic, not a guarantee either one owes the other, so it's
  // listed explicitly rather than relied on silently.)
  useEffect(() => {
    if (!isPlaying || !bpm) return;
    let raf: number;
    const tick = () => {
      // Counting in: the playhead waits on its starting beat.
      if (countInRef.current) {
        raf = requestAnimationFrame(tick);
        return;
      }
      const elapsed = elapsedSeconds();
      const located = locateAtElapsedWithFraction(timeline, elapsed);
      if (located === null) {
        stop();
        return;
      }
      if (located.barIdx !== lastLocationRef.current?.barIdx || located.colIdx !== lastLocationRef.current?.colIdx) {
        lastLocationRef.current = { barIdx: located.barIdx, colIdx: located.colIdx };
        targetRef.current?.setPlayheadPosition(lastLocationRef.current);
      }
      targetRef.current?.setPlayheadProgress(located);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, bpm, timeline]);

  // The practice click: the shared metronome, reading the same heard
  // position as the playhead, so it stays on the beat through loops and
  // seeks. Straight to the speakers, past the mute: muting the guitar to play
  // along with just the click is a real use.
  useEffect(() => {
    const ctx = audio.getContext();
    if (!isPlaying || !practice.click || !bpm || !ctx) return;
    const metronome = startMetronome({
      ctx,
      bpm,
      clock: () => {
        if (countInRef.current) return null;
        if (usingAudioRef.current && !audio.isClockRunning()) return null;
        return elapsedSeconds();
      },
      loop: () => loopRef.current,
      isAccent: (time) => barStarts.some((start) => Math.abs(start - time) < 1e-3),
    });
    metronomeRef.current = metronome;
    return () => {
      metronome.stop();
      metronomeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, practice.click, bpm, barStarts]);

  /** The beat the playhead is on (or was left on), for placing a new loop there. */
  function currentLocation(): BeatLocation | null {
    return lastLocationRef.current;
  }

  return {
    currentLocation,
    isPlaying,
    isLoading,
    // Gated on isPlaying: a cancelled count-in (pause, new tab) also stops playing.
    countdown: isPlaying ? countdown : null,
    play,
    pause,
    stop,
    seek,
    audioStatus: audio.status,
    audioProgress: audio.progress,
    muted: audio.muted,
    setMuted: audio.setMuted,
    volume: audio.volume,
    setVolume: audio.setVolume,
  };
}
