"use client";

import { useRef, useState } from "react";
import { PlayIcon, StopIcon } from "@phosphor-icons/react";
import LoadOutline from "@/components/LoadOutline";
import Neck, { spotPc, useNeckSound, type Spot } from "@/components/guide/SoundNeck";
import { noteName } from "@/lib/keys";
import { formatNote } from "@/lib/notation";
import { useNotation } from "@/lib/useNotation";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import { useT } from "@/i18n/LocaleProvider";
import type { TKey } from "@/i18n/t";

// The guide's sound figures: the strings, frets and note names you can hear,
// half steps on one string, the 12 notes, and finding notes on the neck.
// Every playable drawing outlines itself while the guitar downloads
// (LoadOutline), since its spots aren't buttons that could carry the ring.

const OPEN_NOTES = ["E", "A", "D", "G", "B", "E"];
const OCTAVES = [2, 2, 3, 3, 3, 4];
const STRING_KEYS = [6, 5, 4, 3, 2, 1].map((n) => `guide.fig.string${n}` as TKey);
// noteName spells by key: C (0) gives sharps, F (5) flats. Without a key
// it spells each note as its own key would, so Db but F#.
const FLAT_KEY = 5;
const NATURAL = new Set([0, 2, 4, 5, 7, 9, 11]);
const EASE = "cubic-bezier(0.23,1,0.32,1)";
const HIT = "cursor-pointer outline-none [&:focus-visible>.hit-ring]:opacity-100 hover-fine:[&>.hit-ring]:opacity-50";
const PILL =
  "relative inline-flex min-h-11 items-center gap-2 rounded-lg border border-line px-3.5 py-1.5 text-sm font-medium transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out focus-visible:outline-2 focus-visible:outline-accent";

/** Note names in the reader's notation: `short` sharps only, `both` "F# / Gb". */
function useNoteNames() {
  const notation = useNotation();
  const short = (pc: number) => formatNote(noteName(pc, 0), notation);
  const both = (pc: number) => {
    const flat = noteName(pc, FLAT_KEY);
    return flat === noteName(pc, 0) ? short(pc) : `${short(pc)} / ${formatNote(flat, notation)}`;
  };
  return { short, both, notation };
}

