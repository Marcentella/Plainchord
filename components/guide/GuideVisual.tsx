"use client";

import ChordDiagram from "@/components/ChordDiagram";
import TransitionBadge from "@/components/TransitionBadge";
import { findChord } from "@/lib/chords";
import type { GuideVisual as Visual } from "@/lib/guide";
import { transitionDifficulty } from "@/lib/transitionDifficulty";
import { useT } from "@/i18n/LocaleProvider";
import type { TKey } from "@/i18n/t";
import { GuitarParts, Orientation, PickGrip, Posture, TabExample, TuningPeg, XoListen } from "@/components/guide/BasicsFigures";
import { FifthFret, NoteCircle, NoteFinder, SemitoneStrip, SoundFrets, SoundNoteNames, SoundStrings } from "@/components/guide/SoundFigures";
import { ChordSuffix, ChordTones, MajorMinor, ScaleString } from "@/components/guide/ChordsTheory";
import { RhythmCount, RhythmPulse, RhythmStrum } from "@/components/guide/RhythmFigures";
import { HarmonyCapo, HarmonyKey, HarmonyProgressions } from "@/components/guide/HarmonyFigures";

// Every drawing here is line art in currentColor (plus --accent for the one
// thing each figure is about), so it follows theme and palette the same way
// ChordDiagram does. Labels go through t(); article prose lives in
// data/guide.json.

export default function GuideVisual({ visual }: { visual: Visual }) {
  switch (visual.visual) {
    case "guitar-parts":
      return <GuitarParts />;
    case "strings":
      return <SoundStrings octaves={visual.octaves} />;
    case "frets":
      return <SoundFrets />;
    case "note-names":
      return <SoundNoteNames />;
    case "hand":
      return <Hand />;
    case "orientation":
      return <Orientation />;
    case "chord": {
      const chord = findChord(visual.chord);
      return chord ? (
        <div className="flex justify-center">
          <ChordDiagram chord={chord} labels />
        </div>
      ) : null;
    }
    case "tab":
      return <TabExample />;
    case "difficulty":
      return <DifficultyPairs pairs={visual.pairs} />;
    case "key":
      return <HarmonyKey keyName={visual.key} />;
    case "posture":
      return <Posture />;
    case "pick-grip":
      return <PickGrip />;
    case "tuning-peg":
      return <TuningPeg />;
    case "x-o-listen":
      return <XoListen />;
    case "semitone-strip":
      return <SemitoneStrip />;
    case "note-circle":
      return <NoteCircle />;
    case "note-finder":
      return <NoteFinder />;
    case "fifth-fret":
      return <FifthFret />;
    case "scale-string":
      return <ScaleString triad={visual.triad} />;
    case "chord-tones":
      return <ChordTones />;
    case "major-minor":
      return <MajorMinor />;
    case "chord-suffix":
      return <ChordSuffix />;
    case "rhythm-pulse":
      return <RhythmPulse />;
    case "rhythm-count":
      return <RhythmCount />;
    case "rhythm-strum":
      return <RhythmStrum />;
    case "progressions":
      return <HarmonyProgressions />;
    case "capo":
      return <HarmonyCapo />;
  }
}

/**
 * Left hand seen from the back, fingers up: pinky on the left, thumb on the
 * right. Numbers sit in accent dots like a diagram's finger dots, so the
 * hand reads as the key to them.
 */
function Hand() {
  const t = useT();
  // [x center, fingertip y, number]; every finger runs down under the palm.
  const fingers: [number, number, number][] = [
    [64, 70, 4],
    [92, 36, 3],
    [120, 24, 2],
    [148, 38, 1],
  ];
  const W = 25;
  return (
    <figure className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center sm:gap-10">
      <svg viewBox="0 0 230 250" width={200} className="text-foreground" role="img" aria-label={t("guide.fig.handAlt")}>
        <g stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" style={{ fill: "var(--background)" }}>
          {fingers.map(([x, top]) => (
            <rect key={x} x={x - W / 2} y={top} width={W} height={150 - top} rx={W / 2} />
          ))}
          {/* thumb: drawn before the palm, so the palm covers its base */}
          <rect x={141} y={112} width={28} height={100} rx={14} transform="rotate(40 155 212)" />
          <path d="M48,132 C48,124 54,120 62,120 L160,120 C168,120 172,126 172,136 L170,196 C168,222 148,238 112,238 C76,238 52,222 50,196 Z" />
        </g>
        {fingers.map(([x, top, n]) => (
          <g key={n}>
            <circle cx={x} cy={top + 15} r={9.5} fill="var(--accent)" />
            <text x={x} y={top + 19} fontSize={12} fontWeight="bold" textAnchor="middle" style={{ fill: "var(--dot-text)" }}>
              {n}
            </text>
          </g>
        ))}
        <circle cx={211} cy={146} r={9.5} style={{ fill: "var(--background)" }} stroke="var(--accent)" strokeWidth={1.5} />
        <text x={211} y={150} fontSize={12} fontWeight="bold" textAnchor="middle" style={{ fill: "var(--accent)" }}>
          {t("guide.fig.thumbLetter")}
        </text>
      </svg>
      <div className="flex flex-col gap-3">
        <ol className="flex flex-col gap-1.5">
          {[1, 2, 3, 4].map((n) => (
            <li key={n} className="flex items-center gap-2">
              <span className="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-dot-text">{n}</span>
              {t(`guide.fig.finger${n}` as TKey)}
            </li>
          ))}
          <li className="flex items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-full border-[1.5px] border-accent text-xs font-bold text-accent">
              {t("guide.fig.thumbLetter")}
            </span>
            {t("guide.fig.thumb")}
          </li>
        </ol>
        <p className="max-w-52 text-sm text-muted">{t("guide.fig.handCaption")}</p>
      </div>
    </figure>
  );
}

function DifficultyPairs({ pairs }: { pairs: [string, string][] }) {
  return (
    <figure className="flex flex-col items-center gap-4">
      {pairs.map(([a, b]) => {
        const from = findChord(a);
        const to = findChord(b);
        if (!from || !to) return null;
        return (
          <div key={`${a}-${b}`} className="flex items-center gap-3">
            <ChordDiagram chord={from} />
            <div className="w-14">
              <TransitionBadge difficulty={transitionDifficulty(from, to)} />
            </div>
            <ChordDiagram chord={to} />
          </div>
        );
      })}
    </figure>
  );
}
