"use client";

/**
 * A round magnifier for calibrating the camera check: while the four points
 * are being clicked, it floats up and to the side of the cursor (never under
 * it, so the cursor doesn't hide the spot) and shows the live video around
 * the cursor at `zoom` (a camera setting, 3× by default), with the overlay (grid, earlier clicks) on top and a
 * crosshair where the click will land. Added after the 2026-11-19 class demo,
 * where the 12th fret couldn't be made out from a distance.
 *
 * Place it inside the element that wraps the <video> and takes the clicks;
 * it follows the pointer over that element on its own.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { GRID_COLOR, haloLine } from "@/lib/fingerCameraDraw";

const SIZE = 160; // CSS px
export const LOUPE_ZOOMS = [2, 3, 4, 5, 6] as const;
/** The setting's "off": no loupe at all. */
export const LOUPE_OFF = 0;
const DEFAULT_ZOOM = 3;
const ZOOM_KEY = "loupeZoom";
const GAP = 14; // CSS px between the cursor and the loupe

/**
 * The zoom picked in the camera settings, kept in localStorage: a wide-angle
 * webcam makes the neck small and needs more than the default. Read on first
 * render; harmless on the server, since nothing it drives is rendered there
 * (the settings and the loupe only appear once the camera runs).
 */
export function useLoupeZoom(): [number, (zoom: number) => void] {
  const [zoom, setZoom] = useState(() => {
    try {
      const stored = localStorage.getItem(ZOOM_KEY);
      const n = Number(stored);
      return stored !== null && (n === LOUPE_OFF || (LOUPE_ZOOMS as readonly number[]).includes(n)) ? n : DEFAULT_ZOOM;
    } catch {
      return DEFAULT_ZOOM;
    }
  });
  const save = (next: number) => {
    setZoom(next);
    try {
      localStorage.setItem(ZOOM_KEY, String(next));
    } catch {}
  };
  return [zoom, save];
}

export function CalibrationLoupe({
  active,
  videoRef,
  overlayRef,
  mirrored,
  zoom = DEFAULT_ZOOM,
}: {
  active: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  overlayRef: RefObject<HTMLCanvasElement | null>;
  mirrored: boolean;
  zoom?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  // Cursor in the wrapper's CSS pixels; null when it's outside.
  const [at, setAt] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  useEffect(() => {
    const wrapper = hostRef.current?.parentElement;
    if (!active || zoom === LOUPE_OFF || !wrapper) return;
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const r = wrapper.getBoundingClientRect();
      setAt({ x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height });
    };
    const leave = () => setAt(null);
    wrapper.addEventListener("pointermove", move);
    wrapper.addEventListener("pointerleave", leave);
    return () => {
      wrapper.removeEventListener("pointermove", move);
      wrapper.removeEventListener("pointerleave", leave);
      setAt(null);
    };
  }, [active, zoom]);

  // Redrawn every frame while shown: the video under it is live.
  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!at || !canvas || !video || !video.videoWidth) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.round(SIZE * dpr);
    const ctx = canvas.getContext("2d")!;
    // Cursor on the picture as shown -> the camera's own frame (the video is mirrored by CSS only).
    const shownX = at.x / at.w;
    const cx = (mirrored ? 1 - shownX : shownX) * video.videoWidth;
    const cy = (at.y / at.h) * video.videoHeight;
    const span = SIZE / zoom / (at.w / video.videoWidth); // camera pixels across the loupe
    const sx = cx - span / 2;
    const sy = cy - span / 2;
    const cross = new Path2D();
    const mid = canvas.width / 2;
    const gap = 5 * dpr;
    const arm = 16 * dpr;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      cross.moveTo(mid + dx * gap, mid + dy * gap);
      cross.lineTo(mid + dx * arm, mid + dy * arm);
    }
    let frame = 0;
    const draw = () => {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(video, sx, sy, span, span, 0, 0, canvas.width, canvas.height);
      const overlay = overlayRef.current;
      if (overlay?.width) ctx.drawImage(overlay, sx, sy, span, span, 0, 0, canvas.width, canvas.height);
      haloLine(ctx, cross, GRID_COLOR, 1.5 * dpr);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [at, mirrored, zoom, videoRef, overlayRef]);

  // Up and to the left of the cursor; flipped right or down where that would leave the video.
  let left = 0;
  let top = 0;
  if (at) {
    left = at.x - SIZE - GAP >= 0 ? at.x - SIZE - GAP : Math.min(at.x + GAP, at.w - SIZE);
    top = at.y - SIZE - GAP >= 0 ? at.y - SIZE - GAP : Math.min(at.y + GAP, at.h - SIZE);
  }
  return (
    <div ref={hostRef} aria-hidden className="contents">
      {active && at && (
        <canvas
          ref={canvasRef}
          className={`pointer-events-none absolute rounded-full border-2 border-accent shadow-lg ${mirrored ? "scale-x-[-1]" : ""}`}
          style={{ left, top, width: SIZE, height: SIZE }}
        />
      )}
    </div>
  );
}