/** A drawing you tap to hear: outlined in accent while the first download runs. */
function Playable({ progress, children }: { progress: number | null; children: React.ReactNode }) {
  return (
    <div className="relative rounded-lg" aria-busy={progress !== null}>
      {children}
      <LoadOutline progress={progress} radius={8} />
    </div>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return <figcaption className="text-center text-sm text-muted">{children}</figcaption>;
}

// A plucked string: a fast shake that dies out (transform only).
const VIBRATE = [0, -1.8, 1.6, -1.4, 1.2, -1, 0.8, -0.6, 0.45, -0.3, 0.2, 0].map((y) => ({ transform: `translateY(${y}px)` }));

/** The six strings as you see them while playing: 6th on top, thickest. Tap one to hear it ring. */
export function SoundStrings({ octaves = false }: { octaves?: boolean }) {
  const t = useT();
  const { notation } = useNoteNames();
  const reduced = usePrefersReducedMotion();
  const sound = useNeckSound();
  const lines = useRef<(SVGLineElement | null)[]>([]);
  const ROW = 26;
  const ring = async (i: number) => {
    await sound.play([[{ string: i, fret: 0 }]]);
    if (!reduced) lines.current[i]?.animate(VIBRATE, { duration: 700, easing: "linear" });
  };
  return (
    <figure className="flex flex-col gap-2">
      <Playable progress={sound.progress}>
        <svg viewBox={`0 0 340 ${ROW * 6 + 8}`} className="w-full text-foreground" role="group" aria-label={t("guide.fig.stringsAlt")}>
          {OPEN_NOTES.map((note, i) => {
            const y = 16 + i * ROW;
            // American first (what chord sheets and tabs use almost everywhere),
            // the Latin name after it in muted. The low/high word is a template
            // because its order differs: "low E" vs "E grave".
            const american = octaves ? `${note}${OCTAVES[i]}` : note;
            const name =
              i === 0
                ? t("guide.fig.lowNote", { note: american })
                : i === 5
                  ? t("guide.fig.highNote", { note: american })
                  : american;
            const latin = formatNote(note, "latin");
            return (
              <g
                key={i}
                role="button"
                tabIndex={0}
                aria-label={t("guide.fig.sound.playString", { string: t(STRING_KEYS[i]), note: formatNote(note, notation) })}
                className={HIT}
                onClick={() => void ring(i)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  void ring(i);
                }}
              >
                <rect x={0} y={y - ROW / 2} width={340} height={ROW} fill="transparent" />
                <rect className="hit-ring opacity-0" x={1} y={y - ROW / 2 + 1} width={338} height={ROW - 2} rx={4} fill="none" stroke="var(--accent)" strokeWidth={1.5} />
                <text x={4} y={y + 4} fontSize={12} fontWeight="bold" style={{ fill: i === 0 ? "var(--accent)" : "var(--foreground)" }}>
                  {t(STRING_KEYS[i])}
                </text>
                <line
                  ref={(el) => {
                    lines.current[i] = el;
                  }}
                  x1={36}
                  y1={y}
                  x2={200}
                  y2={y}
                  stroke={i === 0 ? "var(--accent)" : "currentColor"}
                  strokeWidth={3.2 - i * 0.45}
                  strokeLinecap="round"
                />
                <text x={212} y={y + 4} fontSize={12} style={{ fill: "var(--foreground)" }}>
                  {name}
                  <tspan style={{ fill: "var(--muted)" }}>{` · ${latin}`}</tspan>
                </text>
              </g>
            );
          })}
        </svg>
      </Playable>
      <Hint>
        {t("guide.fig.stringsCaption")} {t("guide.fig.sound.stringsHint")}
      </Hint>
    </figure>
  );
}

/** A stretch of neck, nut on the left: fret spaces numbered, one finger just behind a fret wire. Tap a space to hear it. */
export function SoundFrets() {
  const t = useT();
  const { short } = useNoteNames();
  const sound = useNeckSound();
  const [fret, setFret] = useState(3);
  const NUT_X = 14;
  const SPACE = 76;
  const TOP = 48;
  const GAP = 13;
  const bottom = TOP + GAP * 5;
  const wireX = (n: number) => NUT_X + n * SPACE;
  const dotX = wireX(fret) - 12;
  const dotY = TOP + GAP;
  // The dot is on the 5th string (A): each space is one step higher.
  const press = (n: number) => {
    setFret(n);
    void sound.play([[{ string: 1, fret: n }]]);
  };
  return (
    <figure className="flex flex-col gap-2">
      <Playable progress={sound.progress}>
        <svg viewBox="0 0 340 150" className="w-full text-foreground" role="group" aria-label={t("guide.fig.fretsAlt")}>
          {Array.from({ length: 6 }, (_, i) => (
            <line key={i} x1={NUT_X} y1={TOP + GAP * i} x2={338} y2={TOP + GAP * i} stroke="currentColor" strokeWidth={1.6 - i * 0.2} />
          ))}
          <rect x={NUT_X - 5} y={TOP - 3} width={6} height={GAP * 5 + 6} fill="currentColor" />
          {[1, 2, 3, 4].map((n) => (
            <g key={n}>
              <line x1={wireX(n)} y1={TOP - 3} x2={wireX(n)} y2={bottom + 3} stroke="currentColor" strokeWidth={2} opacity={0.6} />
              <text
                x={wireX(n) - SPACE / 2}
                y={bottom + 26}
                fontSize={14}
                textAnchor="middle"
                fontWeight={n === fret ? "bold" : undefined}
                style={{ fill: n === fret ? "var(--accent)" : "var(--foreground)" }}
              >
                {t("guide.fig.fret", { n: String(n) })}
              </text>
            </g>
          ))}
          <text x={NUT_X - 6} y={TOP - 14} fontSize={13} style={{ fill: "var(--muted)" }}>
            {t("guide.fig.nut")}
          </text>
          <circle cx={dotX} cy={dotY} r={8} fill="var(--accent)" />
          <line x1={dotX} y1={dotY - 10} x2={dotX} y2={22} stroke="var(--muted)" strokeWidth={0.75} />
          <text x={dotX} y={16} fontSize={13} textAnchor={fret === 1 ? "start" : fret === 4 ? "end" : "middle"} dx={fret === 1 ? -12 : fret === 4 ? 12 : 0} style={{ fill: "var(--foreground)" }}>
            {t("guide.fig.behindFret")}
          </text>
          {/* tap areas: one per fret space, numbers included */}
          {[1, 2, 3, 4].map((n) => (
            <g
              key={n}
              role="button"
              tabIndex={0}
              aria-label={t("guide.fig.sound.playFret", { n: String(n), note: short(spotPc({ string: 1, fret: n })) })}
              className={HIT}
              onClick={() => press(n)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                press(n);
              }}
            >
              <rect x={wireX(n - 1)} y={TOP - 6} width={SPACE} height={bottom - TOP + 42} fill="transparent" />
              <rect className="hit-ring opacity-0" x={wireX(n - 1) + 2} y={TOP - 6} width={SPACE - 4} height={bottom - TOP + 42} rx={4} fill="none" stroke="var(--accent)" strokeWidth={1.5} />
            </g>
          ))}
        </svg>
      </Playable>
      <Hint>{t("guide.fig.sound.fretsHint")}</Hint>
    </figure>
  );
}

