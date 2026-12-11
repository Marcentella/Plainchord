"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRightIcon, PlayIcon } from "@phosphor-icons/react";
import LoadOutline from "@/components/LoadOutline";
import { FRETBOARD, FretboardGrid, fretY } from "@/components/Fretboard";
import { findChord, type Chord } from "@/lib/chords";
import { role, rootPc, scaleOnString, spell, stringPcs } from "@/lib/chordTheory";
import { formatChord, formatNote } from "@/lib/notation";
import { CHORDS_BPM } from "@/lib/strum";
import { useChordSound } from "@/lib/useChordSound";
import { useNotation } from "@/lib/useNotation";
import { useT } from "@/i18n/LocaleProvider";
import type { TKey } from "@/i18n/t";

// The guide's theory figures for section 3 (escala-mayor, que-es-un-acorde,
// mayor-y-menor, acordes-con-apellido). The music itself (scale frets, which
// note each string plays) is lib/chordTheory.ts; this file only draws it and
// plays it on the site's guitar (lib/useChordSound.ts).

/** The open-chord keys a beginner meets first, same as /acordes's key section. */
const ROOTS = ["C", "G", "D", "A", "E"];
const STRING_KEYS = [6, 5, 4, 3, 2, 1].map((n) => `guide.fig.string${n}` as TKey);

/** One fretted string as a chord, so useChordSound plays a single note. */
function single(string: number, fret: number): Chord {
  return { name: "", frets: [0, 1, 2, 3, 4, 5].map((s) => (s === string ? fret : -1)), fingers: [0, 0, 0, 0, 0, 0] };
}

/**
 * Plays chords (or single notes) a beat apart and says which one is sounding,
 * so a figure can light it: `step` is its index, null when nothing plays.
 */
function useSequence() {
  const sound = useChordSound();
  const [step, setStep] = useState<number | null>(null);
  const timers = useRef<number[]>([]);
  const clear = () => timers.current.forEach((id) => clearTimeout(id));
  useEffect(() => {
    const ids = timers;
    return () => ids.current.forEach((id) => clearTimeout(id));
  }, []);
  async function run(chords: Chord[]) {
    clear();
    setStep(null);
    if (!(await sound.prepare(chords))) return;
    const lead = sound.start() * 1000;
    const beat = 60000 / CHORDS_BPM;
    timers.current = chords.map((_, i) => window.setTimeout(() => setStep(i), lead + i * beat));
    timers.current.push(window.setTimeout(() => setStep(null), lead + (chords.length + 0.5) * beat));
  }
  return { run, step, progress: sound.progress };
}

const pill = (active: boolean) =>
  `min-h-11 min-w-11 rounded-lg border px-3 text-base font-medium transition duration-[160ms] ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-accent ${
    active ? "border-accent bg-accent text-dot-text" : "border-line hover-fine:border-accent"
  }`;

