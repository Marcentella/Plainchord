"use client";

import {
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { Tab, TabBeat, TabNote, TechniqueSymbol } from "@/lib/tab";
import { CONNECTING_TECHNIQUES } from "@/lib/tab";
import { groupIntoBars } from "@/lib/groupIntoBars";
import { allGlossaryEntries, localizedEntry } from "@/lib/glossary";
import { compareBeats, type BeatLocation, type LoopSpan } from "@/lib/playhead";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import TechniquePopup from "@/components/TechniquePopup";
import ChordDiagram from "@/components/ChordDiagram";
import TransitionBadge from "@/components/TransitionBadge";
import NeckMap from "@/components/NeckMap";
import { OUT_OF_REACH, chordRow, passageWindows, roman, tabFingers, type RowLabel } from "@/lib/chordRow";
import { transitionDifficulty } from "@/lib/transitionDifficulty";
import { formatChord } from "@/lib/notation";
import { useNotation } from "@/lib/useNotation";
import { useT } from "@/i18n/LocaleProvider";
import { useLocale } from "@/i18n/useLocale";
import type { TFunction } from "@/i18n/t";
import type { Locale } from "@/i18n/locales";
import { ArrowLineDownIcon } from "@phosphor-icons/react";

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"]);

export type TabRendererHandle = {
  setPlayheadPosition: (location: BeatLocation | null, animate?: boolean) => void;
  setPlayheadProgress: (progress: BeatLocation & { fraction: number }) => void;
};

const COL_W = 32;
const STRING_GAP = 20;
const PAD_Y = 14;
// How much of the headroom's own top is set aside for the vibrato mark
// (see VIBRATO_Y below) — pushes the bend label/arrow down by this much so
// there's genuine empty space above them for it, rather than fighting the
// label for the same few pixels.
const VIBRATO_ROOM = 8;
// Reserved above every bar's top string line, always — not just bars that
// happen to have a bend. Bars in the same flex-wrapped row must keep their
// string lines aligned (that's the whole point of the seamless-staff look),
// so one bar being taller than its neighbors to fit a bend arrow would
// throw that off; giving every bar the same fixed headroom keeps them
// uniform regardless of what's actually in each one. Sized with real
// clearance below BEND_ARROWHEAD_BASE_Y (not just enough to reach it) —
// tried exactly enough once, and the top string's own bends ended up with a
// zero-length shaft, collapsing the arrow into a degenerate little shape at
// the arrowhead.
const BEND_HEADROOM = 34 + VIBRATO_ROOM;
// One arrow per BEAT, not per bent note — two notes bending together in the
// same beat (a very common double-stop bend: two strings pushed by the same
// finger, almost always by the same amount) share a single arrow instead of
// each getting their own. Landing every arrow at this same fixed height,
// regardless of which string(s) it's for, is what makes that possible: the
// shaft's bottom end is just wherever the LOWEST of this beat's bent notes
// sits, so the same line reads as pointing at all of them, whether there's
// one or several.
const BEND_LABEL_Y = PAD_Y + VIBRATO_ROOM + 8;
const BEND_ARROWHEAD_TIP_Y = PAD_Y + VIBRATO_ROOM + 14;
const BEND_ARROWHEAD_BASE_Y = PAD_Y + VIBRATO_ROOM + 18;
// A release-type bend (direction="down" in renderBendArrow) arrives already
// at its peak and comes back down during the note — real notation draws
// that as a curve connecting back to the rising bend it's releasing from
// (found via findPrecedingBendColIdx), not a mirrored copy of the rising
// arrow's own straight shaft. This is the curve's own starting offset — a
// few px diagonally down-right from the rising arrow's own tip, so the two
// read as one continuous gesture without literally sharing a vertex with
// that arrow's own arrowhead polygon (which would look like a coincidence,
// not an intentional join).
const BEND_RELEASE_GAP = 3;
// Where a harmonic-type technique's own text ("P.H.", "N.H.", "T.H.") sits
// above the staff — the headroom's own LOWER half, not sharing BEND_LABEL_Y's
// row (the upper half, where "Full" sits) — a beat can genuinely have both a
// bend AND a harmonic at once, so the two labels need their own separate
// rows. The squeeze is real: below BEND_ARROWHEAD_BASE_Y the arrowhead
// triangle's own tip pokes into the label (tried +4, the "P" clipped its
// left corner); at/below the top string's own cutout a harmonic on the
// highest string collides with its own label instead (tried right at the
// string line originally). +8 is the sliver between those two failures —
// still shares this one row with every harmonic label, bend or not, rather
// than carving out a special case just for the bend-arrow combination.
const HARMONIC_LABEL_Y = BEND_ARROWHEAD_BASE_Y + 8;
// A beat with a bend already has its arrow's shaft running straight down
// the note's own center x — nudging the harmonic label to START just right
// of that center, instead of centering it there like the bend-free case,
// keeps it legible next to the shaft instead of straddling it. Small on
// purpose (a first version used 4px): the note this most often lands on is
// the LAST beat of its bar (a bend's peak, released a beat or two later,
// often falls right at a phrase's end) — every bar is its own <svg>, which
// clips its own content at its own right edge, so anything pushed too far
// right runs straight into that boundary. See HARMONIC_LABEL_WIDTH below
// for how far right this can safely go on any given beat.
const HARMONIC_LABEL_BEND_OFFSET_X = 2;
// All three harmonic labels are the same length ("P.H.", "N.H.", "T.H."), so
// one fixed width estimate covers every case — unlike CUTOUT_CHAR_WIDTH
// (below), which has to handle genuinely different lengths (a connector
// prefix, a 1-2 digit fret) and so multiplies per character instead. SVG has
// no synchronous way to measure real rendered text width; this errs a
// little wide, the safe direction, same reasoning as CUTOUT_CHAR_WIDTH.
const HARMONIC_LABEL_WIDTH = 17;
// Palm mute shares the harmonic label's row (the one nearest the staff):
// "P.M." at the start of each run of palm-muted beats, then a dashed line
// to the run's end with a small closing tick, the way tab books write it.
// A harmonic label keeps its own column; the dashes skip it.
const PM_LABEL_WIDTH = HARMONIC_LABEL_WIDTH;
// A bend whose shaft would cross a held note above it (an oblique or unison
// bend: the low note bends, the note above rings unbent) goes up beside the
// column instead, from the bent digit's right side, as Guitar Pro draws it.
// Clear of a two-digit fret's half width (~7.5px).
const BEND_SIDE_OFFSET = 10;
// One mark per BEAT, same "shared, not per-note" reasoning as the bend
// arrow above — and always in this same fixed spot, whether or not the beat
// also has a bend. Originally drawn inline right after the fret digit, but
// that put it directly on top of the string line (every note already
// crosses the string at that exact y; the digit gets its own background
// cutout to punch a gap for it, the squiggle didn't), and for a
// connecting-technique note (h/p/slide) it also collided with the "p"/"h"
// prefix and the line to the next note — genuinely not enough horizontal
// room there. Above the staff sidesteps both: never touches the string, and
// never competes for space with anything horizontal.
const VIBRATO_Y = PAD_Y + 5;
// Every bar has this exact same height (see BEND_HEADROOM's own comment —
// it's deliberately uniform across bars). Used for bar/SVG layout — NOT the
// playhead/ghost pill's own height, see PLAYHEAD_HEIGHT below for why those
// are shorter.
const BAR_HEIGHT = PAD_Y + BEND_HEADROOM + 5 * STRING_GAP + PAD_Y;

/** Vertical center of a string's line inside a bar (0 = low E), for labels drawn beside the staff (the guide's tab figure). */
export function tabStringY(string: number): number {
  return PAD_Y + BEND_HEADROOM + (5 - string) * STRING_GAP;
}
// The playhead/ghost pill's own height and top offset — deliberately
// shorter than BAR_HEIGHT and NOT starting at the bar's own top. Spanning
// the full BAR_HEIGHT (as an earlier version did) meant the pill stuck out
// PAD_Y+BEND_HEADROOM (48px) above the top string but only PAD_Y (14px)
// below the bottom one — BEND_HEADROOM is reserved for a bend arrow, not
// for the pill itself, so on any beat without a bend the pill just read as
// an oversized cap towering over the actual notes. PLAYHEAD_TOP_MARGIN
// matches PAD_Y so the pill overhangs the staff by the same small amount on
// both sides, same "just a pinch" symmetry as the seek rail's own band.
const PLAYHEAD_TOP_MARGIN = PAD_Y;
const PLAYHEAD_HEIGHT = PLAYHEAD_TOP_MARGIN + 5 * STRING_GAP + PAD_Y;
// Where the pill's own top edge sits within a bar's local coordinates — the
// top string's own y (PAD_Y + BEND_HEADROOM) minus PLAYHEAD_TOP_MARGIN, so
// it starts that margin above the top string line instead of at the very
// top of the reserved bend-arrow headroom.
const PLAYHEAD_Y_OFFSET = PAD_Y + BEND_HEADROOM - PLAYHEAD_TOP_MARGIN;
// A hover-opened popup shouldn't close the instant the pointer leaves the
// note — the popup itself sits a few px away (see TechniquePopup's GAP), so
// moving the mouse toward it to read or scroll always crosses a gap that
// isn't the note. This grace period gives the pointer time to land on the
// popup (which cancels the close) before treating the hover as genuinely
// over; short enough to still feel near-instant when the pointer moves
// elsewhere instead of toward the popup. The real-world gap it has to cover
// is tiny (GAP=12px in TechniquePopup), so a fast, deliberate move across it
// takes far less than this.
const HOVER_CLOSE_DELAY = 120;
// Small background-color cutout so the string line (and a bend arrow's own
// shaft, when one passes through) doesn't run straight through a note's own
// digit. Still used for the bend arrow's vertical clearance below (a fixed
// value, unrelated to text width) — the cutout's own shape is now a
// dynamically-sized rect, not a fixed circle; see CUTOUT_CHAR_WIDTH below
// for why.
const CUTOUT_R = 6;
// A single digit ("7") fits the old fixed-radius circle fine, but a longer
// label doesn't: a connecting technique's own prefix plus a two-digit fret
// ("h10", 3 characters) is visibly wider than a 12px circle, so the string
// line shows through the characters that fall outside it — the same root
// cause the vibrato mark used to have when it lived inline (now fixed by
// moving it above the staff instead), just for a case that can't be moved
// anywhere: the fret digit has to stay where the note actually is. The
// cutout now sizes itself to the actual rendered text (connector prefix +
// label, the same string the <text> below renders) rather than assuming
// one character always fits. CUTOUT_CHAR_WIDTH is a generous fixed
// per-character estimate at fontSize 12 (not real text measurement — SVG
// has no synchronous way to get that without a post-render effect, and an
// estimate that errs a little wide is the safe direction here), and the
// result is capped so an extreme label (a connecting technique on a
// bend-hold's parenthesized double-digit fret, e.g. "h(10)") still can't
// bleed into a neighboring beat's own column.
const CUTOUT_CHAR_WIDTH = 7.5;
const CUTOUT_HEIGHT = CUTOUT_R * 2;
const CUTOUT_MAX_WIDTH = COL_W - 4;
// The accent mark's own point, offset right of the note's own center —
// mirrors the harmonic diamond's own outer bound on the LEFT (x-13..x-7, see
// noteEls below), just on the opposite side, so a note that's both accented
// and a harmonic doesn't fight itself for the same few px. A drawn chevron,
// not a text ">" character — same reason the bend arrowhead is plain SVG
// shapes rather than a Unicode arrow: guaranteed identical rendering
// everywhere, not left to font/platform differences. 9 read as touching a
// 2-digit fret's own right edge (a plain digit's cutout half-width alone is
// ~7.5px) — 13 gives it real clearance, same outer reach as the diamond.
// A minimum, not fixed: a wider label ("h10") pushes it further out (see
// accentOffset in noteEls), or the chevron lands on the last digit.
const ACCENT_MARK_OFFSET = 13;
/** How far left of a column's centre a strum arrow runs: clear of a
 *  two-digit fret's cutout (about 7.5px each side), inside the column. */
const STRUM_ARROW_X = 11;
// Reserved below every bar, always, for the seek rail. Lives below rather
// than above for the same reason bend arrows only ever grow upward into
// BEND_HEADROOM: the space below the low-E string is unconditionally free
// of every technique glyph regardless of which string a bend lands on, so
// the rail can live there with no risk of ever colliding with one. Sized to
// PAD_Y itself, not BEND_HEADROOM — the tab should stick out below by the
// same small pinch it already sticks out above (PAD_Y, the breathing room
// before BEND_HEADROOM even starts), not the full headroom, which is sized
// for an arrow shaft plus a label the rail has no equivalent of.
const SEEK_RAIL_BAND = PAD_Y;
/** One bar's <svg> height, so a caller can line things up with its bottom edge. */
export const TAB_SVG_HEIGHT = BAR_HEIGHT + SEEK_RAIL_BAND;
// A slim visible track, like every media player's scrubber. The invisible
// hit target fills the whole band — there's no spare room to make it taller
// than that without going back to the "long hat" look this was sized down
// from.
const SEEK_RAIL_VISUAL_HEIGHT = 4;
const SEEK_RAIL_HIT_HEIGHT = SEEK_RAIL_BAND;
// Where the rail's track/fill/thumb sit, in each bar's own local SVG
// coordinates — a fixed constant (not computed per-bar) since every bar
// shares the same BAR_HEIGHT and SEEK_RAIL_BAND.
const RAIL_Y = BAR_HEIGHT + (SEEK_RAIL_BAND - SEEK_RAIL_VISUAL_HEIGHT) / 2;
const RAIL_HIT_Y = BAR_HEIGHT + (SEEK_RAIL_BAND - SEEK_RAIL_HIT_HEIGHT) / 2;
// The single shared thumb dot's own diameter — a bit larger than the track
// itself so it reads clearly as "the current position," not just another
// segment of the track.
const RAIL_THUMB_SIZE = 10;

const CONNECTOR_LABEL: Record<string, string> = { h: "h", p: "p", "/": "/" };

// Every harmonic-type technique's own display text — the same "X.H."
// shorthand real tab notation (and alphaTab's own renderer) already uses.
// alphaTab also has Artificial/Semi/Feedback harmonic types with no entry
// here — they have no glossary symbol yet (see lib/importGuitarPro.ts's own
// harmonicType mapping), so they fall through cleanly: no label, no diamond,
// same as any other unmapped technique.
const HARMONIC_LABELS: Partial<Record<TechniqueSymbol, string>> = {
  PH: "P.H.",
  NH: "N.H.",
  TH: "T.H.",
};

/**
 * "Full", "1/2", "1 1/2", etc. from a raw quarter-tone amount (lib/tab.ts's
 * TabNote.bendAmount — 4 = a full step, alphaTab's own unit) — a plain
 * formula instead of a lookup table, since it falls out directly from the
 * quarter-tones-per-whole-step math rather than needing every value
 * enumerated by hand. Plain "1/4"-style text, not the ¼ ½ ¾ Unicode glyphs —
 * those render as genuinely tiny, hard-to-read shapes at small sizes (this
 * app already avoids exactly this class of font-rendering inconsistency
 * elsewhere: drawn icons, never emoji or glyphs, and the bend
 * arrow's own use of plain SVG shapes over a Unicode arrow character).
 */
function bendLabel(amount: number): string {
  const whole = Math.floor(amount / 4);
  const fraction = ["", "1/4", "1/2", "3/4"][amount % 4];
  if (whole === 0) return fraction;
  if (whole === 1 && !fraction) return "Full";
  return fraction ? `${whole} ${fraction}` : `${whole}`;
}

/**
 * The one shared arrow's label for every bent note in a beat — almost
 * always just one amount (a double-stop bend's two strings are pushed by
 * the same finger, so they're the same amount far more often than not),
 * but joins distinct amounts with the same " · " separator the header's own
 * subtitle already uses, rather than picking just one and hiding the rest,
 * for the rarer case where they genuinely differ.
 */
function bendGroupLabel(amounts: number[]): string {
  return [...new Set(amounts)].map(bendLabel).join(" · ");
}

/**
 * One popup per symbol: a technique that has its own mark (the bend arrow,
 * the vibrato squiggle) opens from that mark only, so the digit's popup
 * doesn't stack it on top of the note's other techniques — the popup
 * scrolls, and a second entry below the fold reads as missing.
 */
function withTechniques(note: TabNote, keep: (symbol: TechniqueSymbol) => boolean): TabNote {
  return { ...note, techniques: note.techniques.filter(keep) };
}

// Techniques drawn as their own separate mark, each opening its own popup.
const OWN_MARK_TECHNIQUES: TechniqueSymbol[] = ["~", ">", "PM", "T"];

/** The digit's own popup: everything without its own mark (vibrato, accent, palm mute, tapping) — unless that's all there is. */
function digitPopupNote(note: TabNote): TabNote {
  const rest = withTechniques(note, (s) => !OWN_MARK_TECHNIQUES.includes(s));
  return rest.techniques.length > 0 ? rest : note;
}

/**
 * The nearest earlier beat, within the same bar, whose note on this string
 * is a rising bend — what a release-type bend's own curve connects back to
 * (see renderBendArrow's "down" branch). Scoped to the current bar on
 * purpose: reaching into a previous bar would mean spanning two separate
 * <svg> elements in two separate local coordinate systems, which a single
 * path can't do (the same reason the playhead itself became a single
 * page-coordinate overlay instead of one element per bar). null when there
 * genuinely isn't one in this bar — the caller falls back to a plain arrow.
 */
function findPrecedingBendColIdx(bar: TabBeat[], beforeColIdx: number, string: number): number | null {
  for (let i = beforeColIdx - 1; i >= 0; i--) {
    if (bar[i].notes.some((n) => n.string === string && n.bendAmount != null && !n.bendReleasing)) return i;
  }
  return null;
}

/**
 * The display label for whichever harmonic-type technique a note carries
 * (P.H., N.H., T.H.) — null for a note with none, so both the notehead
 * diamond and the above-staff text share this one lookup instead of
 * checking each symbol by hand in two places.
 */
function harmonicNoteLabel(note: TabNote): string | null {
  for (const technique of note.techniques) {
    const label = HARMONIC_LABELS[technique];
    if (label) return label;
  }
  return null;
}

// Module-level (not a hook), so the caller passes its own t and locale.
function noteAriaLabel(note: TabNote, t: TFunction, locale: Locale): string {
  const label = note.fret === null ? t("tab.deadNoteLabel") : String(note.fret);
  const names = note.techniques
    .map((symbol) =>
      // More specific than the glossary's generic "Bend" name once the
      // actual amount is known — same info the arrow shows visually.
      symbol === "b" && note.bendAmount != null
        ? `${bendLabel(note.bendAmount)} bend`
        : (() => {
            const entry = allGlossaryEntries.find((e) => e.symbol === symbol);
            return entry && localizedEntry(entry, locale).name;
          })(),
    )
    .filter((n): n is string => !!n);
  return names.length ? `${label} — ${names.join(", ")}` : label;
}

/** What a popup shows: a note's techniques, or a chord in the row above the
 *  bars (its index in chordRow(tab)). */
type PopupContent = { note: TabNote; label?: undefined } | { label: number; note?: undefined };

type Selected = PopupContent & {
  anchor: { x: number; top: number; bottom: number };
  // Hover is a lightweight peek and closes itself on mouse-leave; a click
  // or keyboard-open is deliberate and needs an explicit dismissal
  // (Escape / outside click), same as before this distinction existed.
  openedVia: "hover" | "click";
  // Which mark opened it — compared on mouse-leave instead of `note`,
  // since the popup's note is derived fresh each render (withTechniques).
  triggerId: string;
};

/**
 * The note column nearest a point among a renderer's bar <svg>s: the bar on
 * the closest row (then the closest along it), and the column under x,
 * clamped to that bar. Plain DOM reads, called only from pointer events.
 */
function nearestNoteIn(container: Element, x: number, y: number): BeatLocation | null {
  let best: { svg: SVGSVGElement; rect: DOMRect } | null = null;
  let bestScore = Infinity;
  for (const svg of container.querySelectorAll<SVGSVGElement>("svg[data-bar]")) {
    const rect = svg.getBoundingClientRect();
    const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    const score = dy * 10000 + dx; // the right row first, then the nearest bar on it
    if (score < bestScore) {
      bestScore = score;
      best = { svg, rect };
    }
  }
  if (!best) return null;
  const beats = Number(best.svg.dataset.beats);
  const colIdx = Math.min(beats - 1, Math.max(0, Math.floor(((x - best.rect.left) / best.rect.width) * beats)));
  return { barIdx: Number(best.svg.dataset.bar), colIdx };
}

/**
 * One end of the practice loop, the way audio editors mark one: a bracket on
 * the band's edge opening inward, with a grip on the staff's middle. Both sit
 * between columns, clear of every digit and of the marks above the staff.
 * Dragged (TabRenderer snaps it to notes, across bars and lines) or moved a
 * note at a time with the arrow keys.
 */
function LoopHandle(props: {
  which: "start" | "end";
  edgeX: number;
  label: string;
  valueText: string;
  value: number;
  max: number;
  onPointerDown: (e: ReactPointerEvent) => void;
  onStep: (step: number) => void;
}) {
  const inward = props.which === "start" ? 1 : -1;
  const x = props.edgeX + inward; // inside the bar's own clip
  const top = PLAYHEAD_Y_OFFSET + 4;
  const bottom = PLAYHEAD_Y_OFFSET + PLAYHEAD_HEIGHT - 4;
  const middle = (top + bottom) / 2;
  return (
    <g>
      <path
        d={`M ${x + inward * 6} ${top} H ${x} V ${bottom} H ${x + inward * 6}`}
        stroke="var(--accent)"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <rect x={props.which === "start" ? x : x - 6} y={middle - 12} width={6} height={24} rx={3} fill="var(--accent)" />
      <rect
        x={props.which === "start" ? x - 1 : x - 15}
        y={top - 4}
        width={16}
        height={bottom - top + 8}
        fill="transparent"
        tabIndex={0}
        role="slider"
        aria-label={props.label}
        aria-valuetext={props.valueText}
        aria-valuemin={1}
        aria-valuemax={props.max}
        aria-valuenow={props.value}
        style={{ cursor: "ew-resize", touchAction: "none" }}
        onPointerDown={props.onPointerDown}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          props.onStep(e.key === "ArrowRight" ? 1 : -1);
        }}
      />
    </g>
  );
}