// C3 … B3 on the guitar, low to high: where each natural note is easiest to reach.
const NOTE_SPOTS: Record<string, Spot> = {
  C: { string: 1, fret: 3 },
  D: { string: 2, fret: 0 },
  E: { string: 2, fret: 2 },
  F: { string: 2, fret: 3 },
  G: { string: 3, fret: 0 },
  A: { string: 3, fret: 2 },
  B: { string: 4, fret: 0 },
};

/** Do = C … Si = B, with La = A (the mnemonic's anchor) in accent. Tap a note to hear it. */
export function SoundNoteNames() {
  const t = useT();
  const sound = useNeckSound();
  const [pressed, setPressed] = useState<string | null>(null);
  const notes = Object.keys(NOTE_SPOTS);
  return (
    <figure className="flex flex-col gap-2">
      <div className="mx-auto flex w-full max-w-sm items-stretch gap-1">
        <div className="flex shrink-0 flex-col justify-center pr-1 text-right text-xs leading-7 text-muted" aria-hidden>
          <span>{t("guide.fig.latin")}</span>
          <span>{t("guide.fig.american")}</span>
        </div>
        {notes.map((note) => (
          <button
            key={note}
            onClick={() => {
              setPressed(note);
              void sound.play([[NOTE_SPOTS[note]]]);
            }}
            aria-label={t("guide.fig.sound.playNote", { note: `${formatNote(note, "latin")} (${note})` })}
            className={`relative flex min-w-0 flex-1 flex-col items-center rounded-lg py-1 text-base leading-7 transition duration-[160ms] ease-out hover-fine:bg-line active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-accent ${note === "A" ? "font-semibold text-accent" : ""}`}
          >
            <LoadOutline progress={pressed === note ? sound.progress : null} radius={8} />
            <span>{formatNote(note, "latin")}</span>
            <span>{note}</span>
          </button>
        ))}
      </div>
      <Hint>{t("guide.fig.sound.notesHint")}</Hint>
    </figure>
  );
}

const WALK_BPM = 120;
const ALL_FRETS = Array.from({ length: 13 }, (_, f) => f);

