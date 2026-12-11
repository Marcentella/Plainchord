"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, PlayIcon, RepeatIcon, StopIcon } from "@phosphor-icons/react";
import ChordDiagram from "@/components/ChordDiagram";
import ChordNotFound from "@/components/ChordNotFound";
import LoadOutline from "@/components/LoadOutline";
import TransitionBadge from "@/components/TransitionBadge";
import { PROGRESSION_STORAGE_KEY, findChord, type Chord } from "@/lib/chords";
import { NUMERALS, SHAPES, keyView, noteName, parse, type HarmonicFunction } from "@/lib/keys";
import { formatChord } from "@/lib/notation";
import { CHORDS_BPM } from "@/lib/strum";
import { transitionDifficulty } from "@/lib/transitionDifficulty";
import { shapeChords, transposeChord, withCapo } from "@/lib/transpose";
import { useChordSound } from "@/lib/useChordSound";
import { useNotation } from "@/lib/useNotation";
import { useT } from "@/i18n/LocaleProvider";
import { useLocale } from "@/i18n/useLocale";
import { href } from "@/i18n/routes";
import type { TKey } from "@/i18n/t";

// The guide's section 5 figures (tonalidad, progresiones, capo): one key's
// chords, a shape walked through a key, a capo sliding up the neck.

/** The open-chord keys a beginner meets first, G first like the article. */
const KEYS = [7, 0, 2, 9, 4];
const FUNCTION_WORD: Record<HarmonicFunction, TKey> = { T: "keys.fnT", S: "keys.fnS", D: "keys.fnD" };
const BEAT_MS = (60 / CHORDS_BPM) * 1000;

const PILL = "min-h-11 min-w-12 rounded-lg border px-4 text-base font-medium transition active:scale-[0.97] duration-[160ms] ease-out focus-visible:outline-2 focus-visible:outline-accent";
const pill = (on: boolean) => `${PILL} ${on ? "border-accent bg-accent text-dot-text" : "border-line hover-fine:border-accent"}`;

function useChordName() {
  const notation = useNotation();
  return (n: string) => formatChord(n, notation);
}

/**
 * Chords on the site's guitar, with which one is sounding right now so a
 * figure can light it: `playing.index` follows the audio (null while the
 * guitar downloads). `id` names the button that started it, for its
 * LoadOutline and its stop state. Looping restarts the same chords every
 * chords.length beats until stop().
 */
function useChordSequence() {
  const sound = useChordSound();
  const [playing, setPlaying] = useState<{ id: string; index: number | null } | null>(null);
  const [pressed, setPressed] = useState<string | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // Bumped by every play/stop, so a play still waiting on the download
  // doesn't start after something newer took over.
  const run = useRef(0);
  const clear = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  useEffect(() => clear, []);

  function stop() {
    run.current++;
    clear();
    sound.stop();
    setPlaying(null);
  }

  async function play(id: string, chords: Chord[], loop = false) {
    const mine = ++run.current;
    clear();
    setPressed(id);
    setPlaying({ id, index: null });
    if (!(await sound.prepare(chords)) || mine !== run.current) {
      if (mine === run.current) setPlaying(null);
      return;
    }
    const cycle = () => {
      timers.current = [];
      // ponytail: timers follow the audio's measured start latency, not its clock; drift is a few ms per loop.
      const lead = sound.start() * 1000;
      chords.forEach((_, i) => timers.current.push(setTimeout(() => setPlaying({ id, index: i }), lead + i * BEAT_MS)));
      const end = chords.length * BEAT_MS;
      timers.current.push(loop ? setTimeout(cycle, end) : setTimeout(() => setPlaying(null), lead + end + BEAT_MS));
    };
    cycle();
  }

  return {
    play,
    stop,
    playing,
    /** Which chord `id` is sounding, or null. */
    at: (id: string) => (playing?.id === id ? playing.index : null),
    progressFor: (id: string) => (pressed === id ? sound.progress : null),
  };
}

function KeyPicker({ tonic, onPick }: { tonic: number; onPick: (tonic: number) => void }) {
  const t = useT();
  const name = useChordName();
  return (
    <div role="group" aria-label={t("keys.group")} className="flex flex-wrap justify-center gap-2">
      {KEYS.map((k) => (
        <button key={k} onClick={() => onPick(k)} aria-pressed={k === tonic} className={pill(k === tonic)}>
          {name(noteName(k))}
        </button>
      ))}
    </div>
  );
}

