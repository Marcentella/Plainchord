"use client";

/**
 * A guitar neck lying down, as you see it while playing (6th string on top,
 * nut on the left, open strings just left of the nut), plus the sound to go
 * with it. Shared by the guide's figures; import from here instead of
 * drawing another neck.
 *
 * <Neck> props:
 *   label     aria-label of the whole drawing (required).
 *   strings   which strings to draw, as Chord.frets indexes (0 = 6th/low E
 *             … 5 = 1st/high e). Default all six. [0] draws one string.
 *   frets     highest fret drawn (default 12). Fret 0 = the open string.
 *   mark      (spot) => { tone: "accent" | "soft", label? } | null: the dots.
 *             "accent" is filled, "soft" an accent outline; `label` is short
 *             text inside the dot (a note name, a finger, a degree).
 *   onSpot    (spot) => void: makes every spot tappable. Keyboard stops are
 *             every spot on a one-string neck, else only the marked ones.
 *   spotLabel (spot) => string: each tappable spot's aria-label.
 *   rowHeight px per string in the 340-wide viewBox (default 26).
 *   overlay   (geometry) => SVG drawn on top: x(fret), y(string), wire(n),
 *             top, bottom; for brackets, moving dots, arrows.
 * Under the strings: the side dots (3, 5, 7, 9, two at 12) and fret numbers.
 *
 * useNeckSound(): { play(steps, bpm?), stop(), step, progress }. `steps` is
 * Spot[][] (each inner list sounds together), one quarter apart at `bpm`
 * (default 0.9 s apart, like /acordes). `step` is the index being heard
 * while a sequence of 2+ plays, else null. `progress` feeds LoadOutline on
 * the pressed button during the first (soundfont) download. Call play()
 * straight from a click.
 *
 * spotNote(spot) -> "F#" (American, sharps), spotPc(spot) -> 0-11 (C = 0).
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { OPEN_STRINGS } from "@/lib/chordDetection";
import { noteName } from "@/lib/keys";
import { CHORDS_BPM } from "@/lib/strum";
import type { Tab } from "@/lib/tab";
import { useAudioPlayback } from "@/lib/useAudioPlayback";

export type Spot = { string: number; fret: number };
export type NeckMark = { tone: "accent" | "soft"; label?: string };
export type NeckGeometry = {
  x: (fret: number) => number;
  y: (string: number) => number;
  wire: (n: number) => number;
  top: number;
  bottom: number;
};

export const spotPc = (s: Spot) => (OPEN_STRINGS[s.string] + s.fret) % 12;
export const spotNote = (s: Spot) => noteName(spotPc(s), 0);
/** Side dots: one at 3, 5, 7, 9; two at 12. */
export const LANDMARKS = [3, 5, 7, 9, 12];

const W = 340;
const NUT_X = 30;
const END_X = 336;
const TOP = 6;