/**
 * One string (the 6th), frets 0-12. The natural notes sit on it as outlined
 * dots, so the gaps show: a fret between most of them, none between Mi-Fa
 * and Si-Do. Tap a fret to hear it and see its name; tap a second one and a
 * bracket measures the distance. "Walk up" plays all 13 with a moving dot.
 */
export function SemitoneStrip() {
  const t = useT();
  const { short, both } = useNoteNames();
  const reduced = usePrefersReducedMotion();
  const sound = useNeckSound();
  const [pressed, setPressed] = useState<"neck" | "walk" | null>(null);
  const [taps, setTaps] = useState<number[]>([]);
  const walking = pressed === "walk" && sound.step !== null;
  const cur = walking ? sound.step! : taps.at(-1);
  const prev = !walking && taps.length > 1 ? taps[taps.length - 2] : undefined;
  const pc = (f: number) => spotPc({ string: 0, fret: f });

  const tap = (s: Spot) => {
    setPressed("neck");
    setTaps((p) => [...p.slice(-1), s.fret]);
    void sound.play([[s]]);
  };
  const walk = () => {
    if (walking) return sound.stop();
    setPressed("walk");
    void sound.play(
      ALL_FRETS.map((f) => [{ string: 0, fret: f }]),
      WALK_BPM,
    );
  };

  const d = cur !== undefined && prev !== undefined ? Math.abs(cur - prev) : 0;
  const distance =
    d === 1
      ? t("guide.fig.sound.half")
      : d === 2
        ? t("guide.fig.sound.whole")
        : d === 12
          ? t("guide.fig.sound.octave")
          : t("guide.fig.sound.many", { n: String(d) });

  return (
    <figure className="flex flex-col gap-3">
      <Playable progress={pressed === "neck" ? sound.progress : null}>
        <Neck
          label={t("guide.fig.sound.stripAlt")}
          strings={[0]}
          rowHeight={44}
          onSpot={tap}
          spotLabel={(s) => t("guide.fig.sound.fretNote", { fret: String(s.fret), note: both(pc(s.fret)) })}
          mark={(s) =>
            !walking && s.fret === cur
              ? { tone: "accent", label: short(pc(s.fret)) }
              : NATURAL.has(pc(s.fret))
                ? { tone: "soft", label: short(pc(s.fret)) }
                : null
          }
          overlay={(g) => (
            <>
              {prev !== undefined && cur !== undefined && d > 0 && (
                <path
                  d={`M${g.x(prev)},${g.top + 9} V${g.top + 3} H${g.x(cur)} V${g.top + 9}`}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={1.5}
                  strokeLinejoin="round"
                />
              )}
              {walking && (
                <g
                  pointerEvents="none"
                  style={{
                    transform: `translate(${g.x(cur!)}px, ${g.y(0)}px)`,
                    transition: reduced ? undefined : `transform 220ms ${EASE}`,
                  }}
                >
                  <circle r={10} fill="var(--accent)" />
                  <text y={3.5} fontSize={short(pc(cur!)).length > 3 ? 7.5 : 9.5} fontWeight="bold" textAnchor="middle" style={{ fill: "var(--dot-text)" }}>
                    {short(pc(cur!))}
                  </text>
                </g>
              )}
            </>
          )}
        />
      </Playable>
      <div className="flex min-h-12 flex-col items-center justify-center text-center" aria-live="polite">
        {cur === undefined ? (
          <p className="text-sm text-muted">{t("guide.fig.sound.stripHint")}</p>
        ) : (
          <>
            <p className="text-lg font-semibold">{both(pc(cur))}</p>
            <p className="text-sm text-muted">
              {t("guide.fig.fret", { n: String(cur) })}
              {prev !== undefined && d > 0 && ` · ${short(pc(prev))} → ${short(pc(cur))}: ${distance}`}
            </p>
          </>
        )}
      </div>
      <button onClick={walk} className={`${PILL} self-center`}>
        <LoadOutline progress={pressed === "walk" ? sound.progress : null} radius={8} />
        {walking ? <StopIcon size={18} aria-hidden /> : <PlayIcon size={18} aria-hidden />}
        {walking ? t("guide.fig.sound.stop") : t("guide.fig.sound.walk")}
      </button>
    </figure>
  );
}