/** Play/stop with the download drawn on its outline. */
function PlayButton({
  on,
  progress,
  onClick,
  icon,
  children,
}: {
  on: boolean;
  progress: number | null;
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <button
      onClick={onClick}
      aria-busy={progress !== null}
      className={`relative flex min-h-11 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition active:scale-[0.97] duration-[160ms] ease-out focus-visible:outline-2 focus-visible:outline-accent ${
        on ? "border-accent text-accent" : "border-line hover-fine:border-accent"
      }`}
    >
      <LoadOutline progress={progress} radius={8} />
      {on ? <StopIcon size={18} aria-hidden /> : icon}
      {on ? t("guide.fig.harmony.stop") : children}
    </button>
  );
}

/** I, IV, V, back to I: the "vuelta a casa" the article plays. */
const HOME_RUN = [0, 3, 4, 0];

/**
 * A major key's six chords as /acordes's key section shows them (what each
 * does, its numeral, its diagram), in five keys. Tap a card to hear it; the
 * button plays I–IV–V–I with each card lighting as it sounds.
 */
export function HarmonyKey({ keyName }: { keyName: string }) {
  const t = useT();
  const name = useChordName();
  const seq = useChordSequence();
  const [tonic, setTonic] = useState(() => parse(keyName)?.pc ?? 7);
  const view = keyView(tonic, false);
  const chords = view.chords.map((n) => findChord(n));
  const homeAt = seq.at("home");
  const lit = homeAt !== null ? HOME_RUN[homeAt] : view.chords.findIndex((_, d) => seq.at(`card-${d}`) !== null);
  const home = HOME_RUN.map((d) => chords[d]);

  return (
    <figure className="flex flex-col gap-5">
      <KeyPicker
        tonic={tonic}
        onPick={(k) => {
          seq.stop();
          setTonic(k);
        }}
      />
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {view.chords.map((n, d) => {
          const chord = chords[d];
          return (
            <button
              key={n}
              disabled={!chord}
              onClick={() => chord && seq.play(`card-${d}`, [chord])}
              aria-label={t("keys.listen", { name: name(n) })}
              className={`relative flex flex-col items-center gap-1.5 rounded-lg border p-1.5 pt-2.5 transition duration-[160ms] ease-out active:enabled:scale-[0.97] focus-visible:outline-2 focus-visible:outline-accent ${
                lit === d ? "border-accent" : "border-line hover-fine:enabled:border-accent"
              }`}
            >
              <LoadOutline progress={seq.progressFor(`card-${d}`)} radius={8} />
              <span className="flex flex-col items-center text-sm font-medium leading-tight">
                {t(FUNCTION_WORD[view.functions[d]])}
                <span className="font-mono text-xs font-normal text-muted">{view.numerals[d]}</span>
              </span>
              {chord ? <ChordDiagram chord={chord} size={84} /> : <span className="py-6 text-sm">{name(n)}</span>}
            </button>
          );
        })}
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <PlayButton
          on={seq.playing?.id === "home"}
          progress={seq.progressFor("home")}
          onClick={() => (seq.playing?.id === "home" ? seq.stop() : home.every(Boolean) && seq.play("home", home as Chord[]))}
          icon={<PlayIcon size={18} aria-hidden />}
        >
          {t("guide.fig.harmony.homeRun")}
        </PlayButton>
        <p className="text-sm text-muted">
          {HOME_RUN.map((d) => name(view.chords[d])).join(" – ")}
          <span className="font-mono text-xs"> · {HOME_RUN.map((d) => NUMERALS[d]).join("–")}</span>
        </p>
      </div>
    </figure>
  );
}

/**
 * A classic shape (lib/keys SHAPES) in one of five keys: its diagrams in
 * order, the changes' difficulty (the last one loops back to the first),
 * played once or looping with the sounding chord lit, and a link that opens
 * /acordes with it typed (the library restores its progression from
 * localStorage, the same hand-off the landing page uses).
 */