export default function Neck({
  label,
  strings = [0, 1, 2, 3, 4, 5],
  frets = 12,
  mark,
  onSpot,
  spotLabel,
  rowHeight = 26,
  overlay,
}: {
  label: string;
  strings?: number[];
  frets?: number;
  mark?: (s: Spot) => NeckMark | null;
  onSpot?: (s: Spot) => void;
  spotLabel?: (s: Spot) => string;
  rowHeight?: number;
  overlay?: (g: NeckGeometry) => ReactNode;
}) {
  const rows = [...strings].sort((a, b) => a - b);
  const fretW = (END_X - NUT_X) / frets;
  const bottom = TOP + rows.length * rowHeight;
  const g: NeckGeometry = {
    x: (f) => (f === 0 ? NUT_X - 14 : NUT_X + (f - 0.5) * fretW),
    y: (s) => TOP + (rows.indexOf(s) + 0.5) * rowHeight,
    wire: (n) => NUT_X + n * fretW,
    top: TOP,
    bottom,
  };
  const dotR = Math.min(rowHeight / 2 - 1.5, 11);
  const H = bottom + 34;
  const fretList = Array.from({ length: frets + 1 }, (_, f) => f);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full text-foreground" role="group" aria-label={label}>
      {/* fret wires, then the nut */}
      {fretList.slice(1).map((n) => (
        <line key={n} x1={g.wire(n)} y1={TOP} x2={g.wire(n)} y2={bottom} stroke="currentColor" strokeWidth={1.5} opacity={0.45} />
      ))}
      <rect x={NUT_X - 3} y={TOP} width={4} height={bottom - TOP} fill="currentColor" />
      {rows.map((s) => (
        <line key={s} x1={4} y1={g.y(s)} x2={END_X} y2={g.y(s)} stroke="currentColor" strokeWidth={1.8 - s * 0.22} />
      ))}
      {/* side dots and fret numbers: the landmarks you find a fret by */}
      {LANDMARKS.filter((f) => f <= frets).map((f) =>
        (f === 12 ? [-3.5, 3.5] : [0]).map((dx) => (
          <circle key={`${f}${dx}`} cx={g.x(f) + dx} cy={bottom + 7} r={2.2} fill="var(--muted)" />
        )),
      )}
      {fretList.map((f) => (
        <text
          key={f}
          x={g.x(f)}
          y={bottom + 25}
          fontSize={11}
          textAnchor="middle"
          fontWeight={LANDMARKS.includes(f) ? "bold" : undefined}
          style={{ fill: LANDMARKS.includes(f) ? "var(--foreground)" : "var(--muted)" }}
        >
          {f}
        </text>
      ))}
      {rows.flatMap((s) =>
        fretList.map((f) => {
          const spot = { string: s, fret: f };
          const m = mark?.(spot) ?? null;
          const x0 = f === 0 ? 2 : g.wire(f - 1);
          const x1 = f === 0 ? NUT_X - 3 : g.wire(f);
          const dot = m && (
            <g pointerEvents="none">
              <circle
                cx={g.x(f)}
                cy={g.y(s)}
                r={dotR}
                fill={m.tone === "accent" ? "var(--accent)" : "var(--background)"}
                stroke="var(--accent)"
                strokeWidth={1.5}
              />
              {m.label && (
                <text
                  x={g.x(f)}
                  y={g.y(s) + (m.label.length > 2 ? 3 : 4)}
                  fontSize={m.label.length > 3 ? 8 : m.label.length > 2 ? 9.5 : 11.5}
                  fontWeight="bold"
                  textAnchor="middle"
                  style={{ fill: m.tone === "accent" ? "var(--dot-text)" : "var(--accent)" }}
                >
                  {m.label}
                </text>
              )}
            </g>
          );
          if (!onSpot) return <g key={`${s}-${f}`}>{dot}</g>;
          const tabbable = rows.length === 1 || m !== null;
          return (
            <g
              key={`${s}-${f}`}
              role="button"
              tabIndex={tabbable ? 0 : -1}
              aria-label={spotLabel?.(spot)}
              className="cursor-pointer outline-none [&:focus-visible>.hit-ring]:opacity-100 hover-fine:[&>.hit-ring]:opacity-50"
              onClick={() => onSpot(spot)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                onSpot(spot);
              }}
            >
              <rect x={x0} y={g.y(s) - rowHeight / 2} width={x1 - x0} height={rowHeight} fill="transparent" />
              <rect
                className="hit-ring opacity-0"
                x={x0 + 1.5}
                y={g.y(s) - rowHeight / 2 + 1.5}
                width={x1 - x0 - 3}
                height={rowHeight - 3}
                rx={4}
                fill="none"
                stroke="var(--accent)"
                strokeWidth={1.5}
              />
              {dot}
            </g>
          );
        }),
      )}
      {overlay?.(g)}
    </svg>
  );
}

export function useNeckSound() {
  const [step, setStep] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const raf = useRef(0);
  const audio = useAudioPlayback(() => {
    cancelAnimationFrame(raf.current);
    setStep(null);
  });
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  async function play(steps: Spot[][], bpm = CHORDS_BPM) {
    cancelAnimationFrame(raf.current);
    setStep(null);
    const tab: Tab = {
      beats: steps.map((spots, i) => ({
        position: i,
        bar: i,
        duration: i === steps.length - 1 ? 4 : 1,
        notes: spots.map((s) => ({ string: s.string, fret: s.fret, techniques: [] })),
      })),
    };
    setLoading(audio.status !== "ready");
    const ok = await audio.ensureReady(tab, bpm);
    setLoading(false);
    if (!ok) return;
    audio.seek(0);
    audio.play();
    if (steps.length < 2) return;
    // Follows what's heard, not a timer: the dot lands with each note.
    const beat = 60 / bpm;
    const tick = () => {
      const i = audio.isClockRunning() ? Math.min(steps.length - 1, Math.floor(audio.getElapsedSeconds() / beat)) : 0;
      setStep(i);
      raf.current = requestAnimationFrame(tick);
    };
    tick();
  }

  function stop() {
    cancelAnimationFrame(raf.current);
    audio.stop();
    setStep(null);
  }

  return { play, stop, step, progress: loading ? audio.progress : null };
}