/** The 12 notes on a circle, a half step apart: after Si comes Do again. Mi-Fa and Si-Do, the two joins with nothing between, in accent. */
export function NoteCircle() {
  const t = useT();
  const { short } = useNoteNames();
  const notation = useNotation();
  const C = 140;
  const R = 92;
  const at = (i: number, r: number) => {
    const a = ((i * 30 - 90) * Math.PI) / 180;
    return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
  };
  const tight = (i: number) => i === 4 || i === 11; // E->F, B->C
  const names = { e: short(4), f: short(5), b: short(11), c: short(0) };
  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox="0 0 280 280" className="mx-auto w-full max-w-72 text-foreground" role="img" aria-label={t("guide.fig.sound.circleAlt", names)}>
        {Array.from({ length: 12 }, (_, i) => {
          const [x1, y1] = at(i, R);
          const [x2, y2] = at(i + 1, R);
          return (
            <path
              key={`arc${i}`}
              d={`M${x1},${y1} A${R},${R} 0 0 1 ${x2},${y2}`}
              fill="none"
              stroke={tight(i) ? "var(--accent)" : "currentColor"}
              strokeWidth={tight(i) ? 3.5 : 1}
              opacity={tight(i) ? 1 : 0.5}
            />
          );
        })}
        {Array.from({ length: 12 }, (_, i) => {
          const [x, y] = at(i, R);
          const [lx, ly] = at(i, R + 24);
          const natural = NATURAL.has(i);
          const flat = formatNote(noteName(i, FLAT_KEY), notation);
          return (
            <g key={i}>
              <circle cx={x} cy={y} r={natural ? 4.5 : 3} fill={natural ? "currentColor" : "var(--muted)"} />
              {natural ? (
                <text x={lx} y={ly + 5} fontSize={15} fontWeight="bold" textAnchor="middle" style={{ fill: "var(--foreground)" }}>
                  {short(i)}
                </text>
              ) : (
                <text x={lx} y={ly - 2} fontSize={10} textAnchor="middle" style={{ fill: "var(--muted)" }}>
                  {short(i)}
                  <tspan x={lx} dy={11}>
                    {flat}
                  </tspan>
                </text>
              )}
            </g>
          );
        })}
        <text x={C} y={C + 6} fontSize={18} fontWeight="bold" textAnchor="middle" style={{ fill: "var(--foreground)" }}>
          {t("guide.fig.sound.twelve")}
        </text>
      </svg>
      <Hint>{t("guide.fig.sound.circleCaption", names)}</Hint>
    </figure>
  );
}

/** The whole neck, frets 0-12: pick a note (or tap any spot) and every place it lives lights up. */
export function NoteFinder() {
  const t = useT();
  const { short, both } = useNoteNames();
  const sound = useNeckSound();
  const [note, setNote] = useState(4);
  const count = [0, 1, 2, 3, 4, 5].reduce((n, s) => n + ALL_FRETS.filter((f) => spotPc({ string: s, fret: f }) === note).length, 0);
  const tap = (s: Spot) => {
    setNote(spotPc(s));
    void sound.play([[s]]);
  };
  return (
    <figure className="flex flex-col gap-3">
      <div role="group" aria-label={t("guide.fig.sound.pickNote")} className="grid grid-cols-6 gap-1 sm:grid-cols-12">
        {Array.from({ length: 12 }, (_, pc) => (
          <button
            key={pc}
            onClick={() => setNote(pc)}
            aria-pressed={note === pc}
            className={`min-h-11 rounded-lg text-sm transition duration-[160ms] ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-accent ${
              note === pc ? "bg-accent font-semibold text-dot-text" : `hover-fine:bg-line ${NATURAL.has(pc) ? "" : "text-muted"}`
            }`}
          >
            {short(pc)}
          </button>
        ))}
      </div>
      <Playable progress={sound.progress}>
        <Neck
          label={t("guide.fig.sound.finderAlt")}
          onSpot={tap}
          spotLabel={(s) => t("guide.fig.sound.spot", { note: both(spotPc(s)), string: t(STRING_KEYS[s.string]), fret: String(s.fret) })}
          mark={(s) => (spotPc(s) === note ? { tone: "accent", label: short(note) } : null)}
        />
      </Playable>
      <p className="text-center text-sm text-muted" aria-live="polite">
        {t("guide.fig.sound.found", { note: both(note), n: String(count) })}
      </p>
    </figure>
  );
}

