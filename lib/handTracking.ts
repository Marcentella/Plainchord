/**
 * Camera + hand tracking for the fingering check (plan: Camera fingering
 * check, Step 1). Browser-only wrapper around MediaPipe's HandLandmarker;
 * the geometry that turns landmarks into strings and frets lives in pure,
 * tested modules next to this one.
 *
 * Everything is self-hosted under /public (runtime in /mediapipe/<version>,
 * model in /models) and loaded only when the camera is first opened, the
 * same way alphaTab and Pitchy stay out of the main bundle. Nothing leaves
 * the device: frames go from the <video> straight into the model.
 */
import type { HandLandmarker, NormalizedLandmark } from "@mediapipe/tasks-vision";

// Must match the copy in public/mediapipe/ (node_modules/@mediapipe/tasks-vision/wasm,
// only the vision_wasm_internal.* pair: forVisionTasks() never loads the module_ one).
const WASM_PATH = "/mediapipe/1.2.2";
const MODEL_PATH = "/models/hand_landmarker-float16-v1.task";

export type Point = { x: number; y: number; z: number };
export type TrackedHand = {
  /** 21 points, normalized 0-1 to the video frame (unmirrored). MediaPipe's
   *  order: 0 wrist, 4 thumb tip, 8 index tip, 12 middle, 16 ring, 20 pinky. */
  landmarks: Point[];
  /** The subject's own hand ("Left"/"Right"), as MediaPipe guesses it. */
  handedness: string;
  score: number;
};
export type HandFrame = { hands: TrackedHand[]; inferenceMs: number };

/** Another hand needs this many more fingertips over the neck to take over from the one being read. */
export const SWITCH_MARGIN = 2;

/**
 * The fretting hand: of the hands with fingertips over the neck, the one
 * already being read (the nearest to its wrist last frame) unless another has
 * clearly more over the neck. Taking whichever had most each frame let a
 * forearm, flickering in as a "hand" over the neck, steal the reading for a
 * moment (live test, 2026-11-25). Without a previous wrist: the one with most.
 */
export function pickFrettingHand<H extends { landmarks: { x: number; y: number }[] }>(
  hands: { hand: H; onNeck: number }[],
  lastWrist: { x: number; y: number } | null,
): H | null {
  const candidates = hands.filter((c) => c.onNeck > 0);
  if (candidates.length === 0) return null;
  const most = candidates.reduce((a, b) => (b.onNeck > a.onNeck ? b : a));
  if (!lastWrist) return most.hand;
  const away = (c: (typeof candidates)[number]) => Math.hypot(c.hand.landmarks[0].x - lastWrist.x, c.hand.landmarks[0].y - lastWrist.y);
  const same = candidates.reduce((a, b) => (away(b) < away(a) ? b : a));
  return most.onNeck - same.onNeck >= SWITCH_MARGIN ? most.hand : same.hand;
}

export type HandTracker = {
  delegate: "GPU" | "CPU";
  /** Pairs of landmark indices to draw as bones. */
  connections: [number, number][];
  detect: (video: HTMLVideoElement, timestampMs: number) => HandFrame;
  /** MediaPipe's detection, presence and tracking thresholds together (HAND_CONFIDENCE at start): higher drops doubtful hands, like a forearm. */
  setConfidence: (value: number) => Promise<void>;
  close: () => void;
};

/** Downloads the model with progress (0-1), so a first open on a slow connection isn't a silent wait. */
async function fetchModel(onProgress: (fraction: number) => void): Promise<Uint8Array> {
  const response = await fetch(MODEL_PATH);
  if (!response.ok || !response.body) throw new Error(`Model download failed (${response.status})`);
  const total = Number(response.headers.get("Content-Length")) || 0;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (total) onProgress(Math.min(1, received / total));
  }
  const model = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    model.set(chunk, offset);
    offset += chunk.length;
  }
  return model;
}

/**
 * MediaPipe's detection, presence and tracking thresholds (its own default).
 * 0.7 kept a forearm from being taken for a hand, but was slow to pick up a
 * real one against a skin-coloured background (/dev/camera, 2026-11-25), and
 * dim light lowers a real hand's score the same way: back to 0.5.
 */
export const HAND_CONFIDENCE = 0.5;

export async function createHandTracker(onProgress: (fraction: number) => void = () => {}): Promise<HandTracker> {
  const [{ FilesetResolver, HandLandmarker }, model] = await Promise.all([
    import("@mediapipe/tasks-vision"),
    fetchModel(onProgress),
  ]);
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  const create = (delegate: "GPU" | "CPU") =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model, delegate },
      runningMode: "VIDEO",
      // Both hands: the picking hand gets detected too, and Step 2 keeps
      // whichever one sits on the calibrated neck.
      numHands: 2,
      minHandDetectionConfidence: HAND_CONFIDENCE,
      minHandPresenceConfidence: HAND_CONFIDENCE,
      minTrackingConfidence: HAND_CONFIDENCE,
    });

  // GPU (WebGL) is several times faster; some machines (no WebGL2, blocked
  // drivers, some phones) can't create it, and CPU still works there.
  let landmarker: HandLandmarker;
  let delegate: "GPU" | "CPU" = "GPU";
  try {
    landmarker = await create("GPU");
  } catch {
    delegate = "CPU";
    landmarker = await create("CPU");
  }

  return {
    delegate,
    connections: HandLandmarker.HAND_CONNECTIONS.map((c) => [c.start, c.end] as [number, number]),
    detect(video, timestampMs) {
      const started = performance.now();
      const result = landmarker.detectForVideo(video, timestampMs);
      return {
        inferenceMs: performance.now() - started,
        hands: result.landmarks.map((points: NormalizedLandmark[], i) => ({
          landmarks: points.map(({ x, y, z }) => ({ x, y, z })),
          handedness: result.handedness[i]?.[0]?.categoryName ?? "",
          score: result.handedness[i]?.[0]?.score ?? 0,
        })),
      };
    },
    setConfidence: (value) =>
      landmarker.setOptions({ minHandDetectionConfidence: value, minHandPresenceConfidence: value, minTrackingConfidence: value }),
    close: () => landmarker.close(),
  };
}