export function HarmonyProgressions() {
  const t = useT();
  const name = useChordName();
  const locale = useLocale();
  const seq = useChordSequence();
  const [shapeIndex, setShapeIndex] = useState(0);
  const [tonic, setTonic] = useState(7);
  const shape = SHAPES[shapeIndex];
  const names = shapeChords(shape, tonic);
  const chords = names.map((n) => findChord(n));
  const complete = chords.every(Boolean);
  const lit = seq.at("once") ?? seq.at("loop");
  const toggle = (id: "once" | "loop") =>
    seq.playing?.id === id ? seq.stop() : complete && seq.play(id, chords as Chord[], id === "loop");

  return (
    <figure className="flex flex-col gap-5">
      <div role="group" aria-label={t("guide.fig.harmony.shapeGroup")} className="flex flex-wrap justify-center gap-2">
        {SHAPES.map((s, i) => (
          <button
            key={i}
            onClick={() => {
              seq.stop();
              setShapeIndex(i);
            }}
            aria-pressed={i === shapeIndex}
            className={`${pill(i === shapeIndex)} font-mono text-sm`}
          >
            {s.map((d) => NUMERALS[d]).join("–")}
          </button>
        ))}
      </div>
      <KeyPicker
        tonic={tonic}
        onPick={(k) => {
          seq.stop();
          setTonic(k);
        }}
      />
      <ol className="grid grid-cols-2 justify-items-center gap-2 sm:grid-cols-4">
        {names.map((n, i) => {
          const chord = chords[i];
          return (
            <li
              key={`${i}-${n}`}
              aria-current={lit === i || undefined}
              className={`flex w-full flex-col items-center gap-1 rounded-lg border p-1.5 transition-colors duration-[160ms] ease-out ${
                lit === i ? "border-accent" : "border-transparent"
              }`}
            >
              {chord ? <ChordDiagram chord={chord} size={84} /> : <ChordNotFound name={name(n)} />}
              <span className="font-mono text-xs text-muted">{NUMERALS[shape[i]]}</span>
            </li>
          );
        })}
      </ol>
      {/* The changes, as /acordes rates them, round the loop back to the start. */}
      <p className="flex flex-wrap items-center justify-center gap-x-1 gap-y-2 text-base font-medium">
        {names.map((n, i) => {
          const from = chords[i];
          const to = chords[(i + 1) % chords.length];
          return (
            <Fragment key={i}>
              <span>{name(n)}</span>
              {from && to && (
                <span className="w-12">
                  <TransitionBadge difficulty={transitionDifficulty(from, to)} />
                </span>
              )}
            </Fragment>
          );
        })}
        <span className="text-muted">{name(names[0])}</span>
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <PlayButton on={seq.playing?.id === "once"} progress={seq.progressFor("once")} onClick={() => toggle("once")} icon={<PlayIcon size={18} aria-hidden />}>
          {t("guide.fig.harmony.once")}
        </PlayButton>
        <PlayButton on={seq.playing?.id === "loop"} progress={seq.progressFor("loop")} onClick={() => toggle("loop")} icon={<RepeatIcon size={18} aria-hidden />}>
          {t("guide.fig.harmony.loop")}
        </PlayButton>
      </div>
      <Link
        href={href("chords", locale)}
        onClick={() => {
          try {
            localStorage.setItem(PROGRESSION_STORAGE_KEY, names.join(" - "));
          } catch {
            // Storage blocked (private mode): the library just opens with its own.
          }
        }}
        className="flex w-fit items-center gap-1.5 self-center text-sm font-medium text-accent transition hover-fine:underline active:scale-[0.97] duration-[160ms] ease-out"
      >
        {t("guide.fig.harmony.practice", { chords: names.map(name).join(" – ") })}
        <ArrowRightIcon size={16} aria-hidden />
      </Link>
    </figure>
  );
}

// The capo figure's neck: lying down as you see it while playing (6th
// string on top, nut on the left), ten frets, fret spaces SPACE wide.
const NUT_X = 26;
const SPACE = 32;
const TOP = 22;
const GAP = 12;
const FRETS = 10;
const wireX = (n: number) => NUT_X + n * SPACE;
const stringY = (i: number) => TOP + i * GAP; // 0 = 6th string, on top
const CAPO_SHAPES = ["G", "C", "D", "A", "E", "Em", "Am"];
const MAX_CAPO = 7;

/**
 * A capo sliding up the neck over one open-chord shape: the bar and the
 * fingers glide together, and the name the chord sounds as changes while
 * the shape you finger stays the same.
 */