// Fret 5 of each string sounds like the next string open; on the 3rd (G) it's fret 4.
const FIFTH_PAIRS = [0, 1, 2, 3, 4].map((s) => ({ string: s, fret: s === 3 ? 4 : 5 }));

/** Frets 0-5: each string's fret 5 (4 on the 3rd) and the next string's open note, the same pitch. Tap one to hear the pair. */
export function FifthFret() {
  const t = useT();
  const { short } = useNoteNames();
  const sound = useNeckSound();
  const [active, setActive] = useState<number | null>(null);
  const pairOf = (s: Spot) =>
    FIFTH_PAIRS.findIndex((p) => (p.string === s.string && p.fret === s.fret) || (s.fret === 0 && p.string + 1 === s.string));
  const tap = (s: Spot) => {
    const i = pairOf(s);
    setActive(i < 0 ? null : i);
    const p = FIFTH_PAIRS[i];
    void sound.play(i < 0 ? [[s]] : [[p], [{ string: p.string + 1, fret: 0 }]]);
  };
  const pair = active === null ? null : FIFTH_PAIRS[active];
  return (
    <figure className="flex flex-col gap-3">
      <Playable progress={sound.progress}>
        <Neck
          label={t("guide.fig.sound.fifthAlt")}
          frets={5}
          onSpot={tap}
          spotLabel={(s) => {
            const i = pairOf(s);
            if (i < 0) return t("guide.fig.sound.spot", { note: short(spotPc(s)), string: t(STRING_KEYS[s.string]), fret: String(s.fret) });
            const p = FIFTH_PAIRS[i];
            return t("guide.fig.sound.fifthPair", { string: t(STRING_KEYS[p.string]), fret: String(p.fret), next: t(STRING_KEYS[p.string + 1]) });
          }}
          mark={(s) => {
            const i = pairOf(s);
            if (i < 0) return null;
            return { tone: s.fret > 0 || i === active ? "accent" : "soft", label: short(spotPc(s)) };
          }}
          overlay={(g) =>
            FIFTH_PAIRS.map((p, i) => {
              const [x1, y1, x2, y2] = [g.x(p.fret), g.y(p.string), g.x(0), g.y(p.string + 1)];
              const len = Math.hypot(x2 - x1, y2 - y1);
              const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len];
              const r = 12;
              return (
                <line
                  key={i}
                  pointerEvents="none"
                  x1={x1 + ux * r}
                  y1={y1 + uy * r}
                  x2={x2 - ux * r}
                  y2={y2 - uy * r}
                  stroke={i === active ? "var(--accent)" : "var(--muted)"}
                  strokeWidth={i === active ? 1.5 : 1}
                  strokeDasharray={i === active ? undefined : "3 3"}
                />
              );
            })
          }
        />
      </Playable>
      <p className="text-center text-sm text-muted" aria-live="polite">
        {pair
          ? t("guide.fig.sound.fifthSame", {
              string: t(STRING_KEYS[pair.string]),
              fret: String(pair.fret),
              next: t(STRING_KEYS[pair.string + 1]),
              note: short(spotPc(pair)),
            })
          : t("guide.fig.sound.fifthHint")}
      </p>
    </figure>
  );
}
