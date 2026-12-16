"use client";

/**
 * The camera fingering pipeline as one hook, shared by the real check
 * (components/CameraCheckModal.tsx) and the measuring page (/dev/camera):
 *
 * camera -> MediaPipe hand landmarks -> (neck following moves the
 * calibration) -> fretting hand = most fingertips over the neck -> One Euro
 * filter on all 21 of its points -> string/fret per finger -> stabilized
 * readings
 *
 * The frame loop runs outside React (refs, a <canvas> drawn per frame);
 * React state is refreshed a few times a second, enough for text and the
 * chord diagram without re-rendering on every frame.
 */
import { useEffect, useRef, useState } from "react";
import {
  cameraControls,
  createHandTracker,
  openCamera,
  pickFrettingHand,
  setCameraControl,
  startFrameLoop,
  type CameraControls,
  type HandTracker,
  type TrackedHand,
} from "./handTracking";
import {
  PRESS_PULLBACK,
  calibrate,
  fretAt,
  isCalibration,
  neckUV,
  onNeck,
  pressPoint,
  stringAt,
  fretPositionIn,
  imageAt,
  wireAt,
  LAST_READ_FRET,
  type Calibration,
  type CalibrationError,
  type CalibrationFret,
  type Vec2,
} from "./fretMapping";
import { FINGERTIP_FILTER, OneEuroFilter, type OneEuroSettings } from "./oneEuroFilter";
import { JumpGate } from "./jumpGate";
import { NeckTracker, type Gray } from "./neckTracking";
import { FingerLock, ReadingStabilizer, expectedFingers, matchFingering, chordConfidence, type FingerPosition, type FingerReading, type LockVia } from "./chordFingerCheck";
import { COVERED_BELOW, targetSimilarity, type NeckSnapshot } from "./neckCover";
import type { Chord } from "./chords";
import { micErrorFor } from "./micInput";
import { cssColor, drawClicks, drawFingertip, drawGrid, drawNeckPoints, drawSkeleton, drawTargets, targetPoint } from "./fingerCameraDraw";
import { detectFretWires, followWires, profileBox } from "./fretDetection";
import { TipOffsets } from "./fingerRefiner";
import { Spread } from "./spread";
import { createFingerRefiner, type FingerRefiner } from "./fingerRefinerModel";
import { createRtmPose, type RtmPose } from "./rtmPose";
import { LightWatch, boxAround, lightIssue, lightStats, type LightIssue, type LightStats } from "./lightCheck";

/** "high": RTMPose + its refiner, a ~30 MB download and slower corrections, for fingers the normal mode misreads. */
export type Precision = "normal" | "high";
export type HighPrecisionStatus = "off" | "loading" | "ready" | "failed";
export type CameraStatus = "idle" | "loading" | "running" | "denied" | "unavailable" | "error";
export type CameraStats = {
  fps: number;
  inferenceMs: number;
  /** Main-thread time per frame, everything included (the hand model's inference too). */
  frameMs: number;
  /** Refiner (and RTMPose in high precision): answers per second and mean time from asking to the answer. */
  refinerHz: number;
  refinerMs: number;
  hands: number;
  width: number;
  height: number;
};
export type NeckState = { state: "off" | "following" | "lost"; points: number; ms: number };
/** Fret measurement: waiting for the hand to leave the neck, done (how many of how many wires), or not possible. */
export type FretState = { state: "none" | "waiting" | "measured" | "model"; found: number; total: number };

/** MediaPipe landmarks for index..pinky — fingers 1-4, the same numbering data/chords.json uses. */
const FINGERTIPS = [8, 12, 16, 20];
const FINGER_DIPS = [7, 11, 15, 19];
const STATE_EVERY_MS = 200;
/** Per frame, how far the shape bar moves toward the latest score: it fills over about half a second instead of twitching. */
const SHAPE_EASE = 0.12;
/** Light check: a few times a second is plenty for light that changes slowly. */
const LIGHT_EVERY_MS = 250;
// Fingertip refiner (lib/fingerRefiner.ts): versioned paths, like the hand model's.
const REFINER_MODEL = "/models/fingertip-refiner-v1.onnx";
// High precision: RTMPose re-reads the hand, then the refiner trained on its points.
// Stored in half precision: half the download, same answers on our recordings (94 % either way).
const RTM_MODEL = "/models/rtmpose-m-hand-fp16-v1.onnx";
const REFINER_RTM_MODEL = "/models/fingertip-refiner-rtm-v1.onnx";
const REFINER_RUNTIME = "/onnxruntime/1.31.1/";
/** A hand that isn't read is drawn only once it's been seen this long without a break. */
const OTHER_HAND_MS = 250;
/** Fretting hand gone this long: forget its filtered positions instead of gliding from stale ones. */
const LOST_HAND_MS = 300;
// Share of the way a drawn dot moves toward its goal each frame (~0.3 s at 10-15 fps).
const GLIDE = 0.3;
/**
 * Neck following runs on a downscaled grayscale copy of the frame: optical
 * flow needs texture, not resolution, and at 480 px wide a frame costs
 * ~14 ms (tests: under 0.4 px of corner error with a hand over the neck).
 */
const TRACK_WIDTH = 480;
/** Measuring waits this long for the hand to leave the neck, then measures anyway (the median copes with a partial cover). */
const MEASURE_WAIT_MS = 3000;
/** Seconds between "Congelar" and the photo the corners are marked on: time to get into position with the guitar. */
const CAL_COUNTDOWN_S = 3;
/** After a calibration on a photo, the live picture returns at once but the neck is only looked for after this
 *  long, grid hidden meanwhile: time to get back into position, so the search doesn't catch the guitar mid-move. */
const NECK_HOLD_MS = 1600;
/** The grid's glide from predicted to measured wires: a one-off state change, so short and ease-out. */
const SETTLE_MS = 180;
/** Share of the way to each frame's fitted wires the grid moves (fret following): a frame's fit is a little noisy. */
const FOLLOW_GAIN = 0.5;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