/** Memoized below: a long tab is slow to draw, and its page re-renders on things that
 *  don't touch it (audio loading progress, the volume slider). */
function TabRenderer({
  tab,
  ref,
  onSeek,
  playing = false,
  loop = null,
  onLoopChange,
  fingers: showFingers = false,
}: {
  tab: Tab;
  /** Finger numbers beside every fretted note, small, at its lower right. */
  fingers?: boolean;
  ref?: Ref<TabRendererHandle>;
  /** The practice loop's notes (inclusive), tinted behind the notation. */
  loop?: LoopSpan | null;
  /** With this, the loop gets a draggable handle at each end. */
  onLoopChange?: (loop: LoopSpan) => void;
  // Fires on a committed seek — a rail click/drag/keyboard-Enter, or a click
  // on the notation itself outside any technique's own hit area (see the
  // per-beat "notation seek-through" rect below). Optional: the blurred
  // reimport-snapshot TabRenderer in app/tablatura/page.tsx has no playhead
  // at all, so it never passes this.
  onSeek?: (location: BeatLocation) => void;
  // Only gates the manual-scroll detach below — autoscroll itself is driven
  // by setPlayheadPosition, not by this.
  playing?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const bars = groupIntoBars(tab.beats);
  const hasBarLines = tab.beats.some((b) => b.bar > 0);
  const notation = useNotation();
  // The row above the bars: chord names, or hand positions where there's no
  // chord (lib/chordRow.ts). Computed from the notes, whatever the source.
  const labels = useMemo(() => chordRow(tab), [tab]);
  const fingers = useMemo(() => (showFingers ? tabFingers(tab) : null), [tab, showFingers]);
  const [selected, setSelected] = useState<Selected | null>(null);
  // True while the popup is fading out but still mounted. `selected` itself
  // can't just go straight to null on close — TechniquePopup needs to stay
  // rendered for its own fade-out transition to play at all, the same
  // "keep it mounted a beat longer" idea as app/page.tsx's chord-card exit,
  // just for a single item instead of a list.
  const [closing, setClosing] = useState(false);
  // Starting playback fades out a hover-opened popup (see popupTrigger's
  // hover gate); a click-opened one was asked for and stays. Adjusted
  // during render on the prop change, not in an effect.
  const [wasPlaying, setWasPlaying] = useState(playing);
  if (playing !== wasPlaying) {
    setWasPlaying(playing);
    if (playing && selected?.openedVia === "hover") setClosing(true);
  }
  // Pending "close after leaving hover" — cancelled if the pointer lands
  // back on the note or on the popup itself before it fires.
  const hoverCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Playhead: driven entirely outside React state (see lib/usePlayhead.ts's
  // own comment) — these refs are mutated directly from the imperative
  // handle below, never trigger a render themselves.
  //
  // ONE overlay element, not one per bar. An earlier version gave every bar
  // its own <rect> in its own bar-local <svg>, faded between them at a bar
  // crossing — two real bugs came from that: (1) different bars' rects
  // never got their position reset when hidden, so re-entering a bar showed
  // it glide in from wherever it was last left, not from the entry beat;
  // (2) more fundamentally, two separate DOM elements in two separate SVG
  // coordinate spaces can't share one continuous CSS transition — crossing
  // between bars was always going to be a hard cut no matter how the
  // transition was tuned. A single element positioned in real page
  // coordinates (via getBoundingClientRect, not a bar's local SVG space)
  // fixes both: there's only ever one position to be stale, and it can
  // glide continuously to literally anywhere, including across a wrapped
  // row, with the exact same transition doing all the work every time.
  const playheadRef = useRef<HTMLDivElement>(null);
  // Nested inside playheadRef — carries the pill's own visible styling and a
  // separate transform (translateX only, within its own beat's COL_W-wide
  // slot) for the within-beat creep. Split into two elements specifically so
  // the creep's per-frame, transition-free writes can never fight the outer
  // element's own transition-driven beat-to-beat glide — see
  // setPlayheadProgress and setPlayheadPosition's own comments.
  const playheadCreepRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const svgRefs = useRef<Map<number, SVGSVGElement>>(new Map());
  const activeBarRef = useRef<number | null>(null);
  // The seek rail's own visuals — a ghost preview overlay (same shape as
  // playheadRef, hollow instead of solid), each bar's own progress fill
  // (muted, not accent — this is "already played," not the current
  // position), and ONE shared thumb dot marking the current/candidate
  // position. The thumb is deliberately a single page-coordinate overlay
  // like playheadRef/ghostRef, not one per bar: an earlier version gave
  // every bar its own thumb, defaulting to each unplayed bar's own left
  // edge — which read as a scatter of small dots down the whole rail
  // instead of one clear marker, the same one-rect-per-bar mistake the
  // playhead itself already learned not to repeat (see its own comment
  // above). All driven imperatively for the exact same reason playheadRef
  // is: rapid pointermove events during a drag would otherwise force React
  // re-renders at that frequency across the whole notation tree.
  const ghostRef = useRef<HTMLDivElement>(null);
  const railFillRefs = useRef<Map<number, SVGRectElement>>(new Map());
  const railThumbRef = useRef<HTMLDivElement>(null);
  // A second, hollow dot for where a hover/drag would land — the solid thumb
  // above only ever marks what's actually playing. Sharing one dot made the
  // playback marker jump to the pointer and glide back on leave; this way the
  // playing position never moves unless playback or a committed seek moves it
  // (same split YouTube's seek bar makes with its separate hover marker).
  const railHoverDotRef = useRef<HTMLDivElement>(null);
  // The playhead's real current location (not just its bar — colIdx too),
  // kept in sync by setPlayheadPosition below. Needed so a hover-leave or an
  // aborted drag can restore the rail's fill to what's actually playing,
  // not just clear it to zero.
  const currentLocationRef = useRef<BeatLocation | null>(null);
  // True only between a rail pointerdown and its matching up/cancel — gates
  // pointermove so it only drives the continuous drag-tracking path, not the
  // discrete hover one.
  const draggingRef = useRef(false);
  // Set right after a rail pointerup/pointercancel genuinely resolves a
  // gesture (committed or not) — and checked, then cleared, by the same
  // rect's onClick. Needed because setPointerCapture makes the browser
  // treat pointerdown+pointerup on the captured element as a completed
  // click, so a real drag (press on beat A, release on beat B) still fires
  // a click afterward on beat A's own rect — and since that onClick closes
  // over beat A's fixed barIdx/colIdx, it would silently re-seek back to
  // the press point, undoing whatever the release point (the correct one)
  // just committed. This flag lets onClick recognize "the pointer path
  // already handled this gesture" and skip, rather than re-firing a stale
  // seek. onClick still needs its own commit path for input that never
  // goes through pointer events at all (e.g. assistive tech).
  const pointerHandledRef = useRef(false);
  const reducedMotion = usePrefersReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  // `bars` itself, mirrored into a ref for the same reason reducedMotionRef
  // exists: useImperativeHandle's factory below has empty deps (everything
  // it used to touch was refs, safe to close over once at mount), but the
  // rail-fill helpers it now also calls need this bar-lengths data — reading
  // it as a plain closed-over value would pin it to whatever `bars` was on
  // the very first render, going stale the moment a new tab changes it.
  const barsRef = useRef(bars);
  // The row's labels, for the playhead to light the one it's in — mirrored
  // and highlighted imperatively, the same way as the playhead itself.
  const labelsRef = useRef<RowLabel[]>(labels);
  const activeLabel = useRef<number | null>(null);
  // Keeps both refs current without writing to them during render — runs
  // after every commit instead (same pattern as lib/usePlayhead.ts's own
  // barsRef).
  useEffect(() => {
    reducedMotionRef.current = reducedMotion;
    barsRef.current = bars;
    labelsRef.current = labels;
  });

  function highlightLabel(location: BeatLocation | null) {
    const position = location ? barsRef.current[location.barIdx]?.[location.colIdx]?.position : undefined;
    const index = position === undefined ? -1 : labelsRef.current.findIndex((l) => l.from <= position && position < l.to);
    if (index === activeLabel.current) return;
    const el = (i: number) => wrapperRef.current?.querySelector(`[data-label="${i}"]`);
    if (activeLabel.current !== null) el(activeLabel.current)?.removeAttribute("data-active");
    activeLabel.current = index < 0 ? null : index;
    if (index >= 0) el(index)?.setAttribute("data-active", "");
  }

  // Autoscroll follows the playhead until the user scrolls by hand (wheel,
  // touch drag, scroll keys) — then it lets go and shows the "Auto-scroll"
  // button to re-attach. Touch has no spacebar to pause with, so this is
  // the only way to read ahead on mobile. Every new play() re-attaches.
  // ponytail: dragging the desktop scrollbar itself isn't detected (no
  // event tells it apart from our own smooth scroll).
  const followRef = useRef(true);
  const [detached, setDetached] = useState(false);
  useEffect(() => {
    if (!playing) return;
    function detach() {
      if (!followRef.current) return;
      followRef.current = false;
      setDetached(true);
    }
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (SCROLL_KEYS.has(e.key)) detach();
    }
    window.addEventListener("wheel", detach, { passive: true });
    window.addEventListener("touchmove", detach, { passive: true });
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("wheel", detach);
      window.removeEventListener("touchmove", detach);
      document.removeEventListener("keydown", onKeyDown);
      followRef.current = true;
      setDetached(false);
    };
  }, [playing]);

  function scrollToBar(barIdx: number) {
    svgRefs.current.get(barIdx)?.scrollIntoView({
      block: "center",
      behavior: reducedMotionRef.current ? "auto" : "smooth",
    });
  }

  // A point in a bar's own SVG units -> wrapper-relative page px, plus the
  // bar's rendered scale. Not just barRect + raw units: a bar wider than the
  // wrapper (e.g. a 32-beat bar, or most bars on a phone) gets shrunk by its
  // viewBox — and centered vertically — so raw units overshoot right and
  // sit too low. The SVG's own CTM already knows the exact mapping.
  function barPoint(barIdx: number, x: number, y: number): { x: number; y: number; scale: number } | null {
    const wrapper = wrapperRef.current;
    const ctm = svgRefs.current.get(barIdx)?.getScreenCTM();
    if (!wrapper || !ctm) return null;
    const wrapperRect = wrapper.getBoundingClientRect();
    const p = new DOMPoint(x, y).matrixTransform(ctm);
    return { x: p.x - wrapperRect.left, y: p.y - wrapperRect.top, scale: ctm.a };
  }

  // Shared by the real playhead and the ghost preview — both are one shared
  // overlay div positioned via translate() in wrapper coordinates (not
  // bar-local SVG coordinates), so either can glide continuously to
  // literally anywhere, including across a wrapped row. scale() matches a
  // shrunk bar's own scale (see barPoint).
  function positionOverlay(el: HTMLDivElement, location: BeatLocation): boolean {
    const p = barPoint(location.barIdx, location.colIdx * COL_W, PLAYHEAD_Y_OFFSET);
    if (!p) return false;
    el.style.transform = `translate(${p.x}px, ${p.y}px) scale(${p.scale})`;
    el.style.setProperty("opacity", "1");
    return true;
  }

  // Every bar strictly before targetBarIdx reads fully played (muted, not
  // accent — this is "already played," not "here right now," see the
  // rail-fill's own JSX comment), targetBarIdx itself fills to `fraction`
  // (colIdx/bar.length), every bar after is empty. targetBarIdx=-1 (used to
  // clear everything on stop/reset) falls through every comparison to 0 for
  // every bar, with no separate branch needed. Only ever called with a real,
  // committed position — never during a live hover/drag preview, which
  // moves the thumb (below) instead of the fill.
  function updateRailFill(targetBarIdx: number, fraction: number) {
    for (const [barIdx, fillRect] of railFillRefs.current) {
      const barWidth = barsRef.current[barIdx].length * COL_W;
      const width = barIdx < targetBarIdx ? barWidth : barIdx === targetBarIdx ? fraction * barWidth : 0;
      fillRect.style.width = `${width}px`;
    }
  }

  // The rail's own committed fill/dot position — anchored to the middle of
  // the currently-sounding beat, not its raw start. The notation's own pill
  // continuously creeps through the beat in real time (setPlayheadProgress),
  // so a rail anchored to the beat's bare start reads as meaningfully behind
  // the pill for the beat's whole first half, catching up only right before
  // it snaps ahead again — a real, noticed "lagging" look during playback.
  // The midpoint doesn't fix that (the rail still only moves in per-beat
  // jumps, unlike the pill), but it halves the worst-case mismatch: ahead by
  // half a beat's width right at the start, behind by half a beat's width
  // right at the end, instead of a full beat's width of lag every time.
  function committedRailFraction(barIdx: number, colIdx: number): number {
    return (colIdx + 0.5) / barsRef.current[barIdx].length;
  }

  // Places a rail dot in real page coordinates exactly like
  // playheadRef/ghostRef, not per bar (see railThumbRef's own comment for
  // why). `fraction` can be continuous (a drag) or discrete (a beat).
  function positionRailDot(dot: HTMLDivElement | null, barIdx: number, fraction: number) {
    const barWidth = barsRef.current[barIdx].length * COL_W;
    const p = dot && barPoint(barIdx, fraction * barWidth, RAIL_Y + SEEK_RAIL_VISUAL_HEIGHT / 2);
    if (!dot || !p) return;
    dot.style.transform = `translate(${p.x}px, ${p.y}px)`;
    dot.style.setProperty("opacity", "1");
  }

  /** The solid dot: only ever a committed, playing position. */
  function positionRailThumb(barIdx: number, fraction: number) {
    positionRailDot(railThumbRef.current, barIdx, fraction);
  }

  function hideRailThumb() {
    railThumbRef.current?.style.setProperty("opacity", "0");
  }

  /** The hollow dot: where a hover or drag would land. */
  function positionHoverDot(barIdx: number, fraction: number) {
    positionRailDot(railHoverDotRef.current, barIdx, fraction);
  }

  function hideHoverDot() {
    railHoverDotRef.current?.style.setProperty("opacity", "0");
  }

  function showGhostAt(location: BeatLocation) {
    const ghost = ghostRef.current;
    if (ghost) positionOverlay(ghost, location);
  }

  function hideGhost() {
    ghostRef.current?.style.setProperty("opacity", "0");
  }

  // The rail is a smooth drag surface but seeking only ever lands on a
  // beat — this is the "which beat is the pointer nearest" resolver for
  // both the ghost preview and the eventual seek commit. Deliberately NOT
  // plain 2D nearest-rect distance: with bars wrapping into multiple rows,
  // that makes a drag moving right past a row's last bar "stick" there
  // instead of continuing into the next row, since the last bar is
  // physically closer by raw distance than the next row's first bar. This
  // instead treats it the way text selection treats wrapped lines: find the
  // row nearest the pointer's Y, then within that row either locate the
  // bar under the pointer's X or, if the pointer is past either end of the
  // row, wrap to the adjacent beat in chronological (bar/beat) order — not
  // just clamp at that row's own edge.
  // The loop, first note first, and every beat in playing order (for the
  // handles' keyboard steps and aria values).
  const orderedLoop = loop && (compareBeats(loop.start, loop.end) <= 0 ? loop : { start: loop.end, end: loop.start });
  const flatBeats: BeatLocation[] = bars.flatMap((bar, barIdx) => bar.map((_, colIdx) => ({ barIdx, colIdx })));
  const flatIndex = (at: BeatLocation) => flatBeats.findIndex((b) => b.barIdx === at.barIdx && b.colIdx === at.colIdx);

  /** Moves one end of the loop, never past the other (they can meet: a one-note loop). */
  function moveLoopEdge(which: "start" | "end", to: BeatLocation) {
    if (!orderedLoop || !onLoopChange) return;
    if (which === "start") onLoopChange({ start: compareBeats(to, orderedLoop.end) > 0 ? orderedLoop.end : to, end: orderedLoop.end });
    else onLoopChange({ start: orderedLoop.start, end: compareBeats(to, orderedLoop.start) < 0 ? orderedLoop.start : to });
  }

  // A loop handle's drag. Listened for on the window, not the handle: as the
  // handle crosses into another bar it's redrawn inside that bar's <svg>, a
  // new element, and a capture held by the old one would let go mid-drag
  // (the faster the drag, the sooner). The note under the pointer comes from
  // the bar <svg>s, which carry their bar and beat count; between lines or
  // past an edge, the nearest bar (rows first) still gives an answer.
  function handleLoopDragStart(e: ReactPointerEvent, which: "start" | "end") {
    e.stopPropagation();
    e.preventDefault(); // no text selection or native drag while the handle moves
    // The whole renderer, not the handle's own bar: each bar sits in its own
    // wrapper (with its chord row), and the drag must reach every bar.
    const container = (e.currentTarget as Element).closest(".tab-renderer");
    if (!container) return;
    const pointerId = e.pointerId;
    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const at = nearestNoteIn(container, event.clientX, event.clientY);
      if (at) moveLoopEdge(which, at);
    };
    const onEnd = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  }

  function nearestBeatAtPoint(clientX: number, clientY: number): { barIdx: number; colIdx: number; fraction: number } | null {
    const entries = Array.from(svgRefs.current.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([barIdx, svg]) => ({ barIdx, rect: svg.getBoundingClientRect() }));
    if (entries.length === 0) return null;

    const rows: (typeof entries)[] = [];
    for (const entry of entries) {
      const row = rows[rows.length - 1];
      if (row && Math.abs(row[0].rect.top - entry.rect.top) < 2) row.push(entry);
      else rows.push([entry]);
    }

    let targetRow = rows[0];
    let bestRowDist = Infinity;
    for (const row of rows) {
      const { top, bottom } = row[0].rect;
      const dist = clientY < top ? top - clientY : clientY > bottom ? clientY - bottom : 0;
      if (dist < bestRowDist) {
        bestRowDist = dist;
        targetRow = row;
      }
    }
    const rowIndex = rows.indexOf(targetRow);
    const first = targetRow[0];
    const last = targetRow[targetRow.length - 1];

    if (clientX < first.rect.left) {
      const prevRow = rows[rowIndex - 1];
      if (prevRow) {
        const prevBar = prevRow[prevRow.length - 1];
        return { barIdx: prevBar.barIdx, colIdx: barsRef.current[prevBar.barIdx].length - 1, fraction: 1 };
      }
      return { barIdx: first.barIdx, colIdx: 0, fraction: 0 };
    }
    if (clientX > last.rect.right) {
      const nextRow = rows[rowIndex + 1];
      if (nextRow) return { barIdx: nextRow[0].barIdx, colIdx: 0, fraction: 0 };
      return { barIdx: last.barIdx, colIdx: barsRef.current[last.barIdx].length - 1, fraction: 1 };
    }

    const target = targetRow.find((e) => clientX >= e.rect.left && clientX <= e.rect.right) ?? last;
    const fraction = Math.min(1, Math.max(0, (clientX - target.rect.left) / target.rect.width));
    const targetBarLength = barsRef.current[target.barIdx].length;
    const colIdx = Math.min(targetBarLength - 1, Math.max(0, Math.round(fraction * targetBarLength)));
    return { barIdx: target.barIdx, colIdx, fraction };
  }

  // Every way a seek can actually commit (rail pointerup, a plain click with
  // no real drag, keyboard Enter/Space) routes through here — the one place
  // that both hides the ghost and fires onSeek, so a leftover hover/drag
  // preview can never survive a commit no matter which input path triggered
  // it. Discovered live: onClick and onPointerUp can each fire somewhat
  // independently depending on the input method, and a version that only
  // hid the ghost inside the pointerup handler left it stuck on screen when
  // a commit arrived via onClick instead.
  function commitSeek(location: BeatLocation) {
    hideGhost();
    hideHoverDot();
    onSeek?.(location);
    // A clicked (or keyboard-activated) rail segment stays the focused
    // element in Chrome afterward — so a later, unrelated Space press meant
    // for the global play/pause shortcut (app/tablatura/page.tsx) lands on
    // THIS element first and re-fires its own onKeyDown, silently re-
    // seeking back to this exact spot before the page's own handler even
    // runs. Blurring whatever's focused right after a seek commits means
    // there's nothing left to catch that later keypress — same fix applied
    // in openPopup below for the same reason.
    (document.activeElement as HTMLElement | SVGElement | null)?.blur?.();
  }

  // Ghost + hover dot together, snapped to the exact beat pressed — the
  // hover dot then tracks continuously via handleRailDragMove. The playing
  // (solid) dot stays put until the seek actually commits.
  function handleRailDragStart(e: ReactPointerEvent, barIdx: number, colIdx: number) {
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    draggingRef.current = true;
    pointerHandledRef.current = false;
    showGhostAt({ barIdx, colIdx });
    positionHoverDot(barIdx, committedRailFraction(barIdx, colIdx));
  }

  function handleRailDragMove(e: ReactPointerEvent) {
    const result = nearestBeatAtPoint(e.clientX, e.clientY);
    if (!result) return;
    showGhostAt({ barIdx: result.barIdx, colIdx: result.colIdx });
    positionHoverDot(result.barIdx, result.fraction);
  }

  // commit=false is a cancelled gesture (e.g. a touch scroll interrupting
  // the drag) — clean up without seeking, since the event's own coordinates
  // at that point aren't a deliberate choice by the user.
  function handleRailDragEnd(e: ReactPointerEvent, commit: boolean) {
    draggingRef.current = false;
    pointerHandledRef.current = true;
    if (!commit) {
      hideGhost();
      hideHoverDot();
      return;
    }
    const result = nearestBeatAtPoint(e.clientX, e.clientY);
    if (result) commitSeek({ barIdx: result.barIdx, colIdx: result.colIdx });
    else {
      hideGhost();
      hideHoverDot();
    }
  }

  useImperativeHandle(
    ref,
    () => ({
      setPlayheadPosition(location, animate = false) {
        const overlay = playheadRef.current;
        if (!overlay) return;
        if (!location) {
          overlay.style.setProperty("opacity", "0");
          activeBarRef.current = null;
          currentLocationRef.current = null;
          highlightLabel(null);
          updateRailFill(-1, 0);
          hideRailThumb();
          playheadCreepRef.current?.style.setProperty("transform", "translateX(0px)");
          return;
        }
        // animate=false (every natural playback tick) must snap the outer
        // element instantly instead of easing — the within-beat creep (see
        // setPlayheadProgress) already delivers continuous, real-time-
        // accurate motion across the WHOLE beat, so an eased jump layered on
        // top of that at the boundary double-animates the same handoff: the
        // outer would start easing from its own last (stale, pre-creep)
        // value in the same frame the creep resets to 0, and the combined
        // position would visibly snap back by one COL_W before gliding
        // forward to where it already visually was. Only an explicit
        // seek() passes animate=true — a genuine relocation with no creep
        // already covering the distance, where the existing glide is still
        // exactly right. Toggling transitionProperty specifically (not the
        // transition shorthand) leaves .playhead-rect's own opacity fade
        // (the pill appearing on first play()) transitioning unconditionally
        // — that fade has nothing to do with this and must never be gated
        // by it.
        overlay.style.transitionProperty = animate ? "" : "opacity";
        if (!positionOverlay(overlay, location)) return;
        playheadCreepRef.current?.style.setProperty("transform", "translateX(0px)");
        if (followRef.current && location.barIdx !== activeBarRef.current) scrollToBar(location.barIdx);
        activeBarRef.current = location.barIdx;
        currentLocationRef.current = location;
        highlightLabel(location);
        const fraction = committedRailFraction(location.barIdx, location.colIdx);
        updateRailFill(location.barIdx, fraction);
        positionRailThumb(location.barIdx, fraction);
      },
      // Every frame during playback, regardless of whether the beat itself
      // changed — moves just the inner element within its own COL_W slot,
      // never transitioned (see playheadCreepRef's own comment for why).
      // Skipped entirely under reduced motion, same "drop transform motion,
      // keep opacity" rule .ghost-rect already follows — this is decorative
      // motion, not essential to comprehension, and the beat-to-beat
      // relocation itself already collapses to instant under that setting
      // via the existing CSS rule.
      setPlayheadProgress(progress) {
        const creep = playheadCreepRef.current;
        if (!creep || reducedMotionRef.current) return;
        creep.style.transform = `translateX(${progress.fraction * COL_W}px)`;
      },
    }),
    // Every helper called above only reads refs (positionRailThumb goes
    // through positionRailDot, which the rule can't see is ref-only), so
    // the handle is safe to build once at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function cancelHoverClose() {
    if (hoverCloseTimer.current !== null) {
      clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
  }

  function scheduleHoverClose() {
    cancelHoverClose();
    hoverCloseTimer.current = setTimeout(() => setClosing(true), HOVER_CLOSE_DELAY);
  }

  useEffect(() => cancelHoverClose, []);

  // Everything that makes a mark open a popup — shared by the digit, the
  // bend arrow, the vibrato mark and the chord names above the bars. Hover
  // only on a real mouse; a hover-opened popup closes itself on leave
  // (scheduled, so the pointer can still reach the popup to read or scroll
  // it — its own onMouseEnter cancels that). Click/keyboard-opened ones need
  // Escape or an outside click.
  function triggerProps(ariaLabel: string, triggerId: string, what: PopupContent) {
    return {
      role: "button",
      tabIndex: 0,
      "aria-label": ariaLabel,
      style: { cursor: "pointer" },
      onClick: (e: ReactMouseEvent<Element>) => openPopup(what, e.currentTarget, "click", triggerId),
      onKeyDown: (e: ReactKeyboardEvent<Element>) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openPopup(what, e.currentTarget, "click", triggerId);
        }
      },
      onMouseEnter: (e: ReactMouseEvent<Element>) => {
        // Not while playing: a drifting mouse would keep popping popups over
        // the tab being followed. Click still opens one — that's deliberate.
        if (!playing && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
          openPopup(what, e.currentTarget, "hover", triggerId);
        }
      },
      onMouseLeave: () => {
        if (selected?.openedVia === "hover" && selected.triggerId === triggerId) scheduleHoverClose();
      },
    };
  }

  function popupTrigger(note: TabNote, triggerId: string) {
    return triggerProps(noteAriaLabel(note, t, locale), triggerId, { note });
  }

  // A label above the bars. A chord name: its diagram, and the next chord's
  // smaller beside it with how hard the change is. A position: the stretch
  // it covers drawn on the neck, every spot with its finger.
  function labelPopup(index: number) {
    const label = labels[index];
    if (!label) return null;
    if (label.kind === "position") return <NeckMap windows={passageWindows(tab, label.from, label.to)} />;
    const next = labels.slice(index + 1).find((l) => l.kind === "chord");
    return (
      <div className="flex items-center justify-center gap-3">
        <ChordDiagram chord={label.chord} size={110} />
        {next?.kind === "chord" && (
          <>
            <TransitionBadge difficulty={transitionDifficulty(label.chord, next.chord)} />
            <ChordDiagram chord={next.chord} size={72} />
          </>
        )}
      </div>
    );
  }

  // Each label's bar, column (from the beat it starts on) and line. A name
  // wider than the room before the next label (a chord on every beat,
  // "G#sus4" then "Bbm") drops to a second line instead of overlapping, like
  // staggered lyrics. Bars sit flush, so this runs across bar lines too.
  // ponytail: widths estimated from the character count, not measured;
  // measure the DOM if a font makes the estimate visibly wrong.
  const labelText = (label: RowLabel) => (label.kind === "chord" ? formatChord(label.chord.name, notation) : roman(label.hand));
  const labelsByBar = new Map<number, { label: RowLabel; index: number; colIdx: number; line: number }[]>();
  const where = new Map(bars.flatMap((bar, barIdx) => bar.map((beat, colIdx) => [beat.position, { barIdx, colIdx }] as const)));
  const barStart = bars.map((_, i) => bars.slice(0, i).reduce((sum, bar) => sum + bar.length * COL_W, 0));
  const lineEnd = [-Infinity, -Infinity];
  labels.forEach((label, index) => {
    const at = where.get(label.from);
    if (!at) return;
    const x = barStart[at.barIdx] + at.colIdx * COL_W;
    const line = x >= lineEnd[0] ? 0 : x >= lineEnd[1] ? 1 : 0;
    lineEnd[line] = x + 4 + labelText(label).length * (label.kind === "chord" ? 8 : 7) + 4;
    labelsByBar.set(at.barIdx, [...(labelsByBar.get(at.barIdx) ?? []), { label, index, colIdx: at.colIdx, line }]);
  });
  const twoLines = [...labelsByBar.values()].some((list) => list.some((l) => l.line === 1));

  function openPopup(what: PopupContent, target: Element, openedVia: Selected["openedVia"], triggerId: string) {
    if (what.note && what.note.techniques.length === 0) return;
    cancelHoverClose();
    const rect = target.getBoundingClientRect();
    setClosing(false);
    // A chord name is wider than a digit: centre the popup on it.
    const x = what.label !== undefined ? rect.x + rect.width / 2 : rect.x;
    // A click/keyboard-opened popup takes focus itself (TechniquePopup's
    // takeFocus), which also leaves the note unfocused, so a later Space
    // reaches the page's play/pause shortcut instead of re-opening it.
    setSelected({ ...what, anchor: { x, top: rect.top, bottom: rect.bottom }, openedVia, triggerId });
  }

  return (
    // One <svg> per bar, laid out with plain CSS flex-wrap — the browser's
    // own layout engine decides how many bars fit per line, live, on any
    // width, with no JS measurement and no re-render on resize. The only
    // real constraint (a bar can't be split across two lines) comes for
    // free: flex-wrap never splits a single flex item across a wrap.
    // No gap-x: bars sit flush so the string lines read as one continuous
    // staff, with only each bar's own tick marking the seam.
    // w-fit + max-w-full + mx-auto (not justify-center): a short tab's box
    // shrinks to its own content and centers under the input, same as
    // before this fix — but a tab wide enough to hit the max-width cap
    // gets pinned to that full width, so flex-wrap's default (flex-start)
    // aligns every wrapped line to the same left edge. justify-center
    // would've centered each wrapped line's own content independently
    // again, reintroducing the exact cross-line misalignment fixed earlier.
    <div
      ref={wrapperRef}
      role="group"
      aria-label={t("tab.renderAriaLabel")}
      // tab-renderer: a pure CSS targeting hook, not a style — see its own
      // rule in globals.css (search "tab-renderer") for why this specific
      // subtree needs to opt out of the global theme-switch transition.
      className="tab-renderer relative flex w-fit max-w-full mx-auto flex-wrap gap-y-4"
    >
      {/* Playhead — one shared overlay, not one per bar (see the refs'
          own comment above for why). The outer div is a pure positioning
          anchor (transform + opacity only, in page coordinates computed
          fresh on every setPlayheadPosition call); the inner div carries
          the actual visible pill and its own separate within-beat creep
          transform (see playheadCreepRef's own comment for why these are
          split). pointer-events-none since it's a pure visual overlay
          sitting on top of real, clickable note content. */}
      <div ref={playheadRef} aria-hidden className="playhead-rect pointer-events-none absolute left-0 top-0 origin-top-left" style={{ opacity: 0 }}>
        <div
          ref={playheadCreepRef}
          style={{
            width: COL_W,
            height: PLAYHEAD_HEIGHT,
            borderRadius: COL_W / 2,
            // The highlight's own constant translucency lives in the color
            // itself (color-mix, an HTML div's equivalent of the SVG
            // version's fill-opacity) — kept separate from the OUTER
            // element's own opacity, which is the JS-driven show/hide
            // toggle and needs to go all the way to 0, not just fade to
            // this tint.
            backgroundColor: "color-mix(in srgb, var(--accent) 15%, transparent)",
          }}
        />
      </div>
      {/* Ghost preview — shows exactly which beat a rail hover/drag is
          about to land on. Same shape as the real playhead, hollow instead
          of solid so the two are never mistaken for each other; position is
          always instant (no glide), since its whole purpose is precise
          "right now" feedback, not a smooth transition. */}
      <div
        ref={ghostRef}
        aria-hidden
        className="ghost-rect pointer-events-none absolute left-0 top-0 origin-top-left"
        style={{
          width: COL_W,
          height: PLAYHEAD_HEIGHT,
          borderRadius: COL_W / 2,
          background: "transparent",
          border: "1.5px solid var(--accent)",
          boxSizing: "border-box",
          opacity: 0,
        }}
      />
      {/* The rail's own thumb — one dot, not one per bar (see railThumbRef's
          own comment for why). Solid: only ever the committed, playing
          position. Hover/drag previews use the hollow dot below. */}
      <div
        ref={railThumbRef}
        aria-hidden
        className="rail-thumb-dot pointer-events-none absolute left-0 top-0"
        style={{
          width: RAIL_THUMB_SIZE,
          height: RAIL_THUMB_SIZE,
          marginLeft: -RAIL_THUMB_SIZE / 2,
          marginTop: -RAIL_THUMB_SIZE / 2,
          borderRadius: "50%",
          backgroundColor: "var(--accent)",
          opacity: 0,
        }}
      />
      {/* Hover/drag preview dot — hollow, like the ghost pill, so "where I'd
          land" never reads as "what's playing." Filled with the page
          background so the rail doesn't show through the ring. */}
      <div
        ref={railHoverDotRef}
        aria-hidden
        className="rail-hover-dot pointer-events-none absolute left-0 top-0"
        style={{
          width: RAIL_THUMB_SIZE,
          height: RAIL_THUMB_SIZE,
          marginLeft: -RAIL_THUMB_SIZE / 2,
          marginTop: -RAIL_THUMB_SIZE / 2,
          borderRadius: "50%",
          backgroundColor: "var(--background)",
          border: "1.5px solid var(--accent)",
          boxSizing: "border-box",
          opacity: 0,
        }}
      />
      {bars.map((bar, barIdx) => {
        // No left/right padding constant here on purpose: the first and
        // last note of a bar sit half a slot in from its own edges (see
        // the note `x` below), so a bar's own width is exactly enough
        // slots — and when two bars sit flush (no gap-x), the space from
        // one bar's last note to the next bar's first note comes out to
        // exactly one COL_W, identical to the spacing between any two
        // notes inside a bar. Any extra margin here would make that seam
        // look wider than the internal spacing.
        const width = bar.length * COL_W;
        // BEND_HEADROOM only on top — a bend's arrow (up OR down, see
        // renderBendArrow) only ever needs room above the string lines, so
        // the bottom margin stays exactly what it was.
        const topOffset = PAD_Y + BEND_HEADROOM;
        // BAR_HEIGHT (notation) plus the seek rail's own reserved band
        // below it — strictly additional space, BAR_HEIGHT itself (used
        // elsewhere for the playhead/ghost overlays' height) is unchanged.
        const height = TAB_SVG_HEIGHT;
        const isFinalBar = barIdx === bars.length - 1;
        // A wide bar cut into pieces (lib/groupIntoBars.ts): no bar line
        // until its last piece. Bar-less text is all `bar: 0`, so it keeps its ticks.
        const continues = hasBarLines && bars[barIdx + 1]?.[0].bar === bar[0].bar;

        // One arrow per beat per direction, not per bent note — two notes
        // bending together in the same beat (a double-stop bend, almost
        // always the same amount) share a single arrow instead of each
        // getting their own; direction is "up" for a bend rising to its
        // peak (the common case) or "down" for one arriving already at a
        // peak and releasing (Guitar Pro's Release/PrebendRelease — see
        // TabNote.bendReleasing). Its shaft reaches down to the LOWEST (up)
        // or up to the HIGHEST (down — there isn't one here, but kept
        // symmetric) of the group's own notes, so the same line still reads
        // as pointing at every one of them, not just the one it's flush
        // against. Hovering/clicking it opens the same popup as its note —
        // it isn't pure decoration, the same way the note's own digit
        // isn't. Bend only: the arrow is an unambiguous request for bend
        // info, the note's other techniques open from their own marks (see
        // withTechniques). Plain SVG shapes throughout, not a Unicode arrow
        // character: those render inconsistently across platforms/fonts,
        // exactly what this app already avoids elsewhere (drawn icons,
        // never emoji or glyphs).
        function renderBendArrow(colIdx: number, noteX: number, notes: TabNote[], beatNotes: TabNote[], direction: "up" | "down") {
          if (notes.length === 0) return null;
          const lowestBentY = Math.max(...notes.map((n) => topOffset + (5 - n.string) * STRING_GAP));
          const edgeY = lowestBentY - CUTOUT_R - 2;
          const representativeNote = withTechniques(notes[0], (s) => s === "b");
          // A note above the lowest bent one that isn't bent itself: the
          // centre shaft would run through it, so the arrow goes beside.
          const beside = beatNotes.some((n) => !notes.includes(n) && topOffset + (5 - n.string) * STRING_GAP < lowestBentY);
          const x = beside ? noteX + BEND_SIDE_OFFSET : noteX;
          // The label stays inside this bar's own <svg>, which clips at its right edge.
          const labelX = Math.min(x, width - 12);

          const shaftTopY = direction === "up" ? BEND_ARROWHEAD_BASE_Y : BEND_ARROWHEAD_TIP_Y;
          const arrowheadTipY = direction === "up" ? BEND_ARROWHEAD_TIP_Y : edgeY;
          const arrowheadBaseY = direction === "up" ? BEND_ARROWHEAD_BASE_Y : edgeY - 4;
          const shaftBottomY = direction === "up" ? edgeY : arrowheadBaseY;
          const rectTop = direction === "up" ? BEND_LABEL_Y - 9 : shaftTopY - 4;
          const rectBottom = direction === "up" ? shaftBottomY : arrowheadTipY;
          // Only relevant for "down" — where this release curve connects
          // back to, if anywhere (see findPrecedingBendColIdx's own
          // comment). null falls back to a plain arrow instead of a curve.
          const precedingBendColIdx =
            direction === "down" ? findPrecedingBendColIdx(bar, colIdx, representativeNote.string) : null;

          return (
            <g
              key={`${barIdx}-${colIdx}-bend-${direction}`}
              {...popupTrigger(representativeNote, `${barIdx}-${colIdx}-bend-${direction}`)}
            >
              {/* Wider than the visible 1.5px shaft — a hairline is too thin
                  to reliably hover; this invisible rect is the real hit
                  target. Kept narrower than COL_W (32) on purpose, so it
                  can't reach into a neighboring beat's own hover zone. */}
              <rect x={x - 13} y={rectTop} width={26} height={rectBottom - rectTop} fill="transparent" />
              {precedingBendColIdx !== null ? (
                // Connects back to the rising arrow found above: starts a
                // small gap down-right of its own tip, control point
                // directly above the landing point and level with the
                // start — that's what makes the curve go right first, then
                // arc down into the note, instead of a diagonal line.
                <path
                  d={`M ${precedingBendColIdx * COL_W + COL_W / 2 + BEND_RELEASE_GAP} ${BEND_ARROWHEAD_TIP_Y + BEND_RELEASE_GAP} Q ${x} ${BEND_ARROWHEAD_TIP_Y} ${x} ${arrowheadBaseY}`}
                  stroke="var(--accent)"
                  strokeWidth={1.5}
                  fill="none"
                />
              ) : beside && direction === "up" ? (
                // Leaves the bent digit's right side, turns up beside the column.
                <path
                  d={`M ${noteX + 7} ${lowestBentY - 1} Q ${x} ${lowestBentY - 1} ${x} ${lowestBentY - 9} L ${x} ${shaftTopY}`}
                  stroke="var(--accent)"
                  strokeWidth={1.5}
                  fill="none"
                />
              ) : (
                <line x1={x} y1={shaftTopY} x2={x} y2={shaftBottomY} stroke="var(--accent)" strokeWidth={1.5} />
              )}
              <polygon
                points={`${x - 3},${arrowheadBaseY} ${x + 3},${arrowheadBaseY} ${x},${arrowheadTipY}`}
                fill="var(--accent)"
              />
              {direction === "up" && (
                <text x={labelX} y={BEND_LABEL_Y} textAnchor="middle" fontSize={9} fill="var(--accent)">
                  {bendGroupLabel(notes.map((n) => n.bendAmount!))}
                </text>
              )}
            </g>
          );
        }

        // This bar's share of the loop: which of its columns, and whether the
        // loop's first or last note is here (where its handles go).
        const loopSpan =
          orderedLoop && barIdx >= orderedLoop.start.barIdx && barIdx <= orderedLoop.end.barIdx
            ? {
                from: barIdx === orderedLoop.start.barIdx ? orderedLoop.start.colIdx : 0,
                to: barIdx === orderedLoop.end.barIdx ? orderedLoop.end.colIdx : bar.length - 1,
                startsHere: barIdx === orderedLoop.start.barIdx,
                endsHere: barIdx === orderedLoop.end.barIdx,
              }
            : null;

        // "P.M. - - - -┐" over each run of palm-muted beats in this bar (see
        // PM_LABEL_WIDTH). Drawn after the beats so it stays hoverable over
        // their seek rects. Per bar: a run that carries on into the next bar
        // starts again there with its own "P.M.".
        function palmMuteMarks() {
          const muted = bar.map((beat) => beat.notes.some((n) => n.techniques.includes("PM")));
          const labelled = bar.map((beat) => beat.notes.some((n) => harmonicNoteLabel(n) != null));
          const marks: ReactNode[] = [];
          let col = 0;
          while (col < bar.length) {
            if (!muted[col]) {
              col++;
              continue;
            }
            let end = col;
            while (end + 1 < bar.length && muted[end + 1]) end++;
            const labelCol = [...Array(end - col + 1).keys()].map((i) => col + i).find((c) => !labelled[c]);
            if (labelCol !== undefined) {
              const labelX = labelCol * COL_W + 3;
              const note = bar[labelCol].notes.find((n) => n.techniques.includes("PM"))!;
              marks.push(
                <text
                  key={`${barIdx}-${col}-pm`}
                  x={labelX}
                  y={HARMONIC_LABEL_Y}
                  fontSize={9}
                  fill="var(--accent)"
                  {...popupTrigger(withTechniques(note, (s) => s === "PM"), `${barIdx}-${col}-pm`)}
                >
                  P.M.
                </text>,
              );
              // Dashes per column, skipping any column a harmonic label holds.
              for (let c = labelCol; c <= end; c++) {
                if (labelled[c]) continue;
                const from = c === labelCol ? labelX + PM_LABEL_WIDTH + 2 : c * COL_W;
                const to = c === end ? (c + 1) * COL_W - 3 : (c + 1) * COL_W;
                if (to - from > 3) {
                  marks.push(
                    <line key={`${barIdx}-${c}-pm-dash`} x1={from} x2={to} y1={HARMONIC_LABEL_Y - 3} y2={HARMONIC_LABEL_Y - 3} stroke="var(--accent)" strokeWidth={1} strokeDasharray="3 2" />,
                  );
                }
              }
              if (end > labelCol && !labelled[end]) {
                const tickX = (end + 1) * COL_W - 3;
                marks.push(
                  <line key={`${barIdx}-${end}-pm-end`} x1={tickX} x2={tickX} y1={HARMONIC_LABEL_Y - 3} y2={HARMONIC_LABEL_Y + 1} stroke="var(--accent)" strokeWidth={1} />,
                );
              }
            }
            col = end + 1;
          }
          return marks;
        }

        // The row above this bar: chord names (hover or click for the
        // diagram) and hand positions. Every bar gets it when any bar has a
        // label, so the staves stay aligned across a wrapped line.
        function renderRow() {
          return (
          <div className={`relative ${twoLines ? "h-11" : "h-6"}`} style={{ width }}>
            {(labelsByBar.get(barIdx) ?? []).map(({ label, index, colIdx, line }) => {
              const style = { left: colIdx * COL_W + 4, top: line * 20 };
              const base = "absolute whitespace-nowrap text-muted transition-colors data-active:text-accent";
              if (label.kind === "chord") {
                const name = labelText(label);
                return (
                  <button
                    key={index}
                    data-label={index}
                    type="button"
                    {...triggerProps(t("tab.chordLabel", { name }), `label-${index}`, { label: index })}
                    style={style}
                    className={`${base} cursor-pointer text-sm font-medium hover-fine:text-accent`}
                  >
                    {name}
                  </button>
                );
              }
              const numeral = labelText(label);
              return (
                <button
                  key={index}
                  data-label={index}
                  type="button"
                  {...triggerProps(t("tab.positionLabel", { numeral, fret: String(label.hand) }), `label-${index}`, { label: index })}
                  style={style}
                  className={`${base} cursor-pointer font-mono text-xs leading-5 hover-fine:text-accent`}
                >
                  {numeral}
                </button>
              );
            })}
          </div>
          );
        }

        return (
          <div key={barIdx} className="flex flex-col">
            {labels.length > 0 && renderRow()}
          <svg
            ref={(el) => {
              if (el) svgRefs.current.set(barIdx, el);
              else svgRefs.current.delete(barIdx);
            }}
            data-bar={barIdx}
            data-beats={bar.length}
            viewBox={`0 0 ${width} ${height}`}
            width={width}
            height={height}
            className="text-foreground"
          >
            {/* The practice loop: a soft accent band over exactly the looped
                notes' columns. Across flush bars it reads as one band. */}
            {loopSpan && (
              <rect
                x={loopSpan.from * COL_W}
                y={PLAYHEAD_Y_OFFSET}
                width={(loopSpan.to - loopSpan.from + 1) * COL_W}
                height={PLAYHEAD_HEIGHT}
                fill="var(--accent)"
                fillOpacity={0.08}
              />
            )}
            {[0, 1, 2, 3, 4, 5].map((string) => (
              <line
                key={string}
                x1={0}
                x2={width}
                y1={topOffset + (5 - string) * STRING_GAP}
                y2={topOffset + (5 - string) * STRING_GAP}
                // --line (a hairline divider/border color) was too close to
                // --background to read as a string; plain currentColor
                // (full --foreground, FretboardGrid's own choice) turned out
                // too strong here, since these lines run the full width of
                // the bar behind every note instead of a few short segments
                // in a small diagram. --muted is the same "clearly visible,
                // not the loudest thing on screen" token already used for
                // secondary text throughout the app.
                stroke="var(--muted)"
                strokeWidth={1}
              />
            ))}

            {/* This bar's own closing tick, always at its own right edge —
                every bar closes itself now, no cross-bar lookup needed.
                The one tick that closes the WHOLE tab (not just this bar)
                is drawn heavier, the way a final bar line reads in real
                notation — every other bar's tick is an ordinary boundary,
                not an ending, and should read that way. */}
            {!continues && (
              <line
                x1={width}
                x2={width}
                y1={topOffset}
                y2={topOffset + 5 * STRING_GAP}
                stroke="var(--muted)"
                strokeWidth={isFinalBar ? 2.5 : 1}
              />
            )}

            {bar.flatMap((beat, colIdx) => {
              // Every beat gets the same COL_W slot, regardless of how many
              // raw source-text columns separated it from the previous one
              // — a beat is a rhythmic time-step here, not a proportional
              // copy of the ASCII source's own spacing (same reason sheet
              // music doesn't stretch a note's position to match how far
              // apart two characters happened to be typed). Inserting a
              // note at a genuinely new column adds one more beat into this
              // sequence, which is why every later note shifts over by
              // exactly one slot — that's this reflow working as intended,
              // not a positioning bug.
              const x = colIdx * COL_W + COL_W / 2;
              const risingNotes = beat.notes.filter((n) => n.bendAmount != null && !n.bendReleasing);
              const releasingNotes = beat.notes.filter((n) => n.bendAmount != null && n.bendReleasing);
              // One mark per beat, not per note — see VIBRATO_Y's own
              // comment for why it lives above the staff instead of beside
              // the digit, and why it's shared rather than drawn once per
              // vibrato'd note in a chord.
              // Opens vibrato alone (see withTechniques) — the digit's own
              // popup leaves it out. The hit rect stops just above the bend
              // label's own hit area (BEND_LABEL_Y - 9) so the two never overlap.
              const vibratoNote = beat.notes.find((n) => n.techniques.includes("~"));
              const vibratoMark = vibratoNote ? (
                <g
                  key={`${barIdx}-${colIdx}-vibrato`}
                  {...popupTrigger(withTechniques(vibratoNote, (s) => s === "~"), `${barIdx}-${colIdx}-vibrato`)}
                >
                  <rect x={x - 13} y={VIBRATO_Y - 6} width={26} height={BEND_LABEL_Y - 9 - (VIBRATO_Y - 6)} fill="transparent" />
                  <path
                    d={`M ${x - 4} ${VIBRATO_Y} Q ${x - 2} ${VIBRATO_Y - 2.5} ${x} ${VIBRATO_Y} Q ${x + 2} ${VIBRATO_Y + 2.5} ${x + 4} ${VIBRATO_Y}`}
                    stroke="var(--accent)"
                    strokeWidth={1.5}
                    fill="none"
                  />
                </g>
              ) : null;

              // A strummed chord: a thin, faint arrow just left of the
              // column, spanning its notes and pointing the way the hand
              // moves: down for a downstroke, as strumming charts draw it.
              // Left of the notes and in muted ink, never the accent, so it
              // can't be read as a bend arrow.
              const strumMark = beat.strum
                ? (() => {
                    const ys = beat.notes.map((n) => topOffset + (5 - n.string) * STRING_GAP);
                    const top = Math.min(...ys) - 5;
                    const bottom = Math.max(...ys) + 5;
                    const ax = x - STRUM_ARROW_X;
                    const tip = beat.strum === "down" ? bottom : top;
                    const back = beat.strum === "down" ? -3 : 3;
                    return (
                      <g key={`${barIdx}-${colIdx}-strum`} stroke="var(--muted)" strokeWidth={1} fill="none" opacity={0.7}>
                        <title>{t(beat.strum === "down" ? "tab.strumDown" : "tab.strumUp")}</title>
                        <line x1={ax} y1={top} x2={ax} y2={bottom} />
                        <polyline points={`${ax - 2.5},${tip + back} ${ax},${tip} ${ax + 2.5},${tip + back}`} />
                      </g>
                    );
                  })()
                : null;

              // One label per beat, not per note — same "shared, not
              // per-note" reasoning as the bend arrow and vibrato mark
              // above. A chord with two different harmonic types stacked on
              // the same beat is a real edge case Guitar Pro can produce,
              // but rare enough that showing just the first one found is an
              // acceptable simplification — the note's own popup still
              // lists every technique it actually carries.
              const harmonicNotes = beat.notes.filter((n) => harmonicNoteLabel(n) != null);
              const hasBend = risingNotes.length > 0 || releasingNotes.length > 0;
              // Clamped, not just the fixed offset — this bar's own <svg>
              // clips at its own right edge (width), and a beat near the end
              // of a bar leaves less than COL_W/2 of room to grow into.
              // Shrinks toward 0 (starting flush at the note's own center,
              // never past it) rather than ever going negative into the
              // shaft's own x — see HARMONIC_LABEL_BEND_OFFSET_X's own
              // comment for why this is usually the last beat of a bar.
              const harmonicOffsetX = Math.max(
                0,
                Math.min(HARMONIC_LABEL_BEND_OFFSET_X, width - x - HARMONIC_LABEL_WIDTH),
              );
              const harmonicMark = harmonicNotes.length > 0 ? (
                <text
                  key={`${barIdx}-${colIdx}-harmonic`}
                  x={hasBend ? x + harmonicOffsetX : x}
                  y={HARMONIC_LABEL_Y}
                  textAnchor={hasBend ? "start" : "middle"}
                  fontSize={9}
                  fill="var(--accent)"
                >
                  {harmonicNoteLabel(harmonicNotes[0])}
                </text>
              ) : null;

              // Extra, secondary seek path — clicking the notation itself,
              // not just the dedicated rail below. Painted first (furthest
              // back), so any note/bend-arrow hit-target painted after it
              // still wins a click that lands on them — same "paint order
              // settles hit priority" trick used elsewhere in this file
              // (arrows painted behind notes). A click anywhere else in this
              // column (blank space, a non-technique note) falls through to
              // this and seeks instead. The rail is the reliable, "can't
              // miss" way to seek; this is a bonus convenience layered on
              // top of it, not a replacement.
              const seekThroughRect = (
                <rect
                  key={`${barIdx}-${colIdx}-seek`}
                  x={colIdx * COL_W}
                  y={0}
                  width={COL_W}
                  height={BAR_HEIGHT}
                  fill="transparent"
                  onClick={() => commitSeek({ barIdx, colIdx })}
                />
              );

              const noteEls = beat.notes.map((note, noteIdx) => {
                const y = topOffset + (5 - note.string) * STRING_GAP;
                const connecting = note.techniques.find((tech) => CONNECTING_TECHNIQUES.includes(tech));
                // A slide down reads "\", not "/": compared with the last note
                // on this string earlier in the bar (both sources store one "/").
                const previousOnString = bar
                  .slice(0, colIdx)
                  .findLast((b) => b.notes.some((n) => n.string === note.string))
                  ?.notes.find((n) => n.string === note.string);
                const slidesDown =
                  connecting === "/" && note.fret !== null && previousOnString?.fret != null && note.fret < previousOnString.fret;
                const connectorLabel = connecting && (slidesDown ? "\\" : CONNECTOR_LABEL[connecting]);
                // Parenthesized, not a plain digit: a Hold note isn't a
                // fresh pick, it's purely continuing whatever bend the
                // previous note left off at (see TabNote.bendHold) — same
                // convention real tab notation uses for a held, not
                // re-struck, note.
                const label = note.fret === null ? "x" : note.bendHold ? `(${note.fret})` : String(note.fret);
                const interactive = note.techniques.length > 0;
                // Solid diamond marks a harmonic, same convention Songsterr
                // uses (see the deferred-visual-notation-references memory)
                // — sits just left of the note rather than around it, so it
                // doesn't share an outline with the digit and fight it for
                // legibility. Any harmonic type (see HARMONIC_LABELS), not
                // just pinch harmonics.
                const harmonicLabel = harmonicNoteLabel(note);
                const finger = fingers?.[beat.position]?.[noteIdx];
                // Spoken with the note when finger numbers are on: "8, meñique".
                const fingerName =
                  finger === OUT_OF_REACH
                    ? t("tab.fingerOutOfReach")
                    : finger
                      ? t(`tab.finger${finger}` as "tab.finger1")
                      : null;
                const spoken = (label: string) => (fingerName ? t("tab.fingerLabel", { note: label, finger: fingerName }) : label);
                const hasAccent = note.techniques.includes(">");
                // The exact same string the <text> below renders (connector
                // prefix + label) — the cutout has to cover precisely this,
                // not just `label` alone, since the connector is what makes
                // "h10" three characters instead of two. See
                // CUTOUT_CHAR_WIDTH's own comment for the sizing approach.
                const displayText = connectorLabel ? connectorLabel + label : label;
                const cutoutWidth = Math.min(displayText.length * CUTOUT_CHAR_WIDTH, CUTOUT_MAX_WIDTH);
                // Asymmetric, not just wider — the digit's own text still
                // grows equally in both directions from center, but the
                // accent chevron only ever sits on the right (see
                // ACCENT_MARK_OFFSET), so only that side needs the extra
                // reach. Math.max, not addition — the cutout only needs to
                // reach exactly to the chevron's own point (plus a couple px
                // clearance, same pattern as the bend arrow's own edgeY
                // - CUTOUT_R - 2), not stack on top of the digit's own
                // half-width too. Adding them left a wide dead strip of
                // erased string with no mark drawn over most of it.
                const cutoutLeftHalf = cutoutWidth / 2;
                // The chevron's own point: clear of the label's right edge by
                // its own 4px depth plus a 1px gap, never closer than the
                // single-digit default.
                const accentOffset = Math.max(ACCENT_MARK_OFFSET, cutoutWidth / 2 + 5);
                const cutoutRightHalf = hasAccent ? Math.max(cutoutWidth / 2, accentOffset + 2) : cutoutWidth / 2;

                return (
                  <g key={`${barIdx}-${colIdx}-${note.string}`}>
                    {/* Painted before the harmonic diamond (not after, like
                        the old single-size circle could get away with) — a
                        wide cutout for a long label could otherwise paint
                        over and hide part of the diamond, which sits close
                        by at x-13..x-7. */}
                    <rect
                      x={x - cutoutLeftHalf}
                      y={y - CUTOUT_HEIGHT / 2}
                      width={cutoutLeftHalf + cutoutRightHalf}
                      height={CUTOUT_HEIGHT}
                      rx={CUTOUT_HEIGHT / 2}
                      fill="var(--background)"
                    />
                    {hasAccent && (
                      // Opens accent alone; the digit's popup leaves it out
                      // (see digitPopupNote). Hit rect starts just right of
                      // the label so the two never share a pixel.
                      <g {...popupTrigger(withTechniques(note, (s) => s === ">"), `${barIdx}-${colIdx}-${note.string}-accent`)}>
                        <rect x={x + accentOffset - 5} y={y - 6} width={8} height={12} fill="transparent" />
                        <polyline
                          points={`${x + accentOffset - 4},${y - 3} ${x + accentOffset},${y} ${x + accentOffset - 4},${y + 3}`}
                          stroke="var(--accent)"
                          strokeWidth={1.5}
                          fill="none"
                        />
                      </g>
                    )}
                    {note.techniques.includes("T") && (
                      // Tapping: a small "T" just above the digit, between this
                      // string and the next. Opens tapping alone.
                      <text
                        x={x}
                        y={y - 9}
                        textAnchor="middle"
                        fontSize={8}
                        fontWeight={600}
                        fill="var(--accent)"
                        {...popupTrigger(withTechniques(note, (s) => s === "T"), `${barIdx}-${colIdx}-${note.string}-tap`)}
                      >
                        T
                      </text>
                    )}
                    {harmonicLabel && (
                      <polygon
                        points={`${x - 10},${y - 4} ${x - 7},${y} ${x - 10},${y + 4} ${x - 13},${y}`}
                        fill="var(--accent)"
                      />
                    )}
                    <text
                      x={x}
                      y={y + 4}
                      textAnchor="middle"
                      fontSize={12}
                      fill={interactive ? "var(--accent)" : "var(--foreground)"}
                      {...(interactive
                        ? {
                            ...popupTrigger(digitPopupNote(note), `${barIdx}-${colIdx}-${note.string}`),
                            "aria-label": spoken(noteAriaLabel(digitPopupNote(note), t, locale)),
                          }
                        : fingerName && { role: "img", "aria-label": spoken(note.fret === null ? t("tab.deadNoteLabel") : String(note.fret)) })}
                    >
                      {/* Touches the fret number directly, same size, same as the plain-text source ("5h7", "/12") — no gap, no size mismatch. */}
                      {connectorLabel && <tspan>{connectorLabel}</tspan>}
                      {label}
                    </text>
                    {fingerName && (
                      // Below the string line, clear of the accent chevron
                      // and the bend arrow, which both sit at or above it.
                      // A dash where no hand reaches the note, the reason on hover.
                      <text x={x + cutoutWidth / 2 + 1} y={y + 11} fontSize={9} fontWeight={600} fill="var(--muted)" aria-hidden>
                        {finger === OUT_OF_REACH ? <title>{fingerName}</title> : null}
                        {finger === OUT_OF_REACH ? "–" : finger}
                      </text>
                    )}
                  </g>
                );
              });

              if (risingNotes.length === 0 && releasingNotes.length === 0) {
                return [seekThroughRect, vibratoMark, harmonicMark, strumMark, ...noteEls];
              }

              // Arrows FIRST, notes after — SVG paints in DOM order, and a
              // multi-note bend's shaft runs straight through wherever an
              // in-between note sits (e.g. the higher note of a double-stop
              // bend, on its way down to the lower one). Drawing them behind
              // the notes lets each note's own background-cutout circle
              // punch a clean gap through it, exactly the same trick that
              // already keeps the string lines from running through a
              // note's own digit. seekThroughRect stays furthest back of
              // all — see its own comment above. vibratoMark sits well clear
              // of the arrow/label (VIBRATO_ROOM), so its own paint order
              // relative to them doesn't matter.
              return [
                seekThroughRect,
                vibratoMark,
                harmonicMark,
                strumMark,
                renderBendArrow(colIdx, x, risingNotes, beat.notes, "up"),
                renderBendArrow(colIdx, x, releasingNotes, beat.notes, "down"),
                ...noteEls,
              ];
            })}

            {palmMuteMarks()}

            {onLoopChange &&
              (["start", "end"] as const).map((which) => {
                if (which === "start" ? !loopSpan?.startsHere : !loopSpan?.endsHere) return null;
                const at = which === "start" ? orderedLoop!.start : orderedLoop!.end;
                return (
                  <LoopHandle
                    key={`loop-${which}`}
                    which={which}
                    edgeX={which === "start" ? loopSpan!.from * COL_W : (loopSpan!.to + 1) * COL_W}
                    label={t(which === "start" ? "practice.loopStart" : "practice.loopEnd")}
                    valueText={t("practice.loopPosition", { bar: String(at.barIdx + 1), note: String(at.colIdx + 1) })}
                    value={flatIndex(at) + 1}
                    max={flatBeats.length}
                    onPointerDown={(e) => handleLoopDragStart(e, which)}
                    onStep={(step) => moveLoopEdge(which, flatBeats[Math.min(flatBeats.length - 1, Math.max(0, flatIndex(at) + step))])}
                  />
                );
              })}

            {/* Seek rail — dedicated, always-safe territory below the
                staff (see SEEK_RAIL_BAND's own comment for why below, not
                above). Fill is accent, same as the real playhead — muted
                gray was tried and reads as just another string line at this
                thickness, indistinguishable from the notation's own muted
                string strokes above it. No live preview fill on top of it
                (see updateRailFill's own comment) — the single shared thumb
                dot alone carries hover/drag feedback, deliberately kept
                minimal rather than layering in a second preview bar. */}
            <rect
              x={0}
              y={RAIL_Y}
              width={width}
              height={SEEK_RAIL_VISUAL_HEIGHT}
              rx={SEEK_RAIL_VISUAL_HEIGHT / 2}
              fill="color-mix(in srgb, var(--accent) 15%, transparent)"
            />
            <rect
              ref={(el) => {
                if (el) railFillRefs.current.set(barIdx, el);
                else railFillRefs.current.delete(barIdx);
              }}
              className="rail-fill"
              x={0}
              y={RAIL_Y}
              width={0}
              height={SEEK_RAIL_VISUAL_HEIGHT}
              rx={SEEK_RAIL_VISUAL_HEIGHT / 2}
              fill="var(--accent)"
            />
            {bar.map((beat, colIdx) => (
              <rect
                key={`${barIdx}-${colIdx}-rail-hit`}
                x={colIdx * COL_W}
                y={RAIL_HIT_Y}
                width={COL_W}
                height={SEEK_RAIL_HIT_HEIGHT}
                fill="transparent"
                role="button"
                tabIndex={0}
                aria-label={t("tab.seekAriaLabel", { bar: String(barIdx + 1), beat: String(colIdx + 1) })}
                style={{ cursor: "pointer" }}
                // setPointerCapture (in handleRailDragStart) means a real
                // drag — press on one beat, release on another — still
                // fires a click afterward on THIS rect (the press point),
                // since the browser treats the captured element as where
                // the click "happened." Left unguarded, that click would
                // silently re-seek back to the press point, undoing the
                // release point pointerup already (correctly) committed.
                // pointerHandledRef is how onClick tells the two apart —
                // see its own comment where it's declared.
                onClick={() => {
                  if (pointerHandledRef.current) {
                    pointerHandledRef.current = false;
                    return;
                  }
                  commitSeek({ barIdx, colIdx });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    commitSeek({ barIdx, colIdx });
                  }
                }}
                // Plain hover shows the ghost and the hollow hover dot on
                // this beat, at the same spot the solid dot would sit if the
                // seek were committed. Each beat is its own rect, so moving
                // to a neighbor is a plain enter/leave pair — only an active
                // drag's pointermove tracks continuously (handleRailDragMove).
                // The solid playing dot is never touched here.
                onPointerEnter={() => {
                  if (draggingRef.current) return;
                  showGhostAt({ barIdx, colIdx });
                  positionHoverDot(barIdx, committedRailFraction(barIdx, colIdx));
                }}
                onPointerLeave={() => {
                  if (draggingRef.current) return;
                  hideGhost();
                  hideHoverDot();
                }}
                onPointerMove={(e) => {
                  if (draggingRef.current) handleRailDragMove(e);
                }}
                onPointerDown={(e) => handleRailDragStart(e, barIdx, colIdx)}
                onPointerUp={(e) => handleRailDragEnd(e, true)}
                onPointerCancel={(e) => handleRailDragEnd(e, false)}
              />
            ))}
          </svg>
          </div>
        );
      })}

      {selected && (
        <TechniquePopup
          note={selected.note}
          anchor={selected.anchor}
          closing={closing}
          takeFocus={selected.openedVia === "click"}
          onRequestClose={() => setClosing(true)}
          onExited={() => {
            setSelected(null);
            setClosing(false);
          }}
          // Only a hover-opened popup needs this — the pointer entering it
          // cancels the close scheduled by the note's own onMouseLeave, and
          // leaving it (e.g. after scrolling the glossary text) schedules
          // the same close. A click-opened popup stays open regardless of
          // the pointer and only closes via Escape/outside click.
          onMouseEnter={selected.openedVia === "hover" ? cancelHoverClose : undefined}
          onMouseLeave={selected.openedVia === "hover" ? scheduleHoverClose : undefined}
        >
          {selected.label !== undefined ? labelPopup(selected.label) : undefined}
        </TechniquePopup>
      )}
      {playing && detached && (
        <button
          type="button"
          onClick={() => {
            followRef.current = true;
            setDetached(false);
            if (activeBarRef.current !== null) scrollToBar(activeBarRef.current);
          }}
          className="fixed right-4 bottom-4 z-20 flex items-center gap-1.5 rounded border border-line bg-background px-4 py-2 text-sm text-foreground shadow-lg hover:border-accent focus:outline-2 focus:outline-accent focus:outline-offset-2"
        >
          <ArrowLineDownIcon size={18} aria-hidden />
          {t("tab.autoScroll")}
        </button>
      )}
    </div>
  );
}

export default memo(TabRenderer);
