"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Tab } from "./tab";
import type { OutMessage } from "./synth/synthWorker";
import { createToneChain, TONE_DEFAULT, type ToneSettings } from "./toneChain";

// Same size the /dev/synth prototype settled on. Pause and seek drop the
// worklet's buffer (see synth-worklet.js "flush"), so its size no longer
// delays either; it only sets how much main-thread-proof cushion there is.
const BUFFER_TIME_MS = 500;
const MUTED_KEY = "muted";
// Master level. alphaSynth sums every voice at full scale, so a strummed
// six-string chord peaks around 1.5 and hard-clips at the output; 0.5 keeps
// that under 0.75 with room for denser voicings.
const VOLUME = 0.5;

// The mute preference, persisted like theme/palette. An external store (not
// state synced in an effect) so the server render and hydration read "not
// muted" and the client then reads localStorage without a second render pass.
const mutedListeners = new Set<() => void>();
let mutedInMemory = false; // when storage is blocked, mute still works for this visit
function readMuted(): boolean {
  try {
    const stored = localStorage.getItem(MUTED_KEY);
    return stored === null ? mutedInMemory : stored === "1";
  } catch {
    return mutedInMemory;
  }
}
function subscribeMuted(listener: () => void) {
  mutedListeners.add(listener);
  return () => mutedListeners.delete(listener);
}

// The volume slider's level (0-1), persisted and notified the same way as mute.
const LEVEL_KEY = "volume";
let levelInMemory = 1;
function readLevel(): number {
  try {
    const stored = Number(localStorage.getItem(LEVEL_KEY) ?? NaN);
    return stored >= 0 && stored <= 1 ? stored : levelInMemory;
  } catch {
    return levelInMemory;
  }
}
/** Squared so the slider feels even to the ear (loudness isn't linear in gain). */
function outputGain(): number {
  return readMuted() ? 0 : VOLUME * readLevel() ** 2;
}

export function setMuted(next: boolean) {
  mutedInMemory = next;
  try {
    localStorage.setItem(MUTED_KEY, next ? "1" : "0");
  } catch {}
  applyGain();
}

/** Slider level 0-1; moving it also unmutes, like any player's volume slider. */
export function setVolume(next: number) {
  levelInMemory = next;
  try {
    localStorage.setItem(LEVEL_KEY, String(next));
  } catch {}
  if (readMuted()) setMuted(false);
  else applyGain();
}

function applyGain() {
  void engine?.pipeline.then((p) => p && (p.gain.gain.value = outputGain()));
  for (const listener of mutedListeners) listener();
}

/** Mute + slider level for a volume control. Its own subscription, so dragging the
 *  slider re-renders only the control, not every component using the synth. */
export function useVolume() {
  const muted = useSyncExternalStore(subscribeMuted, readMuted, () => false);
  const volume = useSyncExternalStore(subscribeMuted, readLevel, () => 1);
  return { muted, volume };
}

export type AudioStatus = "idle" | "loading" | "ready" | "error";

/** One hook instance: its clock, and what to do when the synth reports to it. */
type Owner = { onMessage: (message: OutMessage) => void; tone: ToneSettings; onTakenOver: () => void };

type Pipeline = {
  worker: Worker;
  gain: GainNode;
  worklet: AudioWorkletNode;
  tone: ReturnType<typeof createToneChain>;
};

/**
 * One synth for the whole visit, shared by every hook on every page. The
 * soundfont's samples are Vorbis, decoded in JS the first time a tab loads
 * (about 2.4 s on a desktop for the Lead preset, several times that on a
 * phone, ~58 MB once decoded). A worker per hook paid that again on every
 * page visit and for every guide figure; this one keeps them decoded until
 * the tab closes. A client-side navigation keeps the module, so it survives.
 */
type Engine = {
  ctx: AudioContext;
  pipeline: Promise<Pipeline | null>;
  failed: boolean;
  status: AudioStatus;
  progress: number; // 0-1, soundfont download
  /** What the worker has loaded; a hook asking for the same thing skips the reload. */
  loaded: { tab: Tab; bpm: number; program?: number } | null;
  /** A load in flight (the warm-up's or another hook's): the next one waits for it. */
  pending: Promise<boolean> | null;
  resolveReady: ((ok: boolean) => void) | null;
  /** The hook that last loaded something: the only one whose transport reaches the synth. */
  owner: Owner | null;
  /** Seconds from posting "play" until audio comes out (the worklet fills its buffer first). */
  startLatency: number;
};

let engine: Engine | null = null;
const engineListeners = new Set<() => void>();
function notify() {
  for (const listener of engineListeners) listener();
}
function subscribeEngine(listener: () => void) {
  engineListeners.add(listener);
  return () => engineListeners.delete(listener);
}

function post(message: object, transfer: Transferable[] = []) {
  // cmd: alphaTab's own worker listener crashes on messages without one
  // (see synthWorker.ts's header comment).
  void engine?.pipeline.then((p) => p?.worker.postMessage({ ...message, cmd: "plainchord" }, transfer));
}

function fail() {
  if (!engine) return;
  engine.failed = true;
  engine.status = "error";
  engine.resolveReady?.(false);
  notify();
}

