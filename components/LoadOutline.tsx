"use client";

import { useEffect, useRef, useState } from "react";

const FADE_MS = 300;

/**
 * A button's own outline drawing itself around it in the accent color while
 * the guitar downloads, from 0 to 1: the progress sits on the thing that was
 * pressed instead of in a status text beside it. Goes inside a `relative`
 * button, over its border; `radius` matches the button's corners (px, or
 * "full" for a circle). A borderless button passes `inset` so the ring hugs
 * its icon instead of its invisible edge. Decorative: the caller still
 * announces progress to screen readers.
 *
 * Progress arrives in bursts (one report per network chunk), so the line
 * doesn't jump to each report: every frame it eases a fraction of the way
 * toward the latest one, which reads as one continuous stroke. `progress`
 * null = not loading: once it was loading, the line closes and fades out.
 */
export default function LoadOutline({ progress, radius, inset = 0 }: { progress: number | null; radius: number | "full"; inset?: number }) {
  const active = progress !== null;
  // Stays mounted through the fade-out after loading ends.
  const [mounted, setMounted] = useState(active);
  if (active && !mounted) setMounted(true);
  useEffect(() => {
    if (active || !mounted) return;
    const timer = setTimeout(() => setMounted(false), FADE_MS);
    return () => clearTimeout(timer);
  }, [active, mounted]);

  const rectRef = useRef<SVGRectElement>(null);
  const targetRef = useRef(1);
  useEffect(() => {
    targetRef.current = progress ?? 1;
  });

  useEffect(() => {
    if (!mounted) return;
    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let shown = 0;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const goal = Math.min(1, Math.max(0, targetRef.current));
      // Closes ~63% of the gap every 120 ms, whatever the frame rate.
      shown = instant ? goal : shown + (goal - shown) * (1 - Math.exp(-(now - last) / 120));
      last = now;
      rectRef.current?.setAttribute("stroke-dashoffset", String(1 - shown));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mounted]);

  if (!mounted) return null;
  const r = radius === "full" ? "50%" : radius;
  return (
    // The stroke is centered on the box's edge, so its 2px cover a 1px border.
    <svg
      aria-hidden
      className="pointer-events-none absolute overflow-visible transition-opacity ease-out"
      style={{ opacity: active ? 1 : 0, transitionDuration: `${FADE_MS}ms`, top: inset, left: inset, width: `calc(100% - ${2 * inset}px)`, height: `calc(100% - ${2 * inset}px)` }}
    >
      <rect
        ref={rectRef}
        width="100%"
        height="100%"
        rx={r}
        ry={r}
        pathLength={1}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={2}
        strokeLinecap="round"
        strokeDasharray={1}
        strokeDashoffset={1}
      />
    </svg>
  );
}
