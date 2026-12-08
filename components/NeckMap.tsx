"use client";

import { Fragment } from "react";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { FRETBOARD, FretboardGrid, fretY } from "@/components/Fretboard";
import { useT } from "@/i18n/LocaleProvider";
import { roman, type HandWindow } from "@/lib/chordRow";

const { W, NUT_Y, FRET_H, FRETS, STRING_X, DOT_R } = FRETBOARD;
/** The neck's own position markers: one dot, two at the octaves. */
const INLAYS: Record<number, number> = { 3: 1, 5: 1, 7: 1, 9: 1, 12: 2, 15: 1, 17: 1, 19: 1, 21: 1, 24: 2 };
const INLAY_X = {
  1: [(STRING_X[2] + STRING_X[3]) / 2],
  2: [(STRING_X[1] + STRING_X[2]) / 2, (STRING_X[3] + STRING_X[4]) / 2],
};

/**
 * A passage on the neck (lib/chordRow.ts passageWindows): what a player
 * would otherwise piece together from the tab's numbers one by one. One
 * diagram per hand position, drawn like the chord diagrams (same strings,
 * frets and dots), but a string can hold several dots: every spot the
 * fingers press there, numbered by finger. A fifth fret row appears when a
 * spot is a pinky stretch, and the neck's own inlay dots (3, 5, 7, 9, 12…)
 * sit between the strings to find the place by. Several windows, side by
 * side with an arrow, mean the hand moves.
 */
export default function NeckMap({ windows }: { windows: HandWindow[] }) {
  const t = useT();
  const outOfReach = windows.reduce((sum, w) => sum + w.outOfReach, 0);
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex items-center gap-2">
        {windows.map((w, i) => (
          <Fragment key={w.from}>
            {i > 0 && <ArrowRightIcon size={18} aria-hidden className="text-muted" />}
            <Window window={w} />
          </Fragment>
        ))}
      </div>
      {/* A shape no hand spans (two parts on one staff): say what's missing. */}
      {outOfReach > 0 && <p className="text-sm text-muted">{t("tab.outOfReach", { count: String(outOfReach) })}</p>}
    </div>
  );
}

function Window({ window: w }: { window: HandWindow }) {
  const t = useT();
  const frets = w.spots.map((s) => s.fret);
  // From the nut when everything fits the first frets, like a chord chart;
  // otherwise from the hand's own fret.
  const base = Math.max(0, ...frets) > FRETS ? w.hand : 1;
  const rows = Math.max(FRETS, Math.max(0, ...frets) - base + 1);
  const height = NUT_Y + rows * FRET_H + 8;
  const width = 96;
  const title = t("tab.positionTitle", { numeral: roman(w.hand) });
  return (
    <figure className="flex flex-col items-center gap-1">
      <svg viewBox={`0 0 ${W} ${height}`} width={width} height={(width * height) / W} className="text-foreground" role="img" aria-label={title}>
        {w.open.map((string) => (
          <text key={`open-${string}`} x={STRING_X[string]} y={NUT_Y - 10} textAnchor="middle" fontSize={13} fontWeight="bold" fill="currentColor">
            o
          </text>
        ))}
        <FretboardGrid nut={base === 1} frets={rows} />
        {base > 1 && (
          <text x={6} y={fretY(1) + 4} textAnchor="middle" fontSize={11} fontWeight="bold" style={{ fill: "var(--muted)" }}>
            {base}
          </text>
        )}
        {Array.from({ length: rows }, (_, row) =>
          (INLAY_X[INLAYS[base + row] as 1 | 2] ?? []).map((x) => (
            <circle key={`inlay-${row}-${x}`} cx={x} cy={fretY(row + 1)} r={3.5} fill="var(--muted)" opacity={0.4} />
          )),
        )}
        {w.spots.map((s) => {
          const cy = fretY(s.fret - base + 1);
          return (
            <g key={`${s.string}-${s.fret}`}>
              <circle cx={STRING_X[s.string]} cy={cy} r={DOT_R} fill="var(--accent)" />
              <text x={STRING_X[s.string]} y={cy + 4} textAnchor="middle" fontSize={9} fontWeight="bold" style={{ fill: "var(--dot-text)" }}>
                {s.finger}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="text-sm font-medium">{title}</figcaption>
    </figure>
  );
}
