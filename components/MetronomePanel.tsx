"use client";

import { CaretDownIcon, CaretUpIcon, HandTapIcon, MetronomeIcon, MinusIcon, PlayIcon, PlusIcon, StopIcon, XIcon } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { useT } from "@/i18n/LocaleProvider";
import { BEAT_CHOICES, MAX_BPM, MIN_BPM, metronomeTool, useMetronomeTool } from "@/lib/useMetronomeTool";

// Floating, not a dialog: you keep playing and reading the page while it
// ticks. Bottom left, clear of the tab page's "back to the cursor" button
// (bottom right); on a phone it spans the width above the home indicator.
const PLACE =
  "fixed z-40 left-4 right-4 sm:right-auto bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] origin-bottom-left " +
  "transition-[opacity,scale] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] starting:opacity-0 starting:scale-[0.97] motion-reduce:starting:scale-100";
const ICON_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-full border border-line touch-manipulation select-none transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out";
const PILL =
  "inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-sm font-medium touch-manipulation select-none transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out";

// The grab area: the expanded panel's title row, or the whole minimized pill
// (its buttons still click; see onGrab).
const HANDLE = "cursor-grab touch-none select-none active:cursor-grabbing [&_button]:cursor-default";

// Three faint lines that say "grab here".
const GRIP = (
  <span aria-hidden className="flex w-3.5 flex-col gap-[3px] text-muted opacity-60">
    <span className="h-px rounded-full bg-current" />
    <span className="h-px rounded-full bg-current" />
    <span className="h-px rounded-full bg-current" />
  </span>
);

/** How far the box at `r` must move to sit fully inside the window. */
function intoView(r: DOMRect) {
  const fit = (lo: number, hi: number, max: number) => (lo < 0 ? -lo : hi > max ? max - hi : 0);
  return { x: fit(r.left, r.right, innerWidth), y: fit(r.top, r.bottom, innerHeight) };
}