export function HarmonyCapo() {
  const t = useT();
  const name = useChordName();
  const seq = useChordSequence();
  const [shapeName, setShapeName] = useState("G");
  const [capo, setCapo] = useState(2);
  const shape = findChord(shapeName);
  if (!shape) return null;
  const sounds = transposeChord(shapeName, capo) ?? shapeName;
  const bottom = stringY(5);
  const capoText = capo === 0 ? t("guide.fig.harmony.noCapo") : t("guide.fig.harmony.capoAt", { n: String(capo) });

  return (
    <figure className="flex flex-col gap-4">
      <div role="group" aria-label={t("guide.fig.harmony.shapeGroup")} className="flex flex-wrap justify-center gap-2">
        {CAPO_SHAPES.map((s) => (
          <button
            key={s}
            onClick={() => {
              seq.stop();
              setShapeName(s);
            }}
            aria-pressed={s === shapeName}
            className={pill(s === shapeName)}
          >
            {name(s)}
          </button>
        ))}
      </div>

      <svg
        viewBox="0 0 360 112"
        className="w-full text-foreground"
        role="img"
        aria-label={t("guide.fig.harmony.capoAlt", { capo: capoText, shape: name(shapeName), sounds: name(sounds) })}
      >
        {/* inlay dots at 3, 5, 7 and 9, the neck's landmarks */}
        {[3, 5, 7, 9].map((f) => (
          <circle key={f} cx={wireX(f) - SPACE / 2} cy={(stringY(2) + stringY(3)) / 2} r={3} style={{ fill: "var(--line)" }} />
        ))}
        {Array.from({ length: 6 }, (_, i) => (
          <line key={i} x1={NUT_X} y1={stringY(i)} x2={wireX(FRETS) + 6} y2={stringY(i)} stroke="currentColor" strokeWidth={1.6 - i * 0.2} />
        ))}
        <rect x={NUT_X - 4} y={TOP - 3} width={5} height={GAP * 5 + 6} fill="currentColor" />
        {Array.from({ length: FRETS }, (_, f) => (
          <g key={f}>
            <line x1={wireX(f + 1)} y1={TOP - 3} x2={wireX(f + 1)} y2={bottom + 3} stroke="currentColor" strokeWidth={1.5} opacity={0.5} />
            <text
              x={wireX(f + 1) - SPACE / 2}
              y={bottom + 22}
              fontSize={11}
              textAnchor="middle"
              fontWeight={f + 1 === capo ? "bold" : undefined}
              style={{ fill: f + 1 === capo ? "var(--accent)" : "var(--muted)" }}
            >
              {f + 1}
            </text>
          </g>
        ))}
        {/* Capo, open/muted marks and fingers move as one: drawn at capo 0
            and slid capo fret spaces to the right. */}
        <g
          style={{ transform: `translateX(${capo * SPACE}px)` }}
          className="transition-transform duration-[360ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
        >
          <rect
            x={NUT_X - 10}
            y={TOP - 7}
            width={7}
            height={GAP * 5 + 14}
            rx={3}
            fill="var(--accent)"
            className="transition-opacity duration-200 ease-out"
            style={{ opacity: capo > 0 ? 1 : 0 }}
          />
          {shape.frets.map((f, i) =>
            f <= 0 ? (
              <text key={i} x={NUT_X - 17} y={stringY(i) + 3.5} fontSize={10} fontWeight="bold" textAnchor="middle" style={{ fill: "var(--muted)" }}>
                {f === 0 ? "o" : "x"}
              </text>
            ) : (
              <g key={i}>
                <circle cx={wireX(f) - 12} cy={stringY(i)} r={5.5} fill="currentColor" />
                <text x={wireX(f) - 12} y={stringY(i) + 3} fontSize={8} fontWeight="bold" textAnchor="middle" style={{ fill: "var(--background)" }}>
                  {shape.fingers[i]}
                </text>
              </g>
            ),
          )}
        </g>
      </svg>

      <div className="flex flex-col items-center gap-3">
        <p className="flex items-baseline gap-5" aria-live="polite">
          <span className="flex flex-col items-center">
            <span className="text-xs text-muted">{t("guide.fig.harmony.shape")}</span>
            <span className="text-xl font-medium">{name(shapeName)}</span>
          </span>
          <ArrowRightIcon size={16} aria-hidden className="self-center text-muted" />
          <span className="flex flex-col items-center">
            <span className="text-xs text-muted">{t("guide.fig.harmony.sounds")}</span>
            <span className="text-xl font-semibold text-accent">{name(sounds)}</span>
          </span>
        </p>
        <label className="flex w-full max-w-xs flex-col gap-1 text-center text-sm">
          {capoText}
          <input
            type="range"
            min={0}
            max={MAX_CAPO}
            value={capo}
            onChange={(e) => {
              seq.stop();
              setCapo(Number(e.target.value));
            }}
            className="w-full touch-manipulation"
            style={{ accentColor: "var(--accent)" }}
          />
        </label>
        <PlayButton
          on={seq.playing?.id === "capo"}
          progress={seq.progressFor("capo")}
          onClick={() => (seq.playing?.id === "capo" ? seq.stop() : seq.play("capo", [withCapo(shape, capo)]))}
          icon={<PlayIcon size={18} aria-hidden />}
        >
          {t("keys.listen", { name: name(sounds) })}
        </PlayButton>
      </div>
    </figure>
  );
}
