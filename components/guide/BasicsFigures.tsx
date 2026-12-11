"use client";

import { useRef, useState } from "react";
import { ArrowClockwiseIcon, ArrowCounterClockwiseIcon, PauseIcon, PlayIcon, SpeakerHighIcon } from "@phosphor-icons/react";
import ChordDiagram from "@/components/ChordDiagram";
import LoadOutline from "@/components/LoadOutline";
import TabRenderer, { TAB_SVG_HEIGHT, tabStringY, type TabRendererHandle } from "@/components/TabRenderer";
import { findChord, type Chord } from "@/lib/chords";
import { parseTab } from "@/lib/parseTab";
import { useChordSound } from "@/lib/useChordSound";
import { usePlayhead } from "@/lib/usePlayhead";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import { useT } from "@/i18n/LocaleProvider";
import type { TKey } from "@/i18n/t";

// The guide's first two sections (know your guitar, read what you see).
// Same rules as GuideVisual.tsx: line art in currentColor, --accent for the
// one thing each figure is about, labels through t().

const BUTTON =
  "relative inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-line px-3 text-sm transition duration-[160ms] ease-out hover-fine:border-accent active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-accent";
const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

/** A limb as a rounded tube: a wide stroke in ink, a slightly narrower one in paper on top. */
function Tube({ d, width }: { d: string; width: number }) {
  return (
    <>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" strokeWidth={width - 3} strokeLinecap="round" strokeLinejoin="round" style={{ stroke: "var(--background)" }} />
    </>
  );
}

/** A numbered accent dot, like a diagram's finger dot. */
function Dot({ x, y, n }: { x: number; y: number; n: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={9} fill="var(--accent)" />
      <text x={x} y={y + 4} fontSize={11} fontWeight="bold" textAnchor="middle" style={{ fill: "var(--dot-text)" }}>
        {n}
      </text>
    </g>
  );
}