function Pills({ label, options, value, onChange }: { label: string; options: { id: string; text: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap justify-center gap-2">
      {options.map((o) => (
        <button key={o.id} onClick={() => onChange(o.id)} aria-pressed={o.id === value} className={pill(o.id === value)}>
          {o.text}
        </button>
      ))}
    </div>
  );
}

function PlayButton({ onClick, progress, children }: { onClick: () => void; progress: number | null; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-busy={progress !== null}
      className="relative flex min-h-11 items-center gap-2 self-center rounded-lg border border-line px-4 text-sm font-medium transition duration-[160ms] ease-out active:scale-[0.97] hover-fine:border-accent focus-visible:outline-2 focus-visible:outline-accent"
    >
      <LoadOutline progress={progress} radius={8} />
      <PlayIcon size={18} aria-hidden />
      {children}
    </button>
  );
}

function Caption({ children }: { children: React.ReactNode }) {
  return <figcaption className="text-center text-sm text-muted">{children}</figcaption>;
}

type Tone = "accent" | "solid" | "outline";
const DOT_FILL: Record<Tone, string> = { accent: "var(--accent)", solid: "var(--foreground)", outline: "var(--background)" };
const DOT_TEXT: Record<Tone, string> = { accent: "var(--dot-text)", solid: "var(--background)", outline: "var(--foreground)" };
// Moves and fades only (transform/opacity); instant with reduced motion.
const MOVE = "transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none";

/**
 * A chord diagram where each sounding string carries a label in its dot (the
 * note's place in the chord: 1, 3, 5…) instead of a finger number, and the
 * note's name under the string. Open strings get their dot above the nut, so
 * every note that sounds is a circle. Dots are keyed by string and placed by
 * transform, so a dot whose fret changes slides there (Mayor y menor).
 * Always drawn from the nut: every chord these figures use fits frets 1-4.
 */
function NotesDiagram({
  frets,
  dots,
  names,
  label,
  width = 170,
  dim = false,
}: {
  frets: number[];
  dots: ({ text: string; tone: Tone; dim?: boolean } | null)[];
  names: string[];
  label: string;
  width?: number;
  dim?: boolean;
}) {
  const { W, H, NUT_Y, STRING_X, DOT_R, FRETS, FRET_H } = FRETBOARD;
  return (
    <svg
      viewBox={`0 0 ${W} ${H - 10}`}
      width={width}
      className={`max-w-full text-foreground ${MOVE}`}
      style={{ opacity: dim ? 0.4 : 1 }}
      role="img"
      aria-label={label}
    >
      <FretboardGrid />
      {frets.map((f, s) => {
        const dot = dots[s];
        if (f < 0 || !dot) {
          return (
            <text key={s} x={STRING_X[s]} y={NUT_Y - 10} textAnchor="middle" fontSize={12} fontWeight="bold" style={{ fill: "var(--muted)" }}>
              x
            </text>
          );
        }
        const y = f === 0 ? NUT_Y - 12 : fretY(f);
        return (
          <g key={s} className={MOVE} style={{ transform: `translate(${STRING_X[s]}px, ${y}px)`, opacity: dot.dim ? 0.3 : 1 }}>
            <circle r={DOT_R + 0.5} style={{ fill: DOT_FILL[dot.tone] }} stroke={dot.tone === "outline" ? "currentColor" : "none"} strokeWidth={1.25} />
            <text y={3.5} textAnchor="middle" fontSize={9.5} fontWeight="bold" style={{ fill: DOT_TEXT[dot.tone] }}>
              {dot.text}
            </text>
          </g>
        );
      })}
      {names.map((name, s) => (
        <text
          key={s}
          x={STRING_X[s]}
          y={NUT_Y + FRETS * FRET_H + 16}
          textAnchor="middle"
          fontSize={name.length > 3 ? 7.5 : 9}
          fontWeight={dots[s]?.tone === "accent" ? "bold" : undefined}
          style={{ fill: dots[s]?.tone === "accent" ? "var(--accent)" : "var(--muted)" }}
        >
          {name}
        </text>
      ))}
    </svg>
  );
}

/** The figure's reading of a chord: per string its note (pitch class), its role label, and its name in the reader's notation. */
function useChordNotes() {
  const notation = useNotation();
  return (chord: Chord, root: number) => {
    const pcs = stringPcs(chord.frets);
    const ninth = chord.name.includes("add9");
    return pcs.map((pc) =>
      pc === null ? null : { pc, role: role(pc, root, ninth), name: formatNote(spell(pc, root), notation) },
    );
  };
}

// ---------------------------------------------------------------------------
// escala-mayor (and que-es-un-acorde, with `triad`)

/**
 * The major scale's eight notes along one string, spaced by the frets
 * between them: arcs over each step marked whole (2 frets) or half (1 fret),
 * fret numbers under each note. Pick the starting note; Listen walks up it
 * with the sounding note lit. `triad` (Qué es un acorde) drops the step arcs
 * and lights the 1st, 3rd and 5th instead, joined by "skip one" arcs.
 */
export function ScaleString({ triad = false }: { triad?: boolean }) {
  const t = useT();
  const notation = useNotation();
  const [key, setKey] = useState("C");
  const seq = useSequence();
  const tonic = rootPc(key);
  const { string, frets } = scaleOnString(tonic);
  const names = frets.map((f) => formatNote(spell((tonic + f - frets[0]) % 12, tonic), notation));

  const PAD = 22;
  const FW = (360 - PAD * 2) / 12;
  const STR_Y = 50;
  const x = (f: number) => PAD + (f - frets[0]) * FW;
  const chordTone = (i: number) => i === 0 || i === 2 || i === 4 || i === 7;
  const height = triad ? 120 : 102;

  return (
    <figure className="flex flex-col gap-3">
      <Pills
        label={t("guide.fig.chords.pickKey")}
        options={ROOTS.map((r) => ({ id: r, text: formatNote(r, notation) }))}
        value={key}
        onChange={setKey}
      />
      <svg
        viewBox={`0 0 360 ${height}`}
        className="w-full text-foreground"
        role="img"
        aria-label={t("guide.fig.chords.scaleAlt", {
          key: formatNote(key, notation),
          string: t(STRING_KEYS[string]),
          frets: frets.join(", "),
          notes: names.join(", "),
        })}
      >
        <line x1={2} y1={STR_Y} x2={358} y2={STR_Y} stroke="currentColor" strokeWidth={string === 0 ? 2.4 : 2} />
        {/* fret wires between the notes; the nut when the scale starts open */}
        {Array.from({ length: 13 }, (_, i) => frets[0] + i - 1)
          .filter((f) => f >= 0)
          .map((f) => (
            <line
              key={f}
              x1={x(f) + FW / 2}
              y1={STR_Y - 9}
              x2={x(f) + FW / 2}
              y2={STR_Y + 9}
              stroke="currentColor"
              strokeWidth={f === 0 ? 3.5 : 1}
              opacity={f === 0 ? 1 : 0.45}
            />
          ))}
        {triad
          ? [0, 2].map((i) => {
              const x1 = x(frets[i]);
              const x2 = x(frets[i + 2]);
              return (
                <path
                  key={i}
                  d={`M${x1},${STR_Y - 15} Q${(x1 + x2) / 2},${STR_Y - 44} ${x2},${STR_Y - 15}`}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={1.25}
                />
              );
            })
          : frets.slice(1).map((f, i) => {
              const x1 = x(frets[i]);
              const x2 = x(f);
              const half = f - frets[i] === 1;
              const peak = half ? 30 : 38;
              return (
                <g key={i}>
                  <path
                    d={`M${x1 + 4},${STR_Y - 14} Q${(x1 + x2) / 2},${STR_Y - peak} ${x2 - 4},${STR_Y - 14}`}
                    fill="none"
                    stroke={half ? "currentColor" : "var(--muted)"}
                    strokeWidth={half ? 1.5 : 1}
                  />
                  <text
                    x={(x1 + x2) / 2}
                    y={STR_Y - peak / 2 - 12}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={half ? "bold" : undefined}
                    style={{ fill: half ? "var(--foreground)" : "var(--muted)" }}
                  >
                    {t(half ? "guide.fig.chords.half" : "guide.fig.chords.whole")}
                  </text>
                </g>
              );
            })}
        {frets.map((f, i) => {
          const lit = seq.step === i;
          const tone: Tone = lit || (triad && chordTone(i)) ? "accent" : triad ? "outline" : "solid";
          return (
            <g key={i}>
              <g className={MOVE} style={{ transform: `translate(${x(f)}px, ${STR_Y}px) scale(${lit ? 1.3 : 1})` }}>
                <circle r={8} style={{ fill: DOT_FILL[tone] }} stroke={tone === "outline" ? "currentColor" : "none"} strokeWidth={1.25} />
              </g>
              {/* The name sits under the string, not inside the dot: at phone
                  width a dot's worth of text (Sol#) came out around 6px. */}
              <text
                x={x(f)}
                y={STR_Y + 28}
                textAnchor="middle"
                fontSize={13}
                fontWeight="bold"
                style={{ fill: lit || (triad && chordTone(i)) ? "var(--accent)" : "var(--foreground)" }}
              >
                {names[i]}
              </text>
              <text x={x(f)} y={STR_Y + 43} textAnchor="middle" fontSize={10} style={{ fill: "var(--muted)" }}>
                {f}
              </text>
              {triad && (
                <text
                  x={x(f)}
                  y={STR_Y + 62}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={chordTone(i) ? "bold" : undefined}
                  style={{ fill: chordTone(i) ? "var(--accent)" : "var(--muted)" }}
                >
                  {i === 7 ? 1 : i + 1}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <Caption>{t(triad ? "guide.fig.chords.triadCaption" : "guide.fig.chords.scaleCaption")}</Caption>
      <PlayButton onClick={() => void seq.run(frets.map((f) => single(string, f)))} progress={seq.progress}>
        {t("guide.fig.chords.play")}
      </PlayButton>
    </figure>
  );
}

// ---------------------------------------------------------------------------
// que-es-un-acorde

const ROLE_TONE: Record<string, Tone> = { "1": "accent", "3": "solid", "5": "outline" };
const ROLE_WORD: [string, TKey][] = [
  ["1", "guide.fig.chords.root"],
  ["3", "guide.fig.chords.third"],
  ["5", "guide.fig.chords.fifth"],
];

/**
 * An open chord with every string labelled by the note it plays and its
 * role (1 names the chord, 3, 5), so the six strings read as three notes
 * repeated. Listen plays the three one by one (each from its lowest string),
 * lighting that role's dots, then the whole chord.
 */
export function ChordTones() {
  const t = useT();
  const notation = useNotation();
  const notesOf = useChordNotes();
  const [name, setName] = useState("C");
  const seq = useSequence();
  const chord = findChord(name)!;
  const notes = notesOf(chord, rootPc(name));
  const playingRole = seq.step === null || seq.step === 3 ? null : ROLE_WORD[seq.step][0];
  const lowest = (r: string) => notes.findIndex((n) => n?.role === r);

  return (
    <figure className="flex flex-col gap-3">
      <Pills
        label={t("guide.fig.chords.pickChord")}
        options={ROOTS.map((r) => ({ id: r, text: formatChord(r, notation) }))}
        value={name}
        onChange={setName}
      />
      <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
        <NotesDiagram
          frets={chord.frets}
          dots={notes.map((n) => n && { text: n.role, tone: ROLE_TONE[n.role], dim: playingRole !== null && n.role !== playingRole })}
          names={notes.map((n) => n?.name ?? "")}
          label={t("guide.fig.chords.diagramAlt", {
            chord: formatChord(name, notation),
            notes: notes.map((n) => (n ? `${n.name} (${n.role})` : t("guide.fig.chords.muted"))).join(", "),
          })}
        />
        <ul className="flex flex-col gap-2 text-sm">
          {ROLE_WORD.map(([r, word]) => (
            <li key={r} className={`flex items-center gap-2 ${MOVE}`} style={{ opacity: playingRole && playingRole !== r ? 0.4 : 1 }}>
              <svg viewBox="-10 -10 20 20" width={22} aria-hidden className="shrink-0 text-foreground">
                <circle r={8.5} style={{ fill: DOT_FILL[ROLE_TONE[r]] }} stroke={ROLE_TONE[r] === "outline" ? "currentColor" : "none"} strokeWidth={1.25} />
                <text y={3.5} textAnchor="middle" fontSize={10} fontWeight="bold" style={{ fill: DOT_TEXT[ROLE_TONE[r]] }}>
                  {r}
                </text>
              </svg>
              <span>
                <span className="font-semibold">{notes[lowest(r)]?.name}</span> <span className="text-muted">· {t(word)}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <Caption>{t("guide.fig.chords.openCaption")}</Caption>
      <PlayButton
        onClick={() => void seq.run([...["1", "3", "5"].map((r) => single(lowest(r), chord.frets[lowest(r)])), chord])}
        progress={seq.progress}
      >
        {t("guide.fig.chords.playTones")}
      </PlayButton>
    </figure>
  );
}

// ---------------------------------------------------------------------------
// mayor-y-menor

/**
 * E, A or D, major or minor: the third (accent) slides one fret toward the
 * nut and everything else stays put. Each toggle press plays the chord it
 * shows, so major and minor can be compared back to back.
 */
export function MajorMinor() {
  const t = useT();
  const notation = useNotation();
  const notesOf = useChordNotes();
  const [root, setRoot] = useState("E");
  const [minor, setMinor] = useState(false);
  const [pressed, setPressed] = useState(false);
  const seq = useSequence();
  const name = root + (minor ? "m" : "");
  const chord = findChord(name)!;
  const notes = notesOf(chord, rootPc(root));
  const shown = formatChord(name, notation);

  return (
    <figure className="flex flex-col items-center gap-3">
      <Pills
        label={t("guide.fig.chords.pickChord")}
        options={["E", "A", "D"].map((r) => ({ id: r, text: formatChord(r, notation) }))}
        value={root}
        onChange={setRoot}
      />
      <p className="text-lg font-semibold" aria-live="polite">
        {shown}
      </p>
      <NotesDiagram
        frets={chord.frets}
        dots={notes.map((n) => n && { text: n.role, tone: n.role === "3" ? "accent" : "outline" })}
        names={notes.map((n) => n?.name ?? "")}
        label={t("guide.fig.chords.diagramAlt", {
          chord: shown,
          notes: notes.map((n) => (n ? `${n.name} (${n.role})` : t("guide.fig.chords.muted"))).join(", "),
        })}
      />
      <div role="group" aria-label={t("guide.fig.chords.modeGroup")} className="flex gap-2">
        {[false, true].map((m) => (
          <button
            key={String(m)}
            onClick={() => {
              setMinor(m);
              setPressed(m);
              void seq.run([findChord(root + (m ? "m" : ""))!]);
            }}
            aria-pressed={m === minor}
            className={`relative px-4 ${pill(m === minor)}`}
          >
            <LoadOutline progress={pressed === m ? seq.progress : null} radius={8} />
            {t(m ? "guide.fig.chords.minor" : "guide.fig.chords.major")}
          </button>
        ))}
      </div>
    </figure>
  );
}

// ---------------------------------------------------------------------------
// acordes-con-apellido

const SUFFIXES = ["m", "7", "maj7", "m7", "sus2", "sus4", "add9"];
/** m7 is the minor chord plus one note; every other suffix starts from the major. */
const fromOf = (root: string, suffix: string) => root + (suffix === "m7" ? "m" : "");

/**
 * A plain chord next to the same chord with a suffix, built only from the
 * chord library's shapes. The string that changes is lit, its dot carrying
 * the note's new role (7, 9, 4…), and a line says what the suffix did: adds
 * a note, or swaps the third for another (sus, m). Listen plays both.
 */
export function ChordSuffix() {
  const t = useT();
  const notation = useNotation();
  const notesOf = useChordNotes();
  const [root, setRoot] = useState("A");
  const available = SUFFIXES.filter((s) => findChord(root + s) && findChord(fromOf(root, s)));
  const [picked, setPicked] = useState("7");
  const suffix = available.includes(picked) ? picked : available[0];
  const seq = useSequence();

  const from = findChord(fromOf(root, suffix))!;
  const to = findChord(root + suffix)!;
  const pc = rootPc(root);
  const fromNotes = notesOf(from, pc);
  const toNotes = notesOf(to, pc);
  const changed = to.frets.map((f, s) => f !== from.frets[s]);
  const fromPcs = new Set(fromNotes.map((n) => n?.pc));
  const toPcs = new Set(toNotes.map((n) => n?.pc));
  const added = toNotes.find((n) => n && !fromPcs.has(n.pc));
  // Only a third that disappears counts as swapped (sus, m); some 7 shapes drop the fifth to fit.
  const lostThird = fromNotes.find((n) => n && n.role === "3" && !toPcs.has(n.pc));
  const fromName = formatChord(from.name, notation);
  const toName = formatChord(to.name, notation);

  const diagram = (chord: Chord, notes: typeof toNotes, lit: boolean[], dim: boolean) => (
    <div className="flex flex-col items-center gap-1">
      <NotesDiagram
        frets={chord.frets}
        dots={notes.map((n, s) => n && { text: n.role, tone: lit[s] ? "accent" : "outline" })}
        names={notes.map((n) => n?.name ?? "")}
        label={t("guide.fig.chords.diagramAlt", {
          chord: formatChord(chord.name, notation),
          notes: notes.map((n) => (n ? `${n.name} (${n.role})` : t("guide.fig.chords.muted"))).join(", "),
        })}
        width={124}
        dim={dim}
      />
      <span className="text-base font-semibold">{formatChord(chord.name, notation)}</span>
    </div>
  );

  return (
    <figure className="flex flex-col gap-3">
      <Pills
        label={t("guide.fig.chords.pickChord")}
        options={ROOTS.map((r) => ({ id: r, text: formatChord(r, notation) }))}
        value={root}
        onChange={setRoot}
      />
      <Pills
        label={t("guide.fig.chords.suffixGroup")}
        options={available.map((s) => ({ id: s, text: formatChord(root + s, notation) }))}
        value={suffix}
        onChange={setPicked}
      />
      <div className="flex items-end justify-center gap-2 sm:gap-8">
        {diagram(from, fromNotes, [false, false, false, false, false, false], seq.step === 1)}
        <ArrowRightIcon size={20} className="mb-20 shrink-0 text-muted" aria-hidden />
        {diagram(to, toNotes, changed, seq.step === 0)}
      </div>
      <p className="text-center text-sm font-medium" aria-live="polite">
        {lostThird && added
          ? t("guide.fig.chords.swapped", { from: lostThird.name, to: added.name })
          : added
            ? t("guide.fig.chords.added", { note: added.name })
            : null}
      </p>
      <PlayButton onClick={() => void seq.run([from, to])} progress={seq.progress}>
        {t("guide.fig.chords.playCompare", { a: fromName, b: toName })}
      </PlayButton>
    </figure>
  );
}