export type FingerCameraOptions = {
  /** Text above each fingertip, e.g. the dev page's "c5 t3". */
  caption?: (reading: FingerReading) => string | undefined;
  /** Fingertip dot color (finger 1-4 and its stable reading); the accent color otherwise. */
  fingerColor?: (finger: number, reading: FingerReading, locked: boolean, chord: Chord | undefined) => string | undefined;
  /** The chord being checked, read every frame. With one, fingers that read
   *  right lock in place (lib/chordFingerCheck.ts's FingerLock). */
  target?: () => Chord | undefined;
  /** Read every frame. /dev/camera's lock experiments (lib/chordFingerCheck.ts's LockMode): a wider lock area, and the covered-spot rescue;
   *  and the check's neck options: anchoring the grid to the board's edges, following the fret wires. */
  experiments?: () => { wide: boolean; rescue: boolean; anchor?: boolean; frets?: boolean };
  /** /dev/camera: measure how far each finger's reading wanders at each stage (see JitterRow). */
  diagnose?: boolean;
};

/**
 * /dev/camera's jitter by stage, per finger: how far the reading wandered
 * over the last 2 s, in string spacings and fret spaces, at the hand model's
 * raw tip, after the One Euro smoothing, and after the refiner's offset; plus
 * how many times the finger switched between a refined and an unrefined
 * point. A reading flips once a point moves about 0.65 of a string.
 */
export type JitterRow = {
  rawString: number | null;
  rawFret: number | null;
  smoothString: number | null;
  smoothFret: number | null;
  finalString: number | null;
  finalFret: number | null;
  switches: number;
};

/** Fingertip press points of a hand in the neck plane, and how many sit on the neck. */
function neckPoints(hand: TrackedHand, cal: Calibration, pullback: number): { points: Vec2[]; onNeckCount: number } {
  const points = FINGERTIPS.map((tip, i) => neckUV(cal, pressPoint(hand.landmarks[tip], hand.landmarks[FINGER_DIPS[i]], pullback)));
  return { points, onNeckCount: points.filter((p) => onNeck(p, cal.wires)).length };
}