/** Mounted once, in the header (components/NavMenu.tsx); opened from there or from /acordes. */
export default function MetronomePanel() {
  const t = useT();
  const { open, minimized, running, bpm, beatsPerBar, beat } = useMetronomeTool();
  // Dragged offset from the bottom-left corner; kept while the header stays mounted.
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; ox: number; oy: number; r: DOMRect } | null>(null);

  // Expanding grows the panel upward, so after a drag to the top it could
  // leave the window; nudge it back in.
  useLayoutEffect(() => {
    if (!box.current) return;
    const { x, y } = intoView(box.current.getBoundingClientRect());
    if (x || y) setOffset((o) => ({ x: o.x + x, y: o.y + y }));
  }, [open, minimized]);

  if (!open) return null;

  const onGrab = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as Element).closest("button") || !box.current) return;
    drag.current = { px: e.clientX, py: e.clientY, ox: offset.x, oy: offset.y, r: box.current.getBoundingClientRect() };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onDrag = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    setOffset({
      x: d.ox + clamp(e.clientX - d.px, -d.r.left, innerWidth - d.r.right),
      y: d.oy + clamp(e.clientY - d.py, -d.r.top, innerHeight - d.r.bottom),
    });
  };
  const onDrop = () => (drag.current = null);
  const grab = { onPointerDown: onGrab, onPointerMove: onDrag, onPointerUp: onDrop, onPointerCancel: onDrop };
  const place = { ref: box, role: "region", "aria-label": t("metronome.title"), style: { translate: `${offset.x}px ${offset.y}px` } };

  const startStop = (
    <button
      type="button"
      onClick={running ? metronomeTool.stop : metronomeTool.start}
      className={`${PILL} ${running ? "border-difficulty-dificil text-difficulty-dificil" : "border-line"}`}
    >
      {running ? <StopIcon size={16} aria-hidden /> : <PlayIcon size={16} aria-hidden className="text-accent" />}
      {t(running ? "metronome.stop" : "metronome.start")}
    </button>
  );

  // One light per beat; the bar's first is a touch larger, as it's the accented click.
  const lights = (
    <div className="flex items-center gap-1.5" aria-hidden>
      {Array.from({ length: beatsPerBar }, (_, i) => (
        <span
          key={i}
          className={`rounded-full transition-colors duration-75 ${i === 0 ? "size-3" : "size-2.5"} ${
            running && beat === i ? "bg-accent" : "border border-line"
          }`}
        />
      ))}
    </div>
  );

  if (minimized) {
    return (
      <div {...place} className={`${PLACE} sm:w-auto`}>
        <div {...grab} className={`${HANDLE} flex items-center gap-3 rounded-full border border-line bg-background py-1.5 pr-1.5 pl-3 shadow-lg`}>
          {GRIP}
          <MetronomeIcon size={18} aria-hidden className="text-accent" />
          {lights}
          <span className="text-sm tabular-nums">
            {bpm} <span className="text-muted">{t("metronome.bpm")}</span>
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={running ? metronomeTool.stop : metronomeTool.start}
              aria-label={t(running ? "metronome.stop" : "metronome.start")}
              className={`${ICON_BUTTON} ${running ? "border-difficulty-dificil text-difficulty-dificil" : ""}`}
            >
              {running ? <StopIcon size={16} aria-hidden /> : <PlayIcon size={16} aria-hidden className="text-accent" />}
            </button>
            <button type="button" onClick={metronomeTool.toggleMinimized} aria-label={t("metronome.expand")} className={ICON_BUTTON}>
              <CaretUpIcon size={16} aria-hidden />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div {...place} className={`${PLACE} sm:w-72`}>
      <div className="flex flex-col gap-4 rounded-lg border border-line bg-background p-4 shadow-lg">
        <div {...grab} className={`${HANDLE} relative -m-4 mb-0 flex items-center justify-between gap-2 p-4 pb-0`}>
          <span className="absolute top-1.5 left-1/2 -translate-x-1/2">{GRIP}</span>
          <h2 className="flex items-center gap-2 text-sm font-medium">
            <MetronomeIcon size={18} aria-hidden className="text-accent" />
            {t("metronome.title")}
          </h2>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={metronomeTool.toggleMinimized} aria-label={t("metronome.minimize")} className={ICON_BUTTON}>
              <CaretDownIcon size={16} aria-hidden />
            </button>
            <button type="button" onClick={metronomeTool.close} aria-label={t("metronome.close")} className={ICON_BUTTON}>
              <XIcon size={16} aria-hidden />
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => metronomeTool.setBpm(bpm - 1)} aria-label={t("metronome.slower")} className={ICON_BUTTON}>
              <MinusIcon size={16} aria-hidden />
            </button>
            <p className="flex items-baseline gap-1.5">
              <output className="text-4xl font-semibold tabular-nums tracking-tight" aria-live="polite">
                {bpm}
              </output>
              <span className="text-xs text-muted">{t("metronome.bpm")}</span>
            </p>
            <button type="button" onClick={() => metronomeTool.setBpm(bpm + 1)} aria-label={t("metronome.faster")} className={ICON_BUTTON}>
              <PlusIcon size={16} aria-hidden />
            </button>
          </div>
          <input
            type="range"
            min={MIN_BPM}
            max={MAX_BPM}
            value={bpm}
            onChange={(e) => metronomeTool.setBpm(Number(e.target.value))}
            aria-label={t("metronome.bpm")}
            className="w-full touch-manipulation"
            style={{ accentColor: "var(--accent)" }}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          {lights}
          <div role="radiogroup" aria-label={t("metronome.beats")} className="flex rounded-lg border border-line p-0.5 text-xs">
            {BEAT_CHOICES.map((beats) => (
              <button
                key={beats}
                type="button"
                role="radio"
                aria-checked={beatsPerBar === beats}
                onClick={() => metronomeTool.setBeatsPerBar(beats)}
                className={`rounded-md px-2.5 py-1 tabular-nums touch-manipulation select-none transition-colors duration-[160ms] ${
                  beatsPerBar === beats ? "bg-accent text-dot-text" : "text-muted hover-fine:text-foreground"
                }`}
              >
                {beats}/4
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {startStop}
          <button type="button" onClick={metronomeTool.tap} className={`${PILL} border-line`}>
            <HandTapIcon size={16} aria-hidden className="text-accent" />
            {t("metronome.tap")}
          </button>
        </div>
      </div>
    </div>
  );
}