function onEngineMessage(message: OutMessage) {
  const e = engine!;
  switch (message.type) {
    case "soundFontProgress": {
      // Whole percents only: a report arrives per network chunk, and each
      // new value re-renders every page that shows it.
      const progress = message.total ? Math.floor((message.loaded / message.total) * 100) / 100 : 0;
      if (progress !== e.progress) {
        e.progress = progress;
        notify();
      }
      break;
    }
    case "ready":
      e.resolveReady?.(true);
      break;
    case "error":
      fail();
      break;
    default:
      e.owner?.onMessage(message);
  }
}

/** Builds the engine. Without a click the AudioContext starts suspended; ensureReady resumes it inside one. */
function createEngine(): Engine | null {
  let ctx: AudioContext;
  try {
    ctx = new AudioContext();
  } catch {
    return null;
  }
  const e: Engine = {
    ctx,
    pipeline: Promise.resolve(null),
    failed: false,
    status: "loading",
    progress: 0,
    loaded: null,
    pending: null,
    resolveReady: null,
    owner: null,
    startLatency: 0.15,
  };
  engine = e;
  e.pipeline = (async () => {
    try {
      await ctx.audioWorklet.addModule("/synth-worklet.js");
      const worklet = new AudioWorkletNode(ctx, "plainchord-synth", {
        outputChannelCount: [2],
        processorOptions: { bufferTimeInMilliseconds: BUFFER_TIME_MS },
      });
      const gain = new GainNode(ctx, { gain: outputGain() });
      // After the master gain, so the chain's saturation sees peaks that
      // are already under 1 (the raw synth peaks around 1.5).
      const tone = createToneChain(ctx);
      tone.apply(TONE_DEFAULT);
      worklet.connect(gain).connect(tone.input);
      tone.output.connect(ctx.destination);

      const worker = new Worker(new URL("./synth/synthWorker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (m: MessageEvent<OutMessage>) => onEngineMessage(m.data);
      worker.onerror = () => fail();

      // Audio samples go worker -> worklet over their own channel and never
      // touch this thread; only control messages and positions come here.
      const channel = new MessageChannel();
      worklet.port.postMessage({ type: "setPort", port: channel.port2 }, [channel.port2]);
      worker.postMessage(
        { type: "init", cmd: "plainchord", port: channel.port1, sampleRate: ctx.sampleRate, bufferTimeInMilliseconds: BUFFER_TIME_MS },
        [channel.port1],
      );
      return { worker, gain, worklet, tone };
    } catch {
      fail();
      void ctx.close();
      return null;
    }
  })();
  notify();
  return e;
}

/** Loads `tab` into the worker, after whatever load is already in flight. */
async function load(e: Engine, tab: Tab, bpm: number, program?: number): Promise<boolean> {
  while (e.pending) await e.pending;
  if (e.failed) return false;
  const loaded = e.loaded;
  if (loaded?.tab === tab && loaded.bpm === bpm && loaded.program === program) return true;
  // The synth says "ready" once it has both the soundfont (first time only,
  // still downloading) and this MIDI; a reload loses the position, so the
  // caller seeks back afterwards.
  const ready = new Promise<boolean>((resolve) => (e.resolveReady = resolve));
  e.pending = ready;
  post({ type: "loadTab", tab, bpm, program });
  const ok = await ready;
  e.pending = null;
  e.resolveReady = null;
  if (!ok) return false;
  e.loaded = { tab, bpm, program };
  if (e.status !== "ready") {
    e.status = "ready";
    notify();
  }
  return true;
}

// One note on the kit's preset: loading it decodes every sample a tab needs.
const WARM_TAB: Tab = { beats: [{ position: 0, bar: 0, duration: 1, notes: [{ string: 0, fret: 0, techniques: [] }] }] };

/**
 * Downloads and decodes the guitar in the background, so the first Play is
 * instant. Silent: the AudioContext stays suspended until a click resumes it.
 * Skipped when the visitor asked to save data or the connection is slow.
 */
export function warmUpAudio() {
  if (engine) return;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || /2g/.test(connection?.effectiveType ?? "")) return;
  const e = createEngine();
  if (e) void e.pipeline.then((p) => p && load(e, WARM_TAB, 60));
}

/**
 * Real audio for a tab (plans/synth_blueprint.md, Step 2): AudioContext ->
 * worklet (public/synth-worklet.js) -> gain (mute) -> tone chain ->
 * speakers, fed by the alphaSynth worker (lib/synth/synthWorker.ts), all
 * shared site-wide (see Engine). Built by warmUpAudio() once the site is
 * idle, or by the first ensureReady(), which must run inside a click: that
 * click is the gesture that unlocks audio.
 *
 * Each hook keeps its own clock. The synth reports its position ~10 times a
 * second; getElapsedSeconds() extrapolates between reports so a 60fps
 * playhead can read it every frame. Loading something takes the synth over:
 * the previous hook's playback stops and its onFinished runs.
 */
export function useAudioPlayback(onFinished: () => void) {
  const status = useSyncExternalStore(subscribeEngine, () => engine?.status ?? "idle", () => "idle" as AudioStatus);
  const progress = useSyncExternalStore(subscribeEngine, () => engine?.progress ?? 0, () => 0);
  const muted = useSyncExternalStore(subscribeMuted, readMuted, () => false);

  // Last reported position and when it arrived; `at` is null until the first
  // report after play(), so the clock doesn't run ahead of audio that hasn't
  // started yet (the worklet pre-buffers before it outputs anything).
  const anchorRef = useRef<{ ms: number; at: number | null }>({ ms: 0, at: null });
  const playingRef = useRef(false);
  const playPostedRef = useRef<{ at: number; fromMs: number } | null>(null);
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  });

  const [me] = useState<Owner>(() => ({
    tone: TONE_DEFAULT,
    onTakenOver: () => {
      if (!playingRef.current) return;
      playingRef.current = false;
      onFinishedRef.current();
    },
    onMessage: (message) => {
      switch (message.type) {
        case "positionChanged": {
          const now = performance.now();
          const posted = playPostedRef.current;
          if (posted && playingRef.current && message.currentTime > posted.fromMs) {
            const latency = (now - (message.currentTime - posted.fromMs) - posted.at) / 1000;
            if (latency > 0 && latency < 1 && engine) engine.startLatency = latency;
            playPostedRef.current = null;
          }
          anchorRef.current = { ms: message.currentTime, at: playingRef.current ? now : null };
          break;
        }
        case "finished":
          playingRef.current = false;
          onFinishedRef.current();
          break;
      }
    },
  }));

  // Leaving the page silences what this hook was playing; the decoded synth stays.
  useEffect(() => {
    return () => {
      if (engine?.owner !== me) return;
      post({ type: "stop" });
      engine.owner = null;
      engine.ctx.suspend().catch(() => {});
    };
  }, [me]);

  const isOwner = () => engine?.owner === me;

  /**
   * Call from the Play click. Builds the engine if nothing has yet, takes the
   * synth over, (re)loads the tab whenever it or the bpm changed, and
   * resolves once the synth can play it: true, or false if audio is
   * unavailable (the caller falls back to the silent timer clock).
   */
  async function ensureReady(tab: Tab, bpm: number, program?: number): Promise<boolean> {
    const e = engine ?? createEngine();
    if (!e || e.failed) return false;
    void e.ctx.resume(); // synchronously, still inside the click's user activation
    const pipeline = await e.pipeline;
    if (!pipeline) return false;
    if (e.owner !== me) {
      const previous = e.owner;
      e.owner = me;
      post({ type: "stop" });
      post({ type: "setLoop", range: null });
      pipeline.tone.apply(me.tone);
      previous?.onTakenOver();
    }
    return load(e, tab, bpm, program);
  }

  function play() {
    if (!isOwner()) return;
    playingRef.current = true;
    anchorRef.current = { ms: anchorRef.current.ms, at: null };
    playPostedRef.current = { at: performance.now(), fromMs: anchorRef.current.ms };
    post({ type: "play" });
  }

  /** Seconds from play() until sound, as last measured. */
  function getStartLatency(): number {
    return engine?.startLatency ?? 0.15;
  }

  /** False between play() and the first report: the heard position isn't moving yet. */
  function isClockRunning(): boolean {
    return anchorRef.current.at !== null;
  }

  function pause() {
    if (!isOwner()) return;
    playingRef.current = false;
    anchorRef.current = { ms: getElapsedSeconds() * 1000, at: null };
    // The worker answers with the exact heard position, which re-anchors this.
    post({ type: "pause" });
  }

  function stop() {
    if (!isOwner()) return;
    playingRef.current = false;
    anchorRef.current = { ms: 0, at: null };
    post({ type: "stop" });
  }

  /** Repeat [start, end) seconds seamlessly, or null to play through. Kept across reloads by the worker. */
  function setLoop(range: { start: number; end: number } | null) {
    if (!isOwner()) return;
    post({ type: "setLoop", range: range && { startMs: range.start * 1000, endMs: range.end * 1000 } });
  }

  /** The shared AudioContext once audio works, so the practice click shares its clock and output. */
  function getContext(): AudioContext | null {
    return engine && !engine.failed ? engine.ctx : null;
  }

  function seek(seconds: number) {
    if (!isOwner()) return;
    anchorRef.current = { ms: seconds * 1000, at: playingRef.current ? performance.now() : null };
    post({ type: "seek", timeMs: seconds * 1000 });
  }

  /** Seconds of the song heard so far, extrapolated between the synth's ~10/s reports. */
  function getElapsedSeconds(): number {
    const { ms, at } = anchorRef.current;
    return (at === null ? ms : ms + (performance.now() - at)) / 1000;
  }

  /** This hook's tone; applied now if it holds the synth, else when it takes it over. */
  function setTone(settings: ToneSettings) {
    me.tone = settings;
    if (isOwner()) void engine?.pipeline.then((p) => p?.tone.apply(settings));
  }

  return { status, progress, muted, setMuted, ensureReady, play, pause, stop, seek, setLoop, getContext, getElapsedSeconds, getStartLatency, isClockRunning, setTone };
}