export function useFingerCamera(options: FingerCameraOptions = {}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<CameraStatus>("idle");
  // The video shows as soon as the camera is on, but the hand model's first
  // detect() (GPU warm-up) holds things up for ~3 s after that; until it has
  // returned once, calibrating isn't possible yet. False again on every start.
  const [ready, setReady] = useState(false);
  const [refinerFailed, setRefinerFailed] = useState(false);
  const [precision, setPrecision] = useState<Precision>("normal");
  const [highStatus, setHighStatus] = useState<HighPrecisionStatus>("off");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [delegate, setDelegate] = useState("—");
  const [stats, setStats] = useState<CameraStats | null>(null);
  const [mirrored, setMirrored] = useState(true);
  const [clicks, setClicks] = useState<Vec2[]>([]);
  const [calibrating, setCalibrating] = useState(false);
  const [calibrated, setCalibrated] = useState(false);
  const [calFret, setCalFret] = useState<CalibrationFret>(12);
  const [calError, setCalError] = useState<CalibrationError | null>(null);
  /** Seconds left before the calibration photo, or null. */
  const [countdown, setCountdown] = useState<number | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // The calibration is being marked on a photo (setFrozen): the loop lets
  // the live picture back once the neck tracker and the frets have it.
  const calPhotoRef = useRef(false);
  const neckHoldRef = useRef(0); // performance.now() until which the neck isn't looked for (NECK_HOLD_MS)
  const [readings, setReadings] = useState<FingerReading[]>([null, null, null, null]);
  const [stableReadings, setStableReadings] = useState<FingerReading[]>([null, null, null, null]);
  // Continuous fingertip positions from the latest frame (not React state:
  // read on demand, e.g. at a strum's start, never rendered).
  const positionsRef = useRef<FingerPosition[]>([null, null, null, null]);
  const [locked, setLocked] = useState<boolean[]>([false, false, false, false]);
  const [controls, setControls] = useState<CameraControls | null>(null);
  const [follow, setFollow] = useState(true);
  const [pullback, setPullback] = useState(PRESS_PULLBACK);
  const [neckState, setNeckState] = useState<NeckState>({ state: "off", points: 0, ms: 0 });
  const [fretState, setFretState] = useState<FretState>({ state: "none", found: 0, total: LAST_READ_FRET });
  const [lightIssueShown, setLightIssueShown] = useState<LightIssue | null>(null);
  const [lightNumbers, setLightNumbers] = useState<LightStats | null>(null);
  // Rescue experiment: how much each target spot still looks like the empty
  // neck (null: no empty-neck picture yet), and which rule locked each finger.
  const [coverScores, setCoverScores] = useState<(number | null)[] | null>(null);
  const [jitter, setJitter] = useState<JitterRow[] | null>(null);
  const [lockVia, setLockVia] = useState<(LockVia | null)[]>([null, null, null, null]);
  const [shape, setShape] = useState<number | null>(null);

  const trackerRef = useRef<HandTracker | null>(null);
  const refinerRef = useRef<FingerRefiner | null>(null);
  // High precision's two models, loaded the first time it is picked; null until both are in.
  const highRef = useRef<{ rtm: RtmPose; refiner: FingerRefiner } | null>(null);
  const precisionRef = useRef<Precision>("normal");
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const stopRef = useRef<() => void>(() => {});
  // Read every frame by the loop, which is created once per camera start.
  const calRef = useRef<Calibration | null>(null);
  const clicksRef = useRef<Vec2[]>([]);
  const mirroredRef = useRef(true);
  const followRef = useRef(true);
  const pullbackRef = useRef(PRESS_PULLBACK);
  // Shared by every landmark's filter (they keep a reference), so /dev/camera can tune it live.
  const filterSettings = useRef<OneEuroSettings>({ ...FINGERTIP_FILTER });
  const optionsRef = useRef(options);
  const neckRef = useRef<NeckTracker | null>(null);
  // Set when a calibration lands: the loop starts the neck tracker on the
  // next frame, the first one it has a grayscale copy of.
  const startNeckRef = useRef(false);
  // Set by a calibration (or "Medir trastes"): measure the fret wires on the
  // next frames, once the hand is off the neck. Holds when it was asked.
  const measureRef = useRef<number | null>(null);
  // Same stale-request guard as TunerModal: a camera prompt or model load
  // that resolves after stop() must tear down, not start unseen.
  const tokenRef = useRef(0);

  useEffect(() => {
    optionsRef.current = options;
  });
  useEffect(() => {
    mirroredRef.current = mirrored;
  }, [mirrored]);
  useEffect(() => {
    pullbackRef.current = pullback;
  }, [pullback]);
  useEffect(() => {
    followRef.current = follow;
    // Turning it back on restarts from wherever the calibration is now.
    neckRef.current = null;
    startNeckRef.current = follow && calRef.current !== null;
  }, [follow]);

  // High precision: loaded the first time it is picked, kept afterwards.
  useEffect(() => {
    precisionRef.current = precision;
    if (precision !== "high" || highRef.current) return;
    let cancelled = false;
    setHighStatus("loading");
    Promise.all([createRtmPose(RTM_MODEL, REFINER_RUNTIME), createFingerRefiner(REFINER_RTM_MODEL, REFINER_RUNTIME)])
      .then(([rtm, refiner]) => {
        if (cancelled || highRef.current) {
          rtm.close();
          refiner.close();
          return;
        }
        highRef.current = { rtm, refiner };
        setHighStatus("ready");
      })
      .catch(() => !cancelled && setHighStatus("failed"));
    return () => {
      cancelled = true;
    };
  }, [precision]);

  // /dev/camera: the current frame fed back as the source (redrawn ~15 times a
  // second: the loop runs once per new video frame), calibration kept. On the
  // same picture every frame, whatever still moves is the pipeline's own jitter.
  const unfreezeRef = useRef<(() => void) | null>(null);
  const [frozen, setFrozenState] = useState(false);
  function setFrozen(on: boolean) {
    const video = videoRef.current;
    if (!on || !video) {
      unfreezeRef.current?.();
      unfreezeRef.current = null;
      setFrozenState(false);
      return;
    }
    if (unfreezeRef.current || !video.videoWidth) return;
    const snapshot = document.createElement("canvas");
    snapshot.width = video.videoWidth;
    snapshot.height = video.videoHeight;
    snapshot.getContext("2d")!.drawImage(video, 0, 0);
    const feed = document.createElement("canvas");
    feed.width = snapshot.width;
    feed.height = snapshot.height;
    const feedCtx = feed.getContext("2d")!;
    const draw = () => feedCtx.drawImage(snapshot, 0, 0);
    draw();
    const timer = setInterval(draw, 66);
    const still = feed.captureStream(15);
    const live = video.srcObject;
    video.srcObject = still;
    void video.play().catch(() => {});
    unfreezeRef.current = () => {
      clearInterval(timer);
      still.getTracks().forEach((track) => track.stop());
      video.srcObject = live;
      void video.play().catch(() => {});
    };
    setFrozenState(true);
  }

  function stop() {
    cancelCountdown();
    calPhotoRef.current = false;
    setFrozen(false);
    tokenRef.current++;
    stopRef.current();
    stopRef.current = () => {};
    trackRef.current = null;
    setStats(null);
    setControls(null);
    setStatus("idle");
  }

  // Unmount: camera off and the model's WASM/GPU memory freed.
  useEffect(
    () => () => {
      if (countdownRef.current) clearInterval(countdownRef.current);
      unfreezeRef.current?.();
      tokenRef.current++;
      stopRef.current();
      trackerRef.current?.close();
      trackerRef.current = null;
      refinerRef.current?.close();
      refinerRef.current = null;
      highRef.current?.rtm.close();
      highRef.current?.refiner.close();
      highRef.current = null;
    },
    [],
  );

  /** `file`: a recorded video instead of the webcam (/acordes?demo's backup for bad light). Played from memory, looped; never uploaded. */
  async function start(file?: File) {
    const token = ++tokenRef.current;
    // A calibration made on the webcam doesn't fit a recording's framing.
    if (file) {
      calRef.current = null;
      neckRef.current = null;
      setCalibrated(false);
    }
    setStatus("loading");
    setReady(false);
    setProgress(0);
    setError("");
    const cleanups: (() => void)[] = [];
    stopRef.current = () => cleanups.forEach((fn) => fn());
    try {
      // Camera and model in parallel: the permission prompt and the ~22 MB
      // first download overlap instead of adding up.
      const [camera, tracker] = await Promise.all([
        file
          ? null
          : openCamera().then((c) => {
              cleanups.push(c.stop);
              return c;
            }),
        trackerRef.current ? Promise.resolve(trackerRef.current) : createHandTracker(setProgress),
      ]);
      trackerRef.current = tracker; // kept across stop/start: reloading the model is the slow part
      // The refiner loads behind the camera, not in front of it: the check works
      // without it (the hand model's own fingertips), just less precisely.
      if (!refinerRef.current) {
        createFingerRefiner(REFINER_MODEL, REFINER_RUNTIME)
          .then((refiner) => {
            if (refinerRef.current) refiner.close();
            else refinerRef.current = refiner;
            setRefinerFailed(false);
          })
          .catch(() => setRefinerFailed(true));
      }
      if (token !== tokenRef.current) return;

      const video = videoRef.current!;
      if (camera) {
        video.srcObject = camera.stream;
      } else {
        // ponytail: the loop jumps back to the start; neck following may lose the neck there, recalibrate if so.
        const url = URL.createObjectURL(file!);
        video.src = url;
        video.loop = true;
        cleanups.push(() => {
          video.removeAttribute("src");
          video.load();
          URL.revokeObjectURL(url);
        });
      }
      await video.play();
      if (token !== tokenRef.current) return;
      trackRef.current = camera?.track ?? null;
      setControls(camera ? cameraControls(camera.track) : null);
      setDelegate(tracker.delegate);
      setStatus("running");

      const canvas = canvasRef.current!;
      // Offscreen copy of the frame for neck following, read back every frame.
      const grabber = document.createElement("canvas");
      const grabCtx = grabber.getContext("2d", { willReadFrequently: true })!;
      const grab = (): Gray => {
        const tw = TRACK_WIDTH;
        const th = Math.round((TRACK_WIDTH * video.videoHeight) / video.videoWidth);
        if (grabber.width !== tw) grabber.width = tw;
        if (grabber.height !== th) grabber.height = th;
        grabCtx.drawImage(video, 0, 0, tw, th);
        const rgba = grabCtx.getImageData(0, 0, tw, th).data;
        const data = new Float32Array(tw * th);
        for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
        return { data, width: tw, height: th };
      };
      // Full-resolution copy for fret measuring and following: the camera's own
      // pixels, not the 480 px tracking copy. With a box, only that part is
      // copied (the rest of the buffer is stale): following reads just the neck,
      // and a full-frame readback every frame cost slow laptops several fps.
      const fullGrabber = document.createElement("canvas");
      const fullCtx = fullGrabber.getContext("2d", { willReadFrequently: true })!;
      let fullData = new Float32Array(0);
      const grabFull = (box?: { x: number; y: number; w: number; h: number }): Gray => {
        const W = video.videoWidth;
        const H = video.videoHeight;
        if (fullGrabber.width !== W) fullGrabber.width = W;
        if (fullGrabber.height !== H) fullGrabber.height = H;
        if (fullData.length !== W * H) fullData = new Float32Array(W * H);
        const { x, y, w, h } = box ?? { x: 0, y: 0, w: W, h: H };
        fullCtx.drawImage(video, x, y, w, h, x, y, w, h);
        const rgba = fullCtx.getImageData(x, y, w, h).data;
        for (let r = 0, j = 0; r < h; r++) {
          for (let c = 0, i = (y + r) * W + x; c < w; c++, i++, j += 4) fullData[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
        }
        return { data: fullData, width: W, height: H };
      };
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      let settle: { from: number[]; to: number[]; start: number } | null = null;
      let neckMs = 0;
      let neckStatus: NeckState["state"] = "off";
      // The wires as measured ("Medir trastes"), what fret following maps from; and whether the grid's are followed ones.
      let referenceWires: number[] | null = null;
      let wiresFollowed = false;
      // One filter pair per landmark of the hand being read: the skeleton,
      // knuckles and fingertips all come from the same smoothed points, so
      // what's drawn is exactly what's read.
      const filterBank = () => Array.from({ length: 21 }, () => ({ x: new OneEuroFilter(filterSettings.current), y: new OneEuroFilter(filterSettings.current) }));
      const filters = filterBank();
      // The other hands (strumming; both, while neither is on the neck) are only
      // drawn, never read, but unsmoothed they jitter in plain view (live test,
      // 2026-11-25): they get their own filters. Two, as numHands is 2.
      const otherFilters = [filterBank(), filterBank()];
      // Since when each of those has been seen without a break: one is drawn only
      // after OTHER_HAND_MS. A false detection on the background blinks on and off
      // several times a second in one spot (live test, 2026-12-14); a real hand stays.
      const otherSince: (number | null)[] = [null, null];
      // Holds the read hand through a teleport, before the smoothing (lib/jumpGate.ts).
      const jumpGate = new JumpGate<TrackedHand["landmarks"][number]>();
      const smooth = (hand: TrackedHand, bank = filters): TrackedHand => ({
        ...hand,
        landmarks: hand.landmarks.map((p, i) => ({
          // Filtered in pixels, the filter's tuning unit.
          x: bank[i].x.filter(p.x * canvas.width, now / 1000) / canvas.width,
          y: bank[i].y.filter(p.y * canvas.height, now / 1000) / canvas.height,
          z: p.z,
        })),
      });
      let now = 0;
      const stabilizer = new ReadingStabilizer();
      const fingerLock = new FingerLock();
      const tipOffsets = new TipOffsets();
      // The dots as drawn: a locked finger's glides onto its target ring and stays
      // still there (the magnet); unlocked, it glides back to the tracked tip.
      // Visual only: the readings never use these. ponytail: a fixed share per
      // frame, so the glide takes a little longer at low fps.
      const drawnTips: ({ x: number; y: number } | null)[] = [null, null, null, null];
      const probes = Array.from({ length: 4 }, () => ({
        rs: new Spread(), rf: new Spread(), ss: new Spread(), sf: new Spread(), fs: new Spread(), ff: new Spread(),
        switches: new Spread(), wasRefined: null as boolean | null,
      }));
      let refining = false;
      // Which models the current offsets came from: switching precision drops them.
      let offsetsFrom: Precision = "normal";
      // What the check sees: stable readings, with locked fingers held on their target.
      let shown: FingerReading[] = [null, null, null, null];
      let lockedState = [false, false, false, false];
      const previous: FingerReading[] = [null, null, null, null];
      let stable: FingerReading[] = [null, null, null, null];
      let lastSeen = 0;
      // Where the fretting hand's wrist was, so the same hand keeps being read.
      let frettingWrist: Vec2 | null = null;
      let frettingSeen = 0;
      // The empty neck, taken with the fret measuring when the hand is off it (rescue experiment).
      let emptyNeck: NeckSnapshot | null = null;
      let scores: (number | null)[] | null = null;
      let viaState: (LockVia | null)[] = [null, null, null, null];
      let shapeShown: number | null = null;
      let frames = 0;
      let inferenceTotal = 0;
      let frameTotal = 0;
      let refinerTotal = 0;
      let refinerAnswers = 0;
      let lastHands = 0;
      let windowStart = performance.now();
      let warmedUp = false;
      const lightWatch = new LightWatch();
      let lastLight = -Infinity;
      let lightShown: LightIssue | null = null;
      let lightLatest: LightStats | null = null;
      setLightIssueShown(null);

      const stopLoop = startFrameLoop(video, (frameTime) => {
        const frameStart = performance.now();
        now = frameTime;
        if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
        if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
        const { width: w, height: h } = canvas;
        const scale = Math.max(1, w / 640);
        const ctx = canvas.getContext("2d")!;
        const frame = tracker.detect(video, now);
        if (!warmedUp) {
          warmedUp = true;
          setReady(true);
        }
        const mirror = mirroredRef.current;
        const { caption, fingerColor, target, experiments, diagnose } = optionsRef.current;
        ctx.clearRect(0, 0, w, h);
        // The tracking copy of this frame, if neck following grabbed one.
        let frameGray: Gray | null = null;

        // Neck following: move the calibration with the guitar before
        // anything is read off it this frame.
        const current = calRef.current;
        const holding = performance.now() < neckHoldRef.current;
        if (followRef.current && current && !(holding && neckRef.current && !startNeckRef.current)) {
          const started = performance.now();
          const gray = (frameGray = grab());
          const toPx = (p: Vec2) => ({ x: p.x * gray.width, y: p.y * gray.height });
          const handPx = frame.hands.flatMap((hand) => hand.landmarks.map(toPx));
          if (startNeckRef.current || !neckRef.current) {
            neckRef.current = new NeckTracker(gray, current.corners.map(toPx), handPx);
            startNeckRef.current = false;
            neckStatus = "following";
          } else {
            neckRef.current.anchored = !!experiments?.().anchor;
            const result = neckRef.current.update(gray, handPx);
            if (result.corners) {
              const moved = calibrate(
                result.corners.map((p) => ({ x: p.x / gray.width, y: p.y / gray.height })),
                current.fret,
                true,
                { wires: current.wires, found: current.found },
              );
              // A moved calibration that no longer looks like a neck is a bad
              // fit, not the guitar: keep the last good one.
              if (isCalibration(moved)) calRef.current = moved;
              neckStatus = "following";
            } else {
              neckStatus = "lost";
            }
          }
          // Fret following (an option): neck following moves the grid as a whole and can't
          // foreshorten it, so a guitar coming nearer or turning slides the far frets off.
          const moved = calRef.current;
          const box = moved && profileBox(moved, video.videoWidth, video.videoHeight);
          if (moved?.wires && box && referenceWires && measureRef.current === null && experiments?.().frets) {
            const found = followWires(grabFull(box), moved, referenceWires, moved.wires);
            if (found) {
              calRef.current = { ...moved, wires: moved.wires.map((wire, n) => wire + FOLLOW_GAIN * (found[n] - wire)) };
              wiresFollowed = true;
            }
          } else if (wiresFollowed && moved && referenceWires) {
            calRef.current = { ...moved, wires: referenceWires };
            wiresFollowed = false;
          }
          neckMs = performance.now() - started;
          const pts = (neckRef.current?.points ?? []).map((p) => ({ x: p.x / gray.width, y: p.y / gray.height }));
          drawNeckPoints(ctx, pts, neckStatus === "lost", w, h, scale);
        } else {
          neckStatus = "off";
        }
        const cal = calRef.current;

        // Light check, on the neck once calibrated, else around the hands (where
        // the neck will be), else the whole picture.
        if (now - lastLight >= LIGHT_EVERY_MS) {
          lastLight = now;
          const gray = frameGray ?? grab();
          const box = cal
            ? boxAround(cal.corners, 0.15, gray.width, gray.height)
            : boxAround(frame.hands.flatMap((hand) => hand.landmarks), 0.5, gray.width, gray.height);
          lightLatest = box ? lightStats(gray, box) : lightStats(gray);
          const shownNow = lightWatch.update(lightIssue(lightLatest, !box), now);
          if (shownNow !== lightShown) {
            lightShown = shownNow;
            setLightIssueShown(shownNow);
          }
        }

        // The fretting hand has fingertips over the neck (the picking hand gets
        // detected too and must not be read); the one already read keeps it.
        let fretting: TrackedHand | null = null;
        if (cal) {
          const last = frettingWrist && now - frettingSeen < LOST_HAND_MS ? frettingWrist : null;
          fretting = pickFrettingHand(
            frame.hands.map((hand) => ({ hand, onNeck: neckPoints(hand, cal, pullbackRef.current).onNeckCount })),
            last,
          );
          if (fretting) {
            frettingWrist = fretting.landmarks[0];
            frettingSeen = now;
          }
        }

        // Fret measuring: on the first frame after a calibration with the hand
        // off the neck (or after MEASURE_WAIT_MS regardless).
        if (cal && measureRef.current !== null) {
          const handOnNeck = frame.hands.some((hand) => neckPoints(hand, cal, pullbackRef.current).onNeckCount > 0);
          // On the calibration photo waiting changes nothing: measure it as it is.
          if (!handOnNeck || calPhotoRef.current || now - measureRef.current > MEASURE_WAIT_MS) {
            measureRef.current = null;
            const measured = detectFretWires(grabFull(), cal);
            referenceWires = measured?.wires ?? null;
            wiresFollowed = false;
            // Only a picture without the hand on it is an empty neck.
            emptyNeck = handOnNeck ? null : { gray: frameGray ?? grab(), cal: measured ? { ...cal, wires: measured.wires, found: measured.found } : cal };
            if (measured) {
              const from = Array.from({ length: LAST_READ_FRET + 1 }, (_, n) => wireAt(n, cal.wires));
              calRef.current = { ...cal, wires: measured.wires, found: measured.found };
              // Frets found where the calibration says the neck is: it's back in place,
              // so a lost neck is followed again from here.
              if (neckStatus === "lost") startNeckRef.current = followRef.current;
              settle = reducedMotion ? null : { from, to: measured.wires, start: now };
              setFretState({ state: "measured", found: measured.found.filter(Boolean).length - 1, total: LAST_READ_FRET });
            } else {
              setFretState({ state: "model", found: 0, total: LAST_READ_FRET });
            }
          } else {
            setFretState((s) => (s.state === "waiting" ? s : { state: "waiting", found: 0, total: LAST_READ_FRET }));
          }
        }
        // The photo has done its job: the tracker learned the neck on it and the
        // frets were measured on it. Live again: the guitar is wherever the
        // player is now, which the tracker's whole-frame search expects.
        if (
          calPhotoRef.current &&
          calRef.current &&
          (neckRef.current || !followRef.current) &&
          measureRef.current === null
        ) {
          calPhotoRef.current = false;
          neckHoldRef.current = performance.now() + NECK_HOLD_MS;
          neckRef.current?.expectJump();
          unfreezeRef.current?.();
          unfreezeRef.current = null;
          setFrozenState(false);
        }
        const gridCal = calRef.current;
        if (gridCal) {
          let shownWires = gridCal.wires;
          if (settle) {
            const t = Math.min(1, (now - settle.start) / SETTLE_MS);
            const k = easeOut(t);
            shownWires = settle.to.map((to, n) => settle!.from[n] + (to - settle!.from[n]) * k);
            if (t >= 1) settle = null;
          }
          // Not on the guitar right now (getting back into position, or lost): shown where
          // it was, faded, so the player sees where it's expected.
          drawGrid(ctx, gridCal, w, h, scale, shownWires, holding || neckStatus === "lost" ? 0.7 : 1);
        }
        // Before calibration there's no neck to pick the fretting hand by:
        // the first hand found is the one smoothed and drawn in full.
        const main = cal ? fretting : (frame.hands[0] ?? null);
        // Marking the corners on the calibration photo: the hand frozen in it
        // only gets in the way of the clicks, so it isn't drawn.
        const onPhoto = calPhotoRef.current;
        const read = main ? { ...main, landmarks: jumpGate.gate(main.landmarks, canvas.width, canvas.height) } : null;
        const smoothed = read ? smooth(read) : null;
        const others = frame.hands.filter((hand) => hand !== main);
        otherFilters.forEach((bank, k) => {
          if (others[k]) {
            otherSince[k] ??= now;
            const hand = smooth(others[k], bank);
            if (now - otherSince[k]! >= OTHER_HAND_MS && !onPhoto) drawSkeleton(ctx, hand, tracker.connections, w, h, scale, cal !== null);
          } else {
            otherSince[k] = null;
            bank.forEach((f) => {
              f.x.reset();
              f.y.reset();
            });
          }
        });
        if (smoothed) {
          lastSeen = now;
          if (!onPhoto) drawSkeleton(ctx, smoothed, tracker.connections, w, h, scale, false);
        }

        const tips: Vec2[] = [];
        const positions: FingerPosition[] = [null, null, null, null];
        if (cal && smoothed) {
          // Ask the refiner where the fingers really press. It answers a few
          // frames later, so the answer is kept as an offset from the hand
          // model's tip (TipOffsets) and one request runs at a time.
          // High precision re-reads the hand with RTMPose first; MediaPipe keeps
          // following it every frame either way.
          const high = precisionRef.current === "high" ? highRef.current : null;
          const path: Precision = high ? "high" : "normal";
          if (path !== offsetsFrom) {
            tipOffsets.reset();
            offsetsFrom = path;
          }
          const refiner = high ? high.refiner : refinerRef.current;
          if (refiner && read && !refining) {
            refining = true;
            const askedAt = performance.now();
            fullGrabber.width = video.videoWidth;
            fullGrabber.height = video.videoHeight;
            fullCtx.drawImage(video, 0, 0);
            const frame = fullCtx.getImageData(0, 0, video.videoWidth, video.videoHeight);
            // Offsets are measured from the smoothed tip, the one they're added to: from the raw
            // tip, each answer carried that frame's jitter into the dots (live test, 2026-11-25).
            // The refiner reads the smoothed hand too: fed the raw one, its patch followed the hand
            // model's drift, and on a frozen frame its answers wandered more than the smoothed tips
            // (finger on the high e: 0.53 of a string smoothed, 0.72 after the refiner; reading the
            // smoothed hand, 0.12 and 0.13; /dev/camera, 2026-12-14).
            const asked = FINGERTIPS.map((tip) => neckUV(cal, smoothed.landmarks[tip]));
            (high ? high.rtm.detect(frame, read.landmarks) : Promise.resolve(smoothed.landmarks))
              .then((hand) => refiner.refine(frame, cal, hand))
              .then((answer) => {
                // An answer from the models just switched away from no longer applies.
                if (path === offsetsFrom) answer?.forEach((refined, i) => tipOffsets.update(i, asked[i], refined));
              })
              .catch(() => {})
              .finally(() => {
                refining = false;
                refinerTotal += performance.now() - askedAt;
                refinerAnswers++;
              });
          }
          FINGERTIPS.forEach((tip, i) => {
            const refined = tipOffsets.apply(i, neckUV(cal, smoothed.landmarks[tip]));
            const press = refined
              ? imageAt(cal, refined.x, refined.y)
              : pressPoint(smoothed.landmarks[tip], smoothed.landmarks[FINGER_DIPS[i]], pullbackRef.current);
            tips.push(press);
            const neck = refined ?? neckUV(cal, press);
            let reading: FingerReading = null;
            if (onNeck(neck, cal.wires)) {
              positions[i] = { string: neck.y * 5, fret: fretPositionIn(neck.x, cal.wires) };
              const s = stringAt(neck.y, previous[i]?.string ?? null);
              const f = fretAt(neck.x, previous[i]?.fret ?? null, cal.wires);
              if (s !== null && f !== null) reading = { string: s, fret: f };
            }
            previous[i] = reading;
            if (diagnose && main) {
              const pr = probes[i];
              const raw = neckUV(cal, pressPoint(main.landmarks[tip], main.landmarks[FINGER_DIPS[i]], pullbackRef.current));
              const sm = neckUV(cal, pressPoint(smoothed.landmarks[tip], smoothed.landmarks[FINGER_DIPS[i]], pullbackRef.current));
              pr.rs.push(raw.y * 5, now);
              pr.rf.push(fretPositionIn(raw.x, cal.wires), now);
              pr.ss.push(sm.y * 5, now);
              pr.sf.push(fretPositionIn(sm.x, cal.wires), now);
              pr.fs.push(neck.y * 5, now);
              pr.ff.push(fretPositionIn(neck.x, cal.wires), now);
              const isRefined = refined !== null;
              pr.switches.push(pr.wasRefined !== null && isRefined !== pr.wasRefined ? 1 : null, now);
              pr.wasRefined = isRefined;
            }
          });
          stable = stabilizer.update(previous, now);
        }
        positionsRef.current = positions;
        // The lock runs every frame, hand or no hand: a locked finger that
        // drops out of view gets its grace period instead of vanishing.
        // The target in whichever accepted fingering the hand is using.
        const wanted = cal ? target?.() : undefined;
        const chord = wanted && matchFingering(wanted, stable);
        let lockedNow = [false, false, false, false];
        if (chord) {
          const tried = experiments?.();
          scores = null;
          if (tried?.rescue && emptyNeck && cal) scores = targetSimilarity(emptyNeck, frameGray ?? grab(), cal, expectedFingers(chord));
          const result = fingerLock.update(chord, stable, positions, now, {
            wide: tried?.wide,
            covered: scores?.map((score) => score !== null && score < COVERED_BELOW),
          });
          shown = result.readings;
          lockedNow = result.locked;
          viaState = result.via;
        } else {
          shown = stable;
          scores = null;
          viaState = [null, null, null, null];
        }
        lockedState = lockedNow;
        // Where the chord's fingers go, under the fingertips so a finger on its target covers it.
        const shapeNow = chord ? chordConfidence(chord, shown, positions) : null;
        shapeShown = shapeNow === null ? null : shapeShown === null || reducedMotion ? shapeNow : shapeShown + (shapeNow - shapeShown) * SHAPE_EASE;
        if (cal && chord && !onPhoto) drawTargets(ctx, cal, expectedFingers(chord), lockedNow, w, h, scale);
        if (cal && smoothed && !onPhoto) {
          const accent = cssColor("--accent", "#b8492a");
          const targets = chord ? expectedFingers(chord) : null;
          tips.forEach((tip, i) => {
            const target = targets?.[i];
            const goal = lockedNow[i] && target && target.fret >= 1 ? targetPoint(cal, target) : tip;
            const was = drawnTips[i];
            const k = reducedMotion || !was ? 1 : GLIDE;
            const at = was ? { x: was.x + (goal.x - was.x) * k, y: was.y + (goal.y - was.y) * k } : goal;
            drawnTips[i] = at;
            drawFingertip(ctx, at, i + 1, fingerColor?.(i + 1, shown[i], lockedNow[i], chord) ?? accent, w, h, scale, mirror, caption?.(previous[i]), lockedNow[i]);
          });
        } else {
          drawnTips.fill(null);
        }
        if (!smoothed && now - lastSeen > LOST_HAND_MS) {
          jumpGate.reset();
          filters.forEach((f) => {
            f.x.reset();
            f.y.reset();
          });
          previous.fill(null);
          stabilizer.reset();
          tipOffsets.reset();
          stable = [null, null, null, null];
        }

        drawClicks(ctx, clicksRef.current, w, h, scale, mirror);

        frames++;
        inferenceTotal += frame.inferenceMs;
        frameTotal += performance.now() - frameStart;
        lastHands = frame.hands.length;
        if (now - windowStart >= STATE_EVERY_MS) {
          setStats({
            fps: (frames * 1000) / (now - windowStart),
            inferenceMs: inferenceTotal / frames,
            frameMs: frameTotal / frames,
            refinerHz: (refinerAnswers * 1000) / (now - windowStart),
            refinerMs: refinerAnswers ? refinerTotal / refinerAnswers : 0,
            hands: lastHands,
            width: video.videoWidth,
            height: video.videoHeight,
          });
          setReadings([...previous]);
          setStableReadings([...shown]);
          setLocked([...lockedState]);
          setShape(shapeShown);
          setNeckState({ state: neckStatus, points: neckRef.current?.featureCount ?? 0, ms: neckMs });
          setLightNumbers(lightLatest);
          if (diagnose) {
            setJitter(probes.map((p) => ({
              rawString: p.rs.get(), rawFret: p.rf.get(), smoothString: p.ss.get(), smoothFret: p.sf.get(),
              finalString: p.fs.get(), finalFret: p.ff.get(), switches: p.switches.count,
            })));
          }
          if (experiments) {
            setCoverScores(scores && [...scores]);
            setLockVia([...viaState]);
          }
          frames = 0;
          inferenceTotal = 0;
          frameTotal = 0;
          refinerTotal = 0;
          refinerAnswers = 0;
          windowStart = now;
        }
      });
      cleanups.push(stopLoop, () => {
        video.srcObject = null;
        canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      });
    } catch (err) {
      if (token !== tokenRef.current) return;
      tokenRef.current++;
      stopRef.current();
      stopRef.current = () => {};
      if (err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "NotFoundError")) {
        setStatus(micErrorFor(err));
      } else {
        setStatus("error");
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  }

  function cancelCountdown() {
    if (countdownRef.current) clearInterval(countdownRef.current);
    countdownRef.current = null;
    setCountdown(null);
  }

  function startCalibration() {
    cancelCountdown();
    neckHoldRef.current = 0;
    calPhotoRef.current = false;
    setFrozen(false);
    calRef.current = null;
    neckRef.current = null;
    clicksRef.current = [];
    setClicks([]);
    setCalError(null);
    setCalibrated(false);
    setCalibrating(true);
  }

  /**
   * Optional, while calibrating the live camera: a CAL_COUNTDOWN_S countdown
   * to get into position, then the picture freezes and the four corners are
   * marked on that photo, at any pace, from any distance (the guitar can move
   * meanwhile). Corners clicked before are dropped: they were on another picture.
   */
  function freezeForCalibration() {
    if (!calibrating || countdownRef.current || calPhotoRef.current) return;
    clicksRef.current = [];
    setClicks([]);
    let left = CAL_COUNTDOWN_S;
    setCountdown(left);
    countdownRef.current = setInterval(() => {
      left--;
      if (left > 0) {
        setCountdown(left);
        return;
      }
      cancelCountdown();
      setFrozen(true);
      calPhotoRef.current = true;
    }, 1000);
  }

  /** onClick for the element wrapping the <video>. */
  function handleVideoClick(e: React.MouseEvent<HTMLElement>) {
    if (!calibrating || countdownRef.current) return; // mid-countdown: the photo isn't taken yet
    const rect = videoRef.current!.getBoundingClientRect();
    const shownX = (e.clientX - rect.left) / rect.width;
    // Clicks land on the mirrored picture; the math works on the camera's own frame.
    const point = { x: mirrored ? 1 - shownX : shownX, y: (e.clientY - rect.top) / rect.height };
    const next = [...clicksRef.current, point];
    clicksRef.current = next;
    setClicks(next);
    if (next.length < 4) return;
    setCalibrating(false);
    // The clicks have done their job either way; left on screen they'd sit
    // where the neck was while the grid follows where it is.
    clicksRef.current = [];
    setClicks([]);
    const result = calibrate(next, calFret);
    if (!isCalibration(result)) {
      setCalError(result);
      calPhotoRef.current = false;
      setFrozen(false);
      return;
    }
    calRef.current = result;
    startNeckRef.current = followRef.current;
    measureRef.current = performance.now();
    setFretState({ state: "waiting", found: 0, total: LAST_READ_FRET });
    setCalibrated(true);
  }

  /** Measure the fret wires again (new light, the guitar moved a lot). */
  function measureFrets() {
    if (!calRef.current) return;
    measureRef.current = performance.now();
    setFretState({ state: "waiting", found: 0, total: LAST_READ_FRET });
  }

  async function changeControl(values: Parameters<typeof setCameraControl>[1]) {
    const track = trackRef.current;
    if (!track) return;
    try {
      await setCameraControl(track, values);
    } catch {
      // The camera refused the value (some only accept it in manual mode):
      // re-reading below shows what it actually kept.
    }
    setControls(cameraControls(track));
  }

  return {
    videoRef,
    canvasRef,
    status,
    /** True once the hand model has run on a frame: the camera is "running" a few seconds before this. */
    ready,
    /** The fingertip refiner couldn't load: the check runs on the hand model's own, less precise fingertips. */
    refinerFailed,
    precision,
    setPrecision,
    /** High precision's models: still loading, ready, or failed (the normal mode carries on). */
    highStatus,
    progress,
    error,
    delegate,
    stats,
    start,
    stop,
    mirrored,
    setMirrored,
    clicks,
    calibrating,
    calibrated,
    calFret,
    setCalFret,
    calError,
    /** Seconds left before the calibration photo is taken, or null. */
    countdown,
    startCalibration,
    freezeForCalibration,
    handleVideoClick,
    /** Latest reading per finger (index..pinky), as of the last state refresh. */
    readings,
    /** The same, but only readings that held for STABLE_MS: what to compare against a chord. */
    stableReadings,
    /** Which fingers are locked on their target (only with a `target` chord). */
    locked,
    /** Where each fingertip is on the neck right now, continuous (string 2.5 = between D and G); null when off the neck. */
    latestPositions: () => positionsRef.current,
    controls,
    changeControl,
    follow,
    setFollow,
    pullback,
    setPullback,
    /** /dev/camera: retune the landmark smoothing live. */
    tuneFilter: (values: Partial<OneEuroSettings>) => Object.assign(filterSettings.current, values),
    /** /dev/camera: MediaPipe's confidence thresholds (lib/handTracking.ts's setConfidence). */
    setHandConfidence: (value: number) => trackerRef.current?.setConfidence(value).catch(() => {}),
    neckState,
    fretState,
    measureFrets,
    /** A lasting light problem (too dark, washed out, blurry) on the neck or around the hands, or null. */
    lightIssue: lightIssueShown,
    /** The latest light measurements behind it, for tuning on /dev/camera. */
    lightNumbers,
    /** With `experiments.rescue`: each target spot's similarity to the empty neck (below COVERED_BELOW = covered), or null without an empty-neck picture. */
    coverScores,
    /** With `diagnose`: per finger, how far the reading wandered at each stage over the last 2 s. */
    jitter,
    /** /dev/camera: feed the current frame back as the source (see setFrozen). */
    frozen,
    setFrozen,
    /** With `experiments`: which rule locked each finger. */
    lockVia,
    /** With a `target` chord: fingers in place or the hand's shape, whichever says more, 0-1, eased (chordFingerCheck's chordConfidence); null without one. */
    shape,
  };
}