export type Camera = { stream: MediaStream; track: MediaStreamTrack; stop: () => void };

/**
 * 1280×720 is asked for as "ideal", not required: laptop webcams, USB
 * cameras and phones all answer with whatever they actually have. The
 * model works on a ~224 px crop anyway; the resolution is for the
 * calibration clicks and the user's own view of the neck.
 */
export async function openCamera(): Promise<Camera> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new DOMException("No camera API in this browser", "NotFoundError");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    // 30 fps asked for, not required: in dim light most webcams drop to ~15
    // on their own (longer exposure), which also blurs fast fingers.
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: "user" },
    audio: false,
  });
  return {
    stream,
    track: stream.getVideoTracks()[0],
    // Stopping the tracks (not just detaching the stream) is what turns the
    // camera light off.
    stop: () => stream.getTracks().forEach((track) => track.stop()),
  };
}

/**
 * Runs `onFrame` once per new camera frame. requestVideoFrameCallback fires
 * only when the camera delivers a frame, so the model never runs twice on
 * the same image; where it's missing (older Firefox) requestAnimationFrame
 * stands in, with a check that the video time moved. Inference is
 * synchronous, so a slow frame simply delays the next callback: frames are
 * dropped, never queued.
 *
 * A paused recording (/acordes?demo) delivers no new frames at all, yet the
 * calibration clicks, the grid and the magnifier still have to be drawn on
 * it, so while the video is paused the still frame is run again a few times
 * a second.
 */
const PAUSED_FRAME_MS = 100;

/**
 * A frame is skipped while the video has no size (its source just swapped,
 * e.g. the calibration photo going back to live: 0×0 until the stream
 * loads, and reading 0×0 pixels throws). And an error in one frame can't
 * stop the loop: the next frame is asked for whatever happens.
 */
export function startFrameLoop(video: HTMLVideoElement, frameCallback: (timestampMs: number) => void): () => void {
  const onFrame = (now: number) => {
    if (video.videoWidth && video.videoHeight) frameCallback(now);
  };
  let stopped = false;
  let lastPaused = -Infinity;
  let idle = 0;
  const idleTick = (now: number) => {
    if (stopped) return;
    try {
      if (video.paused && now - lastPaused >= PAUSED_FRAME_MS) {
        lastPaused = now;
        onFrame(now);
      }
    } finally {
      idle = requestAnimationFrame(idleTick);
    }
  };
  idle = requestAnimationFrame(idleTick);
  // Checked on the prototype, not `video`: TypeScript's DOM types assume
  // every browser has it and would treat the fallback below as unreachable.
  if ("requestVideoFrameCallback" in HTMLVideoElement.prototype) {
    let handle = 0;
    const tick = (now: number) => {
      if (stopped) return;
      try {
        onFrame(now);
      } finally {
        handle = video.requestVideoFrameCallback(tick);
      }
    };
    handle = video.requestVideoFrameCallback(tick);
    return () => {
      stopped = true;
      video.cancelVideoFrameCallback(handle);
      cancelAnimationFrame(idle);
    };
  }
  let handle = 0;
  let lastTime = -1;
  const tick = (now: number) => {
    if (stopped) return;
    try {
      if (video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        onFrame(now);
      }
    } finally {
      handle = requestAnimationFrame(tick);
    }
  };
  handle = requestAnimationFrame(tick);
  return () => {
    stopped = true;
    cancelAnimationFrame(handle);
    cancelAnimationFrame(idle);
  };
}

/**
 * The webcam's own image controls, where it exposes them (Image Capture
 * constraints; Chrome supports them on many UVC webcams). Unlike a CSS
 * filter on the <video>, these change the frames the model reads: in a dim
 * room auto-exposure brightens everything to suit the dark areas and washes
 * out pale, well-lit hands — manual exposure fixes that at the source.
 */
export type CameraControlName = "exposureTime" | "exposureCompensation" | "brightness" | "contrast";
export type CameraControl = { name: CameraControlName; min: number; max: number; step: number; value: number };
export type CameraControls = {
  /** null when the camera doesn't offer manual exposure at all. */
  manualExposure: boolean | null;
  controls: CameraControl[];
};

const CONTROL_NAMES: CameraControlName[] = ["exposureTime", "exposureCompensation", "brightness", "contrast"];
type Range = { min: number; max: number; step?: number };

export function cameraControls(track: MediaStreamTrack): CameraControls {
  // Not in TypeScript's DOM types yet (Image Capture spec), hence the casts.
  const caps = (track.getCapabilities?.() ?? {}) as Record<string, unknown>;
  const settings = track.getSettings() as Record<string, unknown>;
  const modes = caps.exposureMode as string[] | undefined;
  return {
    manualExposure: modes?.includes("manual") ? settings.exposureMode === "manual" : null,
    controls: CONTROL_NAMES.flatMap((name) => {
      const range = caps[name] as Range | undefined;
      if (!range || typeof range.min !== "number" || range.max <= range.min) return [];
      return [{ name, min: range.min, max: range.max, step: range.step || (range.max - range.min) / 100, value: Number(settings[name] ?? range.min) }];
    }),
  };
}

export async function setCameraControl(track: MediaStreamTrack, values: Partial<Record<CameraControlName | "exposureMode", number | string>>) {
  await track.applyConstraints({ advanced: [values as MediaTrackConstraintSet] });
}
