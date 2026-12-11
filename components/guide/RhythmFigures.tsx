"use client";

import { PlayIcon, StopIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import LoadOutline from "@/components/LoadOutline";
import { findChord } from "@/lib/chords";
import { startMetronome, type Metronome } from "@/lib/metronome";
import { formatChord } from "@/lib/notation";
import type { Tab, TabBeat, TabNote } from "@/lib/tab";
import { useAudioPlayback } from "@/lib/useAudioPlayback";
import { useNotation } from "@/lib/useNotation";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import { useT } from "@/i18n/LocaleProvider";
import { useLocale } from "@/i18n/useLocale";
import type { TKey } from "@/i18n/t";

// The "Toca a tiempo" figures: the beat (RhythmPulse), counting a bar
// (RhythmCount) and a strumming pattern (RhythmStrum). Every light and the
// strumming hand follow the audio clock (the AudioContext's, or the synth's
// heard position), read once per frame, so they never drift from the sound.

const BUTTON =
  "relative inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-line px-4 text-sm font-medium touch-manipulation select-none transition active:scale-[0.97] duration-[160ms] ease-out hover-fine:border-accent focus-visible:outline-2 focus-visible:outline-accent";
const EASE_OUT = "cubic-bezier(0.23,1,0.32,1)";

function StartStop({ running, onClick, label, progress = null }: { running: boolean; onClick: () => void; label?: string; progress?: number | null }) {
  const t = useT();
  const Icon = running ? StopIcon : PlayIcon;
  return (
    <button type="button" onClick={onClick} aria-busy={progress !== null} className={BUTTON}>
      <LoadOutline progress={progress} radius={8} />
      <Icon size={16} aria-hidden className="text-accent" />
      {running ? t("metronome.stop") : (label ?? t("metronome.start"))}
    </button>
  );
}

/** A row of choices, one lit (the floating metronome's beats picker, at tap size). */
function Segmented<V extends string | number>({ label, options, value, onChange }: { label: string; options: { value: V; label: string }[]; value: V; onChange: (value: V) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border border-line p-0.5 text-sm">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={`min-h-10 rounded-md px-3 tabular-nums touch-manipulation select-none transition-colors duration-[160ms] ease-out focus-visible:outline-2 focus-visible:outline-accent ${
            option.value === value ? "bg-accent text-dot-text" : "text-muted hover-fine:text-foreground"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

type ClickSettings = { bpm: number; beatsPerBar?: number; eighths?: boolean };

/**
 * Metronome clicks (lib/metronome.ts) on the figure's own AudioContext, and a
 * frame loop that calls onTick(n) as the n-th click is heard: every beat, or
 * every half beat with `eighths` (the "y" clicks softer). `keepPhase` picks
 * up from the last beat heard, so moving the tempo slider never restarts the
 * count; otherwise the first click comes right away.
 */
function useClickTrack(onTick: (tick: number) => void) {
  const [running, setRunning] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const softRef = useRef<GainNode | null>(null);
  const runRef = useRef<{ t0: number; step: number; metronomes: Metronome[] } | null>(null);
  const lastTickRef = useRef(-1);
  const onTickRef = useRef(onTick);
  useEffect(() => {
    onTickRef.current = onTick;
  });

  useEffect(() => {
    return () => {
      runRef.current?.metronomes.forEach((m) => m.stop());
      void ctxRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const frame = () => {
      const run = runRef.current;
      const ctx = ctxRef.current;
      if (run && ctx) {
        // What the speakers are playing now, not what's being booked.
        const heard = ctx.currentTime - (ctx.outputLatency || 0) - run.t0;
        const tick = heard < 0 ? -1 : Math.floor(heard / run.step + 1e-3);
        if (tick > lastTickRef.current) {
          lastTickRef.current = tick;
          onTickRef.current(tick);
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  function halt() {
    runRef.current?.metronomes.forEach((m) => m.stop());
    runRef.current = null;
  }

  /** Call from a click: the first one builds the AudioContext. */
  function start({ bpm, beatsPerBar = 0, eighths = false }: ClickSettings, keepPhase = false) {
    const ctx = (ctxRef.current ??= new AudioContext());
    void ctx.resume();
    const prev = runRef.current;
    const now = ctx.currentTime;
    const t0 = keepPhase && prev ? prev.t0 + Math.max(0, Math.floor((now - prev.t0) / prev.step)) * prev.step : now + 0.05;
    // Tick 0 of a kept phase is the beat already shown.
    lastTickRef.current = keepPhase && prev ? 0 : -1;
    halt();
    const secondsPerBeat = 60 / bpm;
    const metronomes = [
      startMetronome({
        ctx,
        bpm,
        clock: () => ctx.currentTime - t0,
        isAccent: (time) => beatsPerBar > 0 && Math.round(time / secondsPerBeat) % beatsPerBar === 0,
      }),
    ];
    if (eighths) {
      if (!softRef.current) {
        softRef.current = new GainNode(ctx, { gain: 0.35 });
        softRef.current.connect(ctx.destination);
      }
      // The same grid half a beat later: the "y" between the numbers.
      metronomes.push(startMetronome({ ctx, bpm, clock: () => ctx.currentTime - t0 - secondsPerBeat / 2, isAccent: () => false, destination: softRef.current }));
    }
    runRef.current = { t0, step: eighths ? secondsPerBeat / 2 : secondsPerBeat, metronomes };
    setRunning(true);
  }

  function stop() {
    halt();
    setRunning(false);
  }

  return { running, start, stop };
}

/** A dot that beats at the chosen tempo, with the BPM and the time between beats. */
export function RhythmPulse() {
  const t = useT();
  const locale = useLocale();
  const reduced = usePrefersReducedMotion();
  const [bpm, setBpm] = useState(60);
  const dot = useRef<HTMLSpanElement>(null);
  const clicks = useClickTrack(() => {
    // Flashes and settles back to its resting opacity (the class's).
    dot.current?.animate(reduced ? [{ opacity: 1 }, { opacity: 0.3 }] : [{ opacity: 1, transform: "scale(1.3)" }, { opacity: 0.3, transform: "scale(1)" }], {
      duration: Math.min(320, 36000 / bpm),
      easing: EASE_OUT,
    });
  });
  const change = (next: number) => {
    setBpm(next);
    if (clicks.running) clicks.start({ bpm: next }, true);
  };
  const seconds = (60 / bpm).toLocaleString(locale, { maximumFractionDigits: 2 });
  return (
    <figure className="flex flex-col items-center gap-4">
      <div className="flex items-center gap-6">
        <span ref={dot} aria-hidden className="size-14 rounded-full bg-accent opacity-30" />
        <p className="flex items-baseline gap-1.5">
          <output className="text-4xl font-semibold tabular-nums tracking-tight">{bpm}</output>
          <span className="text-xs text-muted">{t("metronome.bpm")}</span>
        </p>
      </div>
      <input
        type="range"
        min={50}
        max={160}
        value={bpm}
        onChange={(e) => change(Number(e.target.value))}
        aria-label={t("guide.fig.rhythm.tempo")}
        aria-valuetext={`${bpm} ${t("metronome.bpm")}`}
        className="w-full max-w-xs touch-manipulation"
        style={{ accentColor: "var(--accent)" }}
      />
      <StartStop running={clicks.running} onClick={() => (clicks.running ? clicks.stop() : clicks.start({ bpm }))} />
      <figcaption className="text-center text-sm text-muted">{t("guide.fig.rhythm.perBeat", { s: seconds })}</figcaption>
    </figure>
  );
}

const COUNT_BPM = 72;

/** One bar counted aloud: 1 2 3 4 or 1 2 3, with or without the "y" between, lit as it clicks. */
export function RhythmCount() {
  const t = useT();
  const [beats, setBeats] = useState<3 | 4>(4);
  const [eighths, setEighths] = useState(false);
  const [tick, setTick] = useState(-1);
  const perBar = beats * (eighths ? 2 : 1);
  const clicks = useClickTrack((n) => setTick(n % perBar));
  const restart = (next: { beats: 3 | 4; eighths: boolean }) => {
    setTick(-1);
    if (clicks.running) clicks.start({ bpm: COUNT_BPM, beatsPerBar: next.beats, eighths: next.eighths });
  };
  const toggle = () => {
    setTick(-1);
    if (clicks.running) clicks.stop();
    else clicks.start({ bpm: COUNT_BPM, beatsPerBar: beats, eighths });
  };
  const and = t("guide.fig.rhythm.and");
  const items = Array.from({ length: perBar }, (_, i) => (eighths ? (i % 2 ? and : String(i / 2 + 1)) : String(i + 1)));
  return (
    <figure className="flex flex-col items-center gap-4">
      {/* Framed by two bar lines, as a bar sits between them in a tab. */}
      <div role="img" aria-label={t("guide.fig.rhythm.countAlt", { count: items.join(" ") })} className="flex items-center gap-1 border-x-2 px-2 py-1" style={{ borderColor: "var(--muted)" }}>
        {items.map((label, i) => {
          const isAnd = eighths && i % 2 === 1;
          const lit = clicks.running && i === tick;
          return (
            <span
              key={i}
              aria-hidden
              className={`grid h-11 w-7 place-items-center rounded-lg tabular-nums transition-[background-color,color,scale] duration-150 ease-out motion-reduce:transition-none ${
                isAnd ? "text-sm" : i === 0 ? "text-2xl font-bold" : "text-xl"
              } ${lit ? "scale-110 bg-accent text-dot-text motion-reduce:scale-100" : isAnd ? "text-muted" : "text-foreground"}`}
            >
              {label}
            </span>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Segmented
          label={t("guide.fig.rhythm.meter")}
          options={[
            { value: 4, label: "4/4" },
            { value: 3, label: "3/4" },
          ]}
          value={beats}
          onChange={(next) => {
            setBeats(next);
            restart({ beats: next, eighths });
          }}
        />
        <Segmented
          label={t("guide.fig.rhythm.count")}
          options={[
            { value: "beats", label: t("guide.fig.rhythm.beatsOnly") },
            { value: "eighths", label: t("guide.fig.rhythm.withAnd") },
          ]}
          value={eighths ? "eighths" : "beats"}
          onChange={(next) => {
            setEighths(next === "eighths");
            restart({ beats, eighths: next === "eighths" });
          }}
        />
        <StartStop running={clicks.running} onClick={toggle} />
      </div>
    </figure>
  );
}

// Eight eighths per bar: downs on the numbers (even slots), ups on the "y".
// A false slot is a ghost: the hand still moves, it just misses the strings.
const PATTERNS: { key: TKey; strikes: boolean[] }[] = [
  { key: "guide.fig.rhythm.patternDowns", strikes: [true, false, true, false, true, false, true, false] },
  { key: "guide.fig.rhythm.patternDownUp", strikes: [true, true, true, true, true, true, true, true] },
  // ↓ ↓↑ ↑↓↑, the "Rasgueo" feel of lib/generateTab.ts (STRUM_STROKES).
  { key: "guide.fig.rhythm.patternMixed", strikes: [true, false, true, true, false, true, true, true] },
];
const TEMPOS = [60, 80, 100];

const G = findChord("G")!;
const DOWN: TabNote[] = G.frets.flatMap((fret, string) => (fret < 0 ? [] : [{ string, fret, techniques: [] }]));
// Ups catch the top four strings, as generated tabs strum them.
const UP = DOWN.filter((note) => note.string >= 2);

/** One bar of the pattern on G; a ghost adds its half beat to the strum before it. */
function strumTab(strikes: boolean[]): Tab {
  const beats: TabBeat[] = [];
  strikes.forEach((hit, i) => {
    const previous = beats[beats.length - 1];
    if (!hit) {
      if (previous) previous.duration! += 0.5;
      return;
    }
    beats.push({ position: beats.length, bar: 0, duration: 0.5, strum: i % 2 ? "up" : "down", notes: i % 2 ? UP : DOWN });
  });
  return { beats };
}
const TABS = PATTERNS.map((p) => strumTab(p.strikes));

// Drawing: the strings seen while playing (6th on top) with the pick
// swinging through them, then the eight slots with their arrows and count.
const STRINGS_Y = 70;
const SWING = 40;
const PICK_X = 44;
const SLOT_X0 = 96;
const SLOT_W = 30;
const slotX = (i: number) => SLOT_X0 + SLOT_W * (i + 0.5);

/**
 * The strumming hand as a pendulum: a pick swinging down and up through the
 * strings on every eighth, a G strummed on the site's guitar on the slots
 * that hit. The hand crosses the strings exactly as each slot starts, which
 * is when its strum sounds.
 */
export function RhythmStrum() {
  const t = useT();
  const notation = useNotation();
  const reduced = usePrefersReducedMotion();
  const audio = useAudioPlayback(() => end()); // another figure took the guitar over
  const audioRef = useRef(audio);
  useEffect(() => {
    audioRef.current = audio;
  });
  const [pattern, setPattern] = useState(2);
  const [bpm, setBpm] = useState(TEMPOS[0]);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [slot, setSlot] = useState(-1);
  const pick = useRef<SVGGElement>(null);
  const request = useRef(0);

  async function begin(p: number, b: number) {
    const id = ++request.current;
    setPlaying(true);
    setLoading(audio.status !== "ready");
    const ok = await audio.ensureReady(TABS[p], b);
    if (id !== request.current) return;
    setLoading(false);
    if (!ok) {
      setPlaying(false);
      return;
    }
    audio.setLoop({ start: 0, end: (4 * 60) / b });
    audio.seek(0);
    audio.play();
  }

  function end() {
    request.current++;
    setPlaying(false);
    setLoading(false);
    setSlot(-1);
    audio.pause();
  }

  // The pick at rest sits above the strings, ready to come down.
  useEffect(() => {
    if (!playing) pick.current?.setAttribute("transform", `translate(0 ${-SWING})`);
  }, [playing]);

  useEffect(() => {
    if (!playing) return;
    const bar = (4 * 60) / bpm;
    let raf = 0;
    let last = -1;
    const frame = () => {
      const a = audioRef.current;
      if (a.isClockRunning()) {
        // In eighths since the bar began; the synth's position wraps with the loop.
        const p = ((a.getElapsedSeconds() % bar) / bar) * 8;
        const s = Math.min(7, Math.floor(p));
        if (s !== last) {
          last = s;
          setSlot(s);
        }
        // sin: at the strings moving down on a number, at them moving up on a "y".
        // Reduced motion: no swing, the pick just sits where each stroke ends.
        const y = reduced ? (s % 2 ? -1 : 1) : Math.sin(Math.PI * p);
        pick.current?.setAttribute("transform", `translate(0 ${y * SWING})`);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, bpm, reduced]);

  const choose = (p: number, b: number) => {
    setPattern(p);
    setBpm(b);
    if (playing) void begin(p, b);
  };

  const strikes = PATTERNS[pattern].strikes;
  const and = t("guide.fig.rhythm.and");
  const hitNow = slot >= 0 && strikes[slot];
  return (
    <figure className="flex flex-col items-center gap-4">
      <svg viewBox="0 0 340 150" className="w-full text-foreground" role="img" aria-label={t("guide.fig.rhythm.strumAlt")}>
        {Array.from({ length: 6 }, (_, i) => (
          <line key={i} x1={8} y1={STRINGS_Y - 20 + i * 8} x2={80} y2={STRINGS_Y - 20 + i * 8} stroke="currentColor" strokeWidth={1.8 - i * 0.22} />
        ))}
        <g ref={pick}>
          <path
            d={`M${PICK_X - 8},${STRINGS_Y - 6} Q${PICK_X},${STRINGS_Y - 10} ${PICK_X + 8},${STRINGS_Y - 6} Q${PICK_X + 6},${STRINGS_Y + 4} ${PICK_X},${STRINGS_Y + 9} Q${PICK_X - 6},${STRINGS_Y + 4} ${PICK_X - 8},${STRINGS_Y - 6} Z`}
            stroke="var(--accent)"
            strokeWidth={1.5}
            strokeLinejoin="round"
            style={{ fill: !playing || hitNow ? "var(--accent)" : "var(--background)" }}
          />
        </g>
        {strikes.map((hit, i) => {
          const x = slotX(i);
          const down = i % 2 === 0;
          const top = 38;
          const bottom = 98;
          const tip = down ? bottom : top;
          const back = down ? -6 : 6;
          const current = i === slot;
          const color = current ? "var(--accent)" : hit ? "currentColor" : "var(--muted)";
          return (
            <g key={i}>
              <g stroke={color} strokeWidth={hit ? 2 : 1.25} fill="none" strokeLinecap="round" strokeLinejoin="round">
                <line x1={x} y1={top} x2={x} y2={bottom} strokeDasharray={hit ? undefined : "3 4"} />
                <polyline points={`${x - 5},${tip + back} ${x},${tip} ${x + 5},${tip + back}`} />
              </g>
              <text
                x={x}
                y={124}
                fontSize={down ? 15 : 12}
                fontWeight={down ? "bold" : undefined}
                textAnchor="middle"
                style={{ fill: current ? "var(--accent)" : down ? "var(--foreground)" : "var(--muted)" }}
              >
                {down ? i / 2 + 1 : and}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-sm text-muted" aria-hidden>
        <span className="flex items-center gap-2">
          <svg width={22} height={8}>
            <line x1={1} y1={4} x2={21} y2={4} stroke="var(--foreground)" strokeWidth={2} strokeLinecap="round" />
          </svg>
          {t("guide.fig.rhythm.strike")}
        </span>
        <span className="flex items-center gap-2">
          <svg width={22} height={8}>
            <line x1={1} y1={4} x2={21} y2={4} stroke="var(--muted)" strokeWidth={1.25} strokeDasharray="3 4" strokeLinecap="round" />
          </svg>
          {t("guide.fig.rhythm.ghost")}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Segmented
          label={t("guide.fig.rhythm.pattern")}
          options={PATTERNS.map((p, i) => ({ value: i, label: t(p.key) }))}
          value={pattern}
          onChange={(p) => choose(p, bpm)}
        />
        <Segmented label={t("guide.fig.rhythm.tempo")} options={TEMPOS.map((b) => ({ value: b, label: String(b) }))} value={bpm} onChange={(b) => choose(pattern, b)} />
        <StartStop
          running={playing}
          onClick={() => (playing ? end() : void begin(pattern, bpm))}
          label={t("guide.fig.rhythm.playOn", { chord: formatChord("G", notation) })}
          progress={loading ? audio.progress : null}
        />
      </div>
    </figure>
  );
}