function NumberedList({ keys }: { keys: TKey[] }) {
  const t = useT();
  return (
    <ol className="flex flex-col gap-1.5">
      {keys.map((key, i) => (
        <li key={key} className="flex items-start gap-2">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-dot-text">{i + 1}</span>
          <span className="pt-0.5 text-sm">{t(key)}</span>
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------ */
/* Las partes de la guitarra                                           */
/* ------------------------------------------------------------------ */

type Part = "pegs" | "nut" | "frets" | "soundhole" | "headstock" | "neck" | "body" | "bridge";

/**
 * The guitar lying down, every part named. Hover, focus or tap a name and
 * its part and leader line turn accent; at rest the nut is the accent one
 * (it's the thick top line of every chord diagram).
 */
export function GuitarParts() {
  const t = useT();
  const [active, setActive] = useState<Part | null>(null);
  // [part, label x, label y, point x, point y, anchor]. Labels above the
  // guitar sit at y=14, below at y=168. The outermost ones are pinned to the
  // drawing's edge (start/end) instead of centered, so a longer translation
  // ("Tuning pegs") grows inward instead of off the side; their leader drops
  // straight down from the point.
  const labels: [Part, number, number, number, number, ("start" | "end")?][] = [
    ["pegs", 2, 14, 32, 44, "start"],
    ["nut", 102, 14, 62, 62],
    ["frets", 166, 14, 166, 62],
    ["soundhole", 248, 14, 248, 60],
    ["headstock", 2, 168, 32, 104, "start"],
    ["neck", 130, 168, 130, 88],
    ["body", 230, 168, 230, 124],
    ["bridge", 358, 168, 312, 92, "end"],
  ];
  const frets = [80, 97, 113, 128, 142, 155, 167, 178, 188];
  const ink = (part: Part) => (active === part ? "var(--accent)" : "currentColor");
  const width = (part: Part, base: number) => (active === part ? base + 1 : base);
  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox="0 0 360 176" className="w-full text-foreground" role="group" aria-label={t("guide.fig.partsAlt")}>
        <g fill="none" strokeLinejoin="round">
          <path d="M8,54 L58,62 L58,88 L8,96 Z" stroke={ink("headstock")} strokeWidth={width("headstock", 1.5)} />
          <path
            d="M200,62 C200,40 214,30 236,30 C254,30 262,40 272,40 C284,40 296,24 322,24 C344,24 354,48 354,75 C354,102 344,126 322,126 C296,126 284,110 272,110 C262,110 254,120 236,120 C214,120 200,110 200,88"
            stroke={ink("body")}
            strokeWidth={width("body", 1.5)}
          />
          <path d="M62,64 L200,64 M62,86 L200,86" stroke={ink("neck")} strokeWidth={width("neck", 1.5)} />
          <circle cx={248} cy={75} r={14} stroke={ink("soundhole")} strokeWidth={width("soundhole", 1.5)} />
          <rect x={306} y={62} width={12} height={26} rx={2} stroke={ink("bridge")} strokeWidth={width("bridge", 1.5)} />
        </g>
        {[18, 32, 46].map((x, i) => (
          <g key={x} fill={ink("pegs")}>
            <circle cx={x} cy={50 + i * 2} r={3.5} />
            <circle cx={x} cy={100 - i * 2} r={3.5} />
          </g>
        ))}
        <rect x={58} y={62} width={4} height={26} fill={active === null || active === "nut" ? "var(--accent)" : "currentColor"} />
        {frets.map((x) => (
          <line key={x} x1={x} y1={64} x2={x} y2={86} stroke={ink("frets")} strokeWidth={width("frets", 1)} />
        ))}
        {[67, 71, 74, 77, 80, 83].map((y, i) => (
          <line key={y} x1={20} y1={y} x2={312} y2={y} stroke="currentColor" strokeWidth={1.1 - i * 0.12} opacity={0.7} />
        ))}
        <g fontSize={13} textAnchor="middle">
          {labels.map(([part, lx, ly, px, py, anchor]) => {
            const on = active === part;
            const name = t(`guide.fig.${part}` as TKey);
            // Hit area around the text: SVG can't measure it, so estimate.
            const w = name.length * 7.5 + 12;
            const left = anchor === "start" ? lx - 4 : anchor === "end" ? lx - w + 4 : lx - w / 2;
            return (
              <g
                key={part}
                tabIndex={0}
                aria-label={name}
                className="cursor-default outline-none"
                onPointerEnter={(e) => e.pointerType === "mouse" && setActive(part)}
                onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
                onClick={() => setActive(on ? null : part)}
                onFocus={() => setActive(part)}
                onBlur={() => setActive(null)}
              >
                <line
                  x1={anchor ? px : lx}
                  y1={ly < py ? ly + 4 : ly - 13}
                  x2={px}
                  y2={py}
                  stroke={on ? "var(--accent)" : "var(--muted)"}
                  strokeWidth={on ? 1.25 : 0.75}
                />
                <rect x={left} y={ly - 15} width={w} height={22} fill="transparent" />
                <text x={lx} y={ly} textAnchor={anchor} fontWeight={on ? 600 : undefined} style={{ fill: on ? "var(--accent)" : "var(--foreground)" }}>
                  {name}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
      <figcaption className="text-center text-sm text-muted">{t("guide.fig.basics.partsHint")}</figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Afinar: which way the peg turns                                     */
/* ------------------------------------------------------------------ */

/**
 * One tuning post seen from the front of the headstock: the string comes
 * from the nut and wraps around it. Winding more string on (accent arrow)
 * tightens it and the note goes up; unwinding (muted) loosens it. True on
 * any guitar, whichever way its key happens to turn.
 */
export function TuningPeg() {
  const t = useT();
  const PX = 190;
  const PY = 56;
  return (
    <figure className="flex flex-col items-center gap-3" role="img" aria-label={t("guide.fig.basics.pegAlt")}>
      <svg viewBox="0 0 240 116" className="w-full max-w-72 text-foreground" aria-hidden>
        <defs>
          <marker id="peg-tip-accent" viewBox="0 0 8 8" refX={4} refY={4} markerWidth={7} markerHeight={7} orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 Z" fill="var(--accent)" />
          </marker>
          <marker id="peg-tip-muted" viewBox="0 0 8 8" refX={4} refY={4} markerWidth={7} markerHeight={7} orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 Z" fill="var(--muted)" />
          </marker>
        </defs>
        {/* the nut, with the string leaving it toward the post */}
        <rect x={10} y={PY - 26} width={6} height={32} fill="currentColor" />
        <text x={8} y={PY - 34} fontSize={11} style={{ fill: "var(--muted)" }}>
          {t("guide.fig.nut")}
        </text>
        <line x1={0} y1={PY - 10} x2={PX} y2={PY - 10} stroke="currentColor" strokeWidth={1.6} />
        {/* the key sticking out of the headstock's edge, on its shaft */}
        <line x1={PX} y1={PY} x2={PX} y2={PY + 40} stroke="currentColor" strokeWidth={4} />
        <rect x={PX - 14} y={PY + 38} width={28} height={16} rx={8} fill="var(--background)" stroke="currentColor" strokeWidth={1.5} />
        {/* the post, with the string wound around it */}
        <circle cx={PX} cy={PY} r={10} fill="var(--background)" stroke="currentColor" strokeWidth={1.5} />
        <path d={`M${PX},${PY - 10} A10,10 0 1 1 ${PX - 10},${PY}`} fill="none" stroke="currentColor" strokeWidth={1.6} />
        {/* wind on: clockwise from the top, the side the string arrives on */}
        <path
          d={`M${PX - 18},${PY - 18} A26,26 0 0 1 ${PX + 24},${PY + 10}`}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={2}
          markerEnd="url(#peg-tip-accent)"
        />
        {/* wind off: counterclockwise, down the left side */}
        <path
          d={`M${PX - 27},${PY - 2} A28,28 0 0 0 ${PX - 14},${PY + 25}`}
          fill="none"
          stroke="var(--muted)"
          strokeWidth={1.5}
          strokeDasharray="3 3"
          markerEnd="url(#peg-tip-muted)"
        />
      </svg>
      {/* The key to the two arrows, as text so it wraps at phone width. */}
      <ul className="flex flex-col gap-1.5 text-sm" aria-hidden>
        <li className="flex items-center gap-2">
          <ArrowClockwiseIcon size={20} className="shrink-0 text-accent" />
          <span>
            <span className="font-semibold text-accent">{t("guide.fig.basics.pegTighten")}</span> {t("guide.fig.basics.pegHigher")}
          </span>
        </li>
        <li className="flex items-center gap-2 text-muted">
          <ArrowCounterClockwiseIcon size={20} className="shrink-0" />
          <span>
            <span className="font-semibold">{t("guide.fig.basics.pegLoosen")}</span> {t("guide.fig.basics.pegLower")}
          </span>
        </li>
      </ul>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Cómo sostener la guitarra                                           */
/* ------------------------------------------------------------------ */

const POSTURE_KEYS: TKey[] = [
  "guide.fig.basics.posture1",
  "guide.fig.basics.posture2",
  "guide.fig.basics.posture3",
  "guide.fig.basics.posture4",
  "guide.fig.basics.posture5",
];

/**
 * A right-handed player seen from the front, sitting: the guitar's waist on
 * the right leg, the neck rising a little toward the left hand. Numbered
 * dots, keyed by the list beside it, mark where things touch.
 */
export function Posture() {
  const t = useT();
  // The guitar is drawn level around its waist, then tilted and scaled as
  // one piece so the waist lands on the right thigh. Hands are plain
  // mittens and each arm is one bent tube: fewer lines, no knuckle noise.
  const GUITAR = "translate(116,158.5) rotate(-14) scale(0.78)";
  const LINE = { stroke: "currentColor", strokeWidth: 1.5, strokeLinejoin: "round", strokeLinecap: "round", style: { fill: "var(--background)" } } as const;
  return (
    <figure className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:justify-center sm:gap-8">
      <svg viewBox="0 0 280 250" className="w-full max-w-72 shrink-0 text-foreground" role="img" aria-label={t("guide.fig.basics.postureAlt")}>
        {/* the stool, in muted so it recedes */}
        <g stroke="var(--muted)" strokeWidth={1.5} strokeLinecap="round" fill="none">
          <rect x={86} y={174} width={84} height={6} rx={3} style={{ fill: "var(--background)" }} />
          <path d="M94,180 L86,244 M162,180 L170,244 M90,218 L166,218" />
        </g>
        {/* thighs (seen end-on, so short), shins, feet */}
        <g {...LINE}>
          <rect x={99} y={146} width={29} height={32} rx={13} />
          <rect x={128} y={146} width={29} height={32} rx={13} />
        </g>
        <Tube d="M113,170 L111,230" width={20} />
        <Tube d="M143,170 L145,230" width={20} />
        <g {...LINE}>
          <ellipse cx={109} cy={236} rx={13} ry={6} />
          <ellipse cx={147} cy={236} rx={13} ry={6} />
          {/* neck, torso, head */}
          <rect x={121} y={42} width={14} height={18} rx={4} />
          <path d="M93,80 C93,65 103,57 116,57 L140,57 C153,57 163,65 163,80 L157,154 L99,154 Z" />
          <circle cx={128} cy={30} r={16} />
        </g>
        {/* left arm: down past the body, then up to the neck */}
        <Tube d="M156,70 L182,148 L201,140" width={17} />
        <g transform={GUITAR} {...LINE}>
          <path d="M144,-7 L174,-11 L174,11 L144,7 Z" />
          <rect x={40} y={-6} width={104} height={12} />
          <path d="M42,-24 C42,-34 30,-40 18,-40 C6,-40 2,-30 -8,-30 C-18,-30 -26,-44 -52,-44 C-78,-44 -92,-24 -92,0 C-92,24 -78,44 -52,44 C-26,44 -18,30 -8,30 C2,30 6,40 18,40 C30,40 42,34 42,24 Z" />
          <circle cx={14} cy={0} r={11} />
          <rect x={-60} y={-11} width={8} height={22} rx={2} />
          <path d="M60,-6 V6 M80,-6 V6 M98,-6 V6 M114,-6 V6 M128,-6 V6" fill="none" strokeWidth={1} opacity={0.6} />
          <g fill="currentColor" stroke="none">
            {[152, 162, 172].map((x, i) => (
              <g key={x}>
                <circle cx={x} cy={-13 - i} r={2.6} />
                <circle cx={x} cy={13 + i} r={2.6} />
              </g>
            ))}
          </g>
        </g>
        {/* right arm: over the body's upper edge, hand at the soundhole */}
        <Tube d="M100,70 L70,128 L117,157" width={17} />
        <g {...LINE}>
          <ellipse cx={123} cy={161} rx={9} ry={11.5} transform="rotate(-35 123 161)" />
          {/* left hand closed around the neck; the thumb is behind it */}
          <rect x={198} y={125} width={17} height={25} rx={8.5} transform="rotate(-14 206.5 137.5)" />
        </g>
        {/* the neck's slight rise, measured from level */}
        <path d="M146,151 L264,151" stroke="var(--muted)" strokeWidth={0.75} strokeDasharray="3 3" />
        <path d="M246,151 A100,100 0 0 0 243,126.8" fill="none" stroke="var(--accent)" strokeWidth={1.5} />
        <Dot x={116} y={197} n={1} />
        <Dot x={52} y={126} n={2} />
        <Dot x={140} y={176} n={3} />
        <Dot x={262} y={138} n={4} />
        <Dot x={216} y={110} n={5} />
      </svg>
      <div className="flex max-w-64 flex-col gap-3">
        <NumberedList keys={POSTURE_KEYS} />
        <p className="text-sm text-muted">{t("guide.fig.basics.postureCaption")}</p>
      </div>
    </figure>
  );
}

/**
 * The pick grip in two frames: a right hand seen from its thumb side, wrist
 * off the right edge (the standard grip as guitar lessons show it). A loose
 * fist, the index finger curled in front with the other three stacked
 * behind it; the pick lies flat on the side of the index's last segment.
 * Then the thumb comes in from the wrist and lies on top, so only the tip
 * shows, pointing away from the hand at a right angle to the thumb.
 * Each finger is one bent capsule (knuckle, forward, down, back), drawn
 * under the back of the hand so only the curl shows.
 */
// Traced from photos of a real hand (seen from the thumb side), in the
// photos' own pixels: 1 the pick on the curled index with the thumb still
// up, 2 the thumb down on it with only the tip showing.
const PICK_HANDS = [
  {
    viewBox: "70 138 480 400",
    handFill: "M540,305 C515,292 490,282 470,265 C440,240 410,212 385,195 C360,175 335,160 305,157 C285,158 262,167 240,177 C205,190 170,203 140,218 C115,230 95,240 86,258 C80,280 82,320 90,348 C100,380 115,410 135,428 C160,450 190,466 225,472 C245,475 265,470 285,458 C295,452 305,446 312,446 C322,452 335,468 355,478 C380,488 405,494 430,502 C460,510 495,515 530,522 Z",
    hand: ["M540,305 C515,292 490,282 470,265 C440,240 410,212 385,195 C360,175 335,160 305,157 C285,158 262,167 240,177 C205,190 170,203 140,218 C115,230 95,240 86,258 C80,280 82,320 90,348 C100,380 115,410 135,428 C160,450 190,466 225,472 C245,475 265,470 285,458 C295,452 305,446 312,446 C322,452 335,468 355,478 C380,488 405,494 430,502 C460,510 495,515 530,522"],
    creases: ["M86,338 C96,342 108,344 118,342", "M236,393 C265,388 305,388 330,397 C342,405 344,428 333,442", "M285,420 C292,430 296,440 300,448", "M288,214 C280,245 282,290 292,326", "M372,362 C390,380 400,400 404,425", "M430,296 C455,308 480,310 505,304", "M168,294 C185,300 210,302 232,300"],
    pick: "M119,328 C160,330 205,336 234,345 C236,354 232,364 226,374 C214,400 200,428 190,444 C185,451 178,450 172,443 C150,415 130,385 121,355 C117,343 116,333 119,328 Z",
    thumbFill: "M430,296 C400,276 372,258 345,243 C310,222 275,205 240,197 C210,191 180,192 162,198 C148,206 141,228 141,252 C141,275 147,292 160,302 C190,314 235,318 280,324 C320,330 350,344 372,362 L440,362 L440,296 Z",
    thumb: "M430,296 C400,276 372,258 345,243 C310,222 275,205 240,197 C210,191 180,192 162,198 C148,206 141,228 141,252 C141,275 147,292 160,302 C190,314 235,318 280,324 C320,330 350,344 372,362",
    nail: "M166,209 C192,203 218,204 234,211 C247,219 251,238 250,250 C249,266 243,279 231,284 C208,289 184,288 166,283 C158,268 158,224 166,209 Z",
  },
  {
    viewBox: "78 118 480 400",
    handFill: "M548,306 C530,300 510,282 495,268 C470,240 440,210 410,186 C385,166 360,148 335,142 C315,140 295,145 275,152 C240,165 200,184 165,202 C135,217 110,232 100,250 C94,262 96,280 104,292 L140,370 C160,405 185,432 215,448 C240,460 275,462 300,452 C315,446 325,436 335,425 C348,428 360,440 375,447 C400,463 430,480 460,488 C490,494 520,491 548,480 Z",
    hand: ["M548,306 C530,300 510,282 495,268 C470,240 440,210 410,186 C385,166 360,148 335,142 C315,140 295,145 275,152 C240,165 200,184 165,202 C135,217 110,232 100,250 C94,262 96,280 104,292", "M140,370 C160,405 185,432 215,448 C240,460 275,462 300,452 C315,446 325,436 335,425 C348,428 360,440 375,447 C400,463 430,480 460,488 C490,494 520,491 548,480"],
    creases: ["M240,222 C236,236 238,252 246,266", "M325,234 C322,248 325,265 332,280", "M232,398 C260,404 300,404 332,396", "M335,425 C330,412 332,402 338,395", "M250,286 C244,305 244,330 252,352", "M412,349 C440,344 462,334 480,320"],
    pick: "M140,352 L238,377 C228,398 213,416 199,425 C191,430 184,428 179,421 C163,400 150,378 140,352 Z",
    thumbFill: "M470,248 C430,255 380,268 330,280 C280,286 230,278 190,268 C160,262 125,262 105,270 C95,280 91,295 94,310 C96,325 104,335 115,340 C150,352 190,358 230,362 C280,366 330,364 375,358 C410,352 440,340 470,320 Z",
    thumb: "M494,266 C484,254 477,249 470,248 C430,255 380,268 330,280 C280,286 230,278 190,268 C160,262 125,262 105,270 C95,280 91,295 94,310 C96,325 104,335 115,340 C150,352 190,358 230,362 C280,366 330,364 375,358 C395,355 405,352 412,349",
    nail: "M106,271 C135,264 165,263 180,267 C192,272 197,290 197,305 C197,320 192,333 180,337 C155,342 128,340 110,333",
  },
];

export function PickGrip() {
  const t = useT();
  const LINE = { stroke: "currentColor", fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;
  const frame = (hand: (typeof PICK_HANDS)[number], caption: TKey, n: number) => (
    <div className="flex flex-1 flex-col items-center gap-2">
      <svg viewBox={hand.viewBox} className="w-full max-w-44 text-foreground" aria-hidden>
        <path d={hand.handFill} style={{ fill: "var(--background)" }} />
        {hand.hand.map((d) => (
          <path key={d} d={d} {...LINE} strokeWidth={4} />
        ))}
        {/* knuckle and finger creases, lighter than the outline */}
        {hand.creases.map((d) => (
          <path key={d} d={d} {...LINE} strokeWidth={3} opacity={0.55} />
        ))}
        <path d={hand.pick} fill="var(--accent)" stroke="var(--accent)" strokeWidth={4} strokeLinejoin="round" />
        <path d={hand.thumbFill} style={{ fill: "var(--background)" }} />
        <path d={hand.thumb} {...LINE} strokeWidth={4} />
        <path d={hand.nail} {...LINE} strokeWidth={3} />
      </svg>
      <p className="flex max-w-52 items-start gap-2 text-sm">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-dot-text">{n}</span>
        <span className="pt-0.5">{t(caption)}</span>
      </p>
    </div>
  );
  return (
    <figure className="flex flex-col gap-4 sm:flex-row sm:justify-center sm:gap-6" role="img" aria-label={t("guide.fig.basics.pickAlt")}>
      {frame(PICK_HANDS[0], "guide.fig.basics.pick1", 1)}
      {frame(PICK_HANDS[1], "guide.fig.basics.pick2", 2)}
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Cómo leer un diagrama: the turn from playing view to diagram view   */
/* ------------------------------------------------------------------ */

const TURN_STEPS: { label: TKey; caption: TKey; rotate: number; flip: number }[] = [
  { label: "guide.fig.basics.turn1", caption: "guide.fig.basics.turnCaption1", rotate: 0, flip: 1 },
  { label: "guide.fig.basics.turn2", caption: "guide.fig.basics.turnCaption2", rotate: 90, flip: 1 },
  { label: "guide.fig.basics.turn3", caption: "guide.fig.basics.turnCaption3", rotate: 90, flip: -1 },
];
// Where the "6ª" and "1ª" labels sit in each step, past the strings' far
// end. They slide there and never mirror, so they stay readable.
const TURN_LABELS: [number, number][][] = [
  [
    [176, 87],
    [176, 121],
  ],
  [
    [117, 176],
    [83, 176],
  ],
  [
    [83, 176],
    [117, 176],
  ],
];

/**
 * Why a diagram looks flipped: from how you see the neck while playing, it
 * takes two moves to get a diagram — stand the guitar up (the 6th string
 * ends up on the right) and turn its face to you (now it's on the left).
 * A plain rotation alone would give the mirror image, which is the usual
 * mistake. Each step is a still frame; motion only joins them.
 */
export function Orientation() {
  const t = useT();
  const reduced = usePrefersReducedMotion();
  const [step, setStep] = useState(0);
  const { rotate, flip, caption } = TURN_STEPS[step];
  const transition = reduced ? "none" : `transform 500ms ${EASE}`;
  const GAP = 6.8;
  return (
    <figure className="flex flex-col items-center gap-3">
      <svg viewBox="0 0 200 190" className="w-full max-w-56 text-foreground" role="img" aria-label={t("guide.fig.basics.turnAlt")}>
        <g transform="translate(100,100)">
          {/* Two nested groups so the turn and the flip animate separately. */}
          <g style={{ transform: `scaleX(${flip})`, transition }}>
            <g style={{ transform: `rotate(${rotate}deg)`, transition }}>
              <path d="M-86,-22 L-62,-17 L-62,17 L-86,22 Z" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />
              <rect x={-62} y={-17} width={4} height={34} fill="currentColor" />
              {[-30, -4, 20, 42].map((x) => (
                <line key={x} x1={x} y1={-17} x2={x} y2={17} stroke="currentColor" strokeWidth={1} />
              ))}
              {Array.from({ length: 6 }, (_, i) => (
                <line
                  key={i}
                  x1={-58}
                  y1={-17 + i * GAP}
                  x2={62}
                  y2={-17 + i * GAP}
                  stroke={i === 0 ? "var(--accent)" : "currentColor"}
                  strokeWidth={i === 0 ? 3 : 1.8 - i * 0.2}
                />
              ))}
            </g>
          </g>
        </g>
        {TURN_LABELS[step].map(([x, y], i) => (
          <text
            key={i}
            fontSize={11}
            fontWeight={i === 0 ? "bold" : undefined}
            textAnchor="middle"
            style={{ fill: i === 0 ? "var(--accent)" : "var(--muted)", transform: `translate(${x}px, ${y}px)`, transition }}
          >
            {t(i === 0 ? "guide.fig.string6" : "guide.fig.string1")}
          </text>
        ))}
      </svg>
      <div role="group" aria-label={t("guide.fig.basics.turnSteps")} className="flex flex-wrap justify-center gap-2">
        {TURN_STEPS.map((s, i) => (
          <button
            key={s.label}
            type="button"
            aria-pressed={step === i}
            onClick={() => setStep(i)}
            className={`${BUTTON} ${step === i ? "border-accent text-accent" : ""}`}
          >
            <span className="font-mono text-xs">{i + 1}</span>
            {t(s.label)}
          </button>
        ))}
      </div>
      <figcaption aria-live="polite" className="min-h-10 max-w-sm text-center text-sm text-muted">
        {t(caption)}
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* X, O y la cejilla: hear what the X's save you from                  */
/* ------------------------------------------------------------------ */

/**
 * Re (D) as written, and the same shape strummed across all six strings:
 * the open 6th and 5th the X's leave out muddy it. Hearing it is the point.
 */
export function XoListen() {
  const t = useT();
  const sound = useChordSound();
  const [pressed, setPressed] = useState<string | null>(null);
  const d = findChord("D");
  if (!d) return null;
  const allSix: Chord = { ...d, frets: d.frets.map((f) => (f < 0 ? 0 : f)) };
  const versions: [string, TKey, Chord][] = [
    ["written", "guide.fig.basics.xoWritten", d],
    ["six", "guide.fig.basics.xoAllSix", allSix],
  ];
  return (
    <figure className="flex flex-col items-center gap-3">
      <ChordDiagram chord={d} labels />
      <div className="flex flex-wrap justify-center gap-2">
        {versions.map(([id, label, chord]) => (
          <button
            key={id}
            type="button"
            aria-busy={pressed === id && sound.progress !== null}
            onClick={() => {
              setPressed(id);
              void sound.play([chord]);
            }}
            className={BUTTON}
          >
            <LoadOutline progress={pressed === id ? sound.progress : null} radius={8} />
            <SpeakerHighIcon size={18} aria-hidden />
            {t(label)}
          </button>
        ))}
      </div>
      <figcaption className="text-center text-sm text-muted">{t("guide.fig.basics.xoCaption")}</figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Cómo leer una tablatura                                             */
/* ------------------------------------------------------------------ */

// PlainChord's own exercise (a C arpeggio), not a song: the opening 3 and 0
// are stacked to show "played together", the rest walks up one at a time.
// Four beats, so it renders as a single bar.
const EXAMPLE_TAB = `e|-------0-|
B|-----1---|
G|-0-------|
D|---2-----|
A|-3-------|
E|---------|`;

const exampleTab = parseTab(EXAMPLE_TAB);
const TAB_LETTERS = ["E", "A", "D", "G", "B", "e"];
const EXAMPLE_BPM = 60;

/** The example tab, with a play button: the playhead walks it left to right on the site's guitar. */
export function TabExample() {
  const t = useT();
  const ref = useRef<TabRendererHandle>(null);
  const tab = exampleTab.ok ? exampleTab.tab : null;
  const playhead = usePlayhead(tab, EXAMPLE_BPM, ref);
  if (!tab) return null;
  const busy = playhead.isPlaying || playhead.isLoading;
  const downloading = playhead.isLoading && playhead.audioStatus === "loading";
  return (
    <figure className="flex flex-col items-center gap-2">
      {/* items-end: the letters line up with the bar's own <svg>, whatever
          sits above it (the chord-name row). */}
      <div className="flex items-end justify-center">
        {/* String letters beside the staff, at the renderer's own line heights. */}
        <svg width={16} height={TAB_SVG_HEIGHT} aria-hidden className="shrink-0">
          {TAB_LETTERS.map((letter, i) => (
            <text key={i} x={8} y={tabStringY(i) + 4} fontSize={11} fontWeight="bold" textAnchor="middle" style={{ fill: "var(--muted)" }}>
              {letter}
            </text>
          ))}
        </svg>
        <div>
          <TabRenderer tab={tab} ref={ref} onSeek={playhead.seek} playing={playhead.isPlaying} />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          // While loading it acts as pause, so a slow first download can be cancelled.
          onClick={() => (busy ? playhead.pause() : void playhead.play())}
          aria-label={t(busy ? "tab.pause" : "tab.play")}
          aria-busy={playhead.isLoading}
          className="relative flex size-11 items-center justify-center rounded-full border border-line transition duration-[160ms] ease-out hover-fine:border-accent active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-accent"
        >
          <LoadOutline progress={downloading ? playhead.audioProgress : null} radius="full" />
          {playhead.isPlaying ? <PauseIcon size={18} aria-hidden /> : <PlayIcon size={18} aria-hidden className={downloading ? "opacity-40" : undefined} />}
        </button>
        <figcaption className="text-sm text-muted">{t("guide.fig.tabCaption")}</figcaption>
        {downloading && (
          <span className="sr-only" role="status">
            {t("tab.audioLoading", { percent: String(Math.round(playhead.audioProgress * 100)) })}
          </span>
        )}
      </div>
    </figure>
  );
}
