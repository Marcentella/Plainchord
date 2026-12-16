"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowCounterClockwiseIcon, CameraIcon, CameraSlashIcon, CheckIcon, CircleNotchIcon, CrosshairIcon, FilmStripIcon, HandIcon, LaptopIcon, LockIcon, MicrophoneIcon, MicrophoneSlashIcon, PauseIcon, PlayIcon, RulerIcon, SlidersHorizontalIcon, SnowflakeIcon, WaveformIcon, XIcon } from "@phosphor-icons/react";
import ChordDiagram, { type FingerMark } from "@/components/ChordDiagram";
import LoadOutline from "@/components/LoadOutline";
import CalibrationGuide from "@/components/CalibrationGuide";
import { CalibrationLoupe, LOUPE_OFF, LOUPE_ZOOMS, useLoupeZoom } from "@/components/CalibrationLoupe";
import ChordProgressionInput from "@/components/ChordProgressionInput";
import { useT } from "@/i18n/LocaleProvider";
import type { TKey } from "@/i18n/t";
import type { Chord } from "@/lib/chords";
import { allInPlace, checkChord, matchFingering, type Expected, type FingerReading } from "@/lib/chordFingerCheck";
import { CALIBRATION_FRETS, type CalibrationFret } from "@/lib/fretMapping";
import { formatChord } from "@/lib/notation";
import { useNotation } from "@/lib/useNotation";
import { cssColor } from "@/lib/fingerCameraDraw";
import { useFingerCamera, type Precision } from "@/lib/useFingerCamera";
import { useStrumCheck } from "@/lib/useStrumCheck";
import { cameraState, fuseStrum, stringIssues, type StringIssue, type Verdict } from "@/lib/chordFusion";
import type { StringResult } from "@/lib/stringCheck";
import { downloadWav } from "@/lib/wav";

/** Shape bar: amber until it is this full, green once it is SHAPE_FADE_SPAN further, a blend between. */
const SHAPE_FADE_FROM = 0.6;
const SHAPE_FADE_SPAN = 0.15;

const FINGER_KEYS: TKey[] = ["camera.finger1", "camera.finger2", "camera.finger3", "camera.finger4"];

/**
 * The check needs a computer: tested on phones, the camera lags, the
 * calibration points are too small to tap precisely, and the phone can't be
 * held still while tapping it. "Main pointer is a mouse or trackpad" is the
 * test, not screen size or user agent: a touchscreen laptop still passes,
 * a tablet with a keyboard and trackpad passes, a phone doesn't.
 */
const FINE_POINTER = "(pointer: fine)";
function subscribePointer(onChange: () => void) {
  const query = window.matchMedia(FINE_POINTER);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/**
 * "Revisar con cámara" (plan: Step 3): the webcam watches the fretting
 * hand and the chord's diagram shows where each finger is against where it
 * belongs. Descriptive, never a score — each finger gets "string, fret, as
 * in the diagram" or "…; the diagram puts it at …". Same dialog shape and
 * close behaviour as components/TunerModal.tsx; the pipeline is
 * lib/useFingerCamera.ts, shared with /dev/camera.
 */
function useStoredFlag(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const save = (next: boolean) => {
    setOn(next);
    try {
      localStorage.setItem(key, next ? "1" : "0");
    } catch {}
  };
  return [on, save];
}

export default function CameraCheckModal({
  open,
  onClose,
  chords,
  progression,
  onProgressionChange,
  chordLimit,
  demo = false,
}: {
  open: boolean;
  onClose: () => void;
  chords: Chord[];
  /** The /acordes progression, editable here too: closing the check to change
   *  a chord meant turning the camera on and calibrating all over again. */
  progression: string;
  onProgressionChange: (value: string) => void;
  chordLimit: number;
  /** /acordes?demo: synthesized strums instead of the mic. */
  demo?: boolean;
}) {
  const t = useT();
  const notation = useNotation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [chordName, setChordName] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Neck options: off by default while they're tried on more cameras; a
  // choice is kept in localStorage (same reasoning as useLoupeZoom).
  const [anchorNeck, setAnchorNeck] = useStoredFlag("neckAnchor");
  const [followFrets, setFollowFrets] = useStoredFlag("neckFollowFrets");
  const neckOptions = useRef({ anchor: false, frets: false });
  useEffect(() => {
    neckOptions.current = { anchor: anchorNeck, frets: followFrets };
  });
  // The chosen chord, or the first one again if the progression changed under it.
  const chord = chords.find((c) => c.name === chordName) ?? chords[0];
  const chordRef = useRef(chord);
  useEffect(() => {
    chordRef.current = chord;
  });

  // Fingertip dots on the video match the diagram's rings: green where the
  // diagram has that finger, amber where it doesn't, accent when unused/unseen.
  const { videoRef, canvasRef, ...cam } = useFingerCamera({
    target: () => chordRef.current,
    experiments: () => ({ wide: false, rescue: false, ...neckOptions.current }),
    fingerColor: (finger, reading, locked, current) => {
      if (locked) return cssColor("--difficulty-facil", "#2a7345");
      if (!current || !reading) return undefined;
      const status = checkChord(current, fingerReadings(finger, reading))[finger - 1].status;
      if (status === "ok") return cssColor("--difficulty-facil", "#2a7345");
      if (status === "unused") return undefined;
      return cssColor("--difficulty-media", "#b8862e");
    },
  });
  const { stop } = cam;
  // ?debug: every judged strum is saved as a WAV, for tuning on real takes.
  const debug = useSyncExternalStore(
    subscribeNothing,
    () => new URLSearchParams(window.location.search).has("debug"),
    () => false,
  );
  // The mic half: each strum is judged by sound, next to the camera's
  // reading from the moment the strum started (fingers are placed first).
  // Demo: the strum button waiting on the guitar's first download.
  const [demoPressed, setDemoPressed] = useState<"full" | "lifted" | null>(null);
  const mic = useStrumCheck({
    target: () => chordRef.current,
    onOnset: () => ({ readings: cam.stableReadings, positions: cam.latestPositions(), calibrated: cam.calibrated }),
    demo,
    debug,
  });
  const micListening = mic.status === "listening";
  // Server snapshot "true": the static page renders the full check, and a
  // phone swaps it for the notice on hydration (the dialog is closed then).
  const hasFinePointer = useSyncExternalStore(
    subscribePointer,
    () => window.matchMedia(FINE_POINTER).matches,
    () => true,
  );

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      stop();
      mic.stop();
    };
    // stop is a fresh closure each render; the dialog only cares about `open`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The chord as the hand is playing it, when it has another accepted fingering (G with 2-1).
  const played = chord && matchFingering(chord, cam.stableReadings);
  const checks = played ? checkChord(played, cam.stableReadings) : [];
  // A wrong finger sitting on a spot the chord does use (the ring finger on
  // the middle finger's spot) gets no mark there: a grey dot over the
  // diagram's own dot broke the shape and made it hard to read (real-camera
  // test, 2026-11-09). The diagram keeps its dot, without the "right" ring,
  // and the finger list says which finger is where. Grey only off the chord.
  const chordSpots = new Set(
    (chord?.frets ?? []).flatMap((fret, string) => (fret > 0 ? [`${string}:${fret}`] : [])),
  );
  const marks: FingerMark[] = checks.flatMap((c) => {
    if (!c.detected || c.status === "unused") return [];
    const match = c.status === "ok";
    if (!match && chordSpots.has(`${c.detected.string}:${c.detected.fret}`)) return [];
    return [{ string: c.detected.string, fret: c.detected.fret, finger: c.finger, match }];
  });
  const everyFingerInPlace = cam.calibrated && allInPlace(checks);
  const position = (r: NonNullable<FingerReading>) => t("camera.position", { string: String(6 - r.string), fret: String(r.fret) });
  const expectedText = (e: Expected) =>
    e.barre && e.span
      ? t("camera.barre", { fret: String(e.fret), from: String(6 - e.span[0]), to: String(6 - e.span[1]) })
      : t("camera.position", { string: String(6 - e.strings[0]), fret: String(e.fret) });
  const calStepText = (step: number, fret: CalibrationFret) =>
    t("camera.calStep", {
      n: String(step + 1),
      where:
        step === 0
          ? t("camera.calNutFirst")
          : step === 1
            ? t("camera.calNutSecond")
            : step === 2
              ? t("camera.calFretFirst", { fret: String(fret), dots: t(fret === 12 ? "camera.dotTwo" : "camera.dotOne") })
              : t("camera.calFretSecond"),
    });
  const running = cam.status === "running";
  // Playing a recording (/acordes?demo) rather than the webcam: it gets play/pause and a seek bar.
  const [fromFile, setFromFile] = useState(false);
  // The last strum: the camera's reading from the moment it started, the
  // sound once it rang, and the one verdict the two make together.
  const strum = mic.lastStrum;
  const strumChecks = strum?.target && strum.snapshot.calibrated ? checkChord(matchFingering(strum.target, strum.snapshot.readings), strum.snapshot.readings) : null;
  const strumCamera = cameraState(strumChecks);
  const issues =
    strum?.target && strum.strings
      ? stringIssues(strum.target, strum.strings, strum.snapshot.calibrated ? strum.snapshot.positions : null)
      : [];
  const verdict = strum ? fuseStrum(strumChecks, strum, issues) : null;
  // Strings are named as on the instrument: 6 = low E.
  const issueText = (issue: StringIssue) => {
    const n = String(6 - issue.string);
    const finger = issue.finger ? String(issue.finger) : "";
    const fretted = (strum?.target?.frets[issue.string] ?? 0) > 0;
    const key: TKey =
      issue.kind === "ringsButShouldnt"
        ? "camera.issue.ringsButShouldnt"
        : issue.kind === "open"
          ? finger ? "camera.issue.open" : "camera.issue.openNoFinger"
          : fretted
            ? finger ? "camera.issue.missingFretted" : "camera.issue.missingFrettedNoFinger"
            : finger ? "camera.issue.missingOpen" : "camera.issue.missingOpenNoFinger";
    return t(key, { n, finger });
  };
  const verdictIssues = verdict && (verdict.kind === "pressOrMute" || verdict.kind === "soundOnly") ? verdict.issues : [];
  const verdictText = (v: Verdict) =>
    v.kind === "fixFingers"
      ? t("camera.verdict.fixFingers", { n: String(v.finger.finger), expected: expectedText(v.finger.expected!) })
      : v.kind === "soundOnly"
        ? v.matches
          ? t("camera.verdict.soundOk")
          : t("camera.verdict.soundWrong", { chord: formatChord(strum!.target?.name ?? "", notation) })
        : v.kind === "pressOrMute" && v.issues.length
          ? t("camera.verdict.pressOrMuteStrings")
          : t(`camera.verdict.${v.kind}` as TKey);
  const verdictGood = verdict?.kind === "correct" || (verdict?.kind === "soundOnly" && verdict.matches);
  const mirror = cam.mirrored ? "scale-x-[-1]" : "";
  const [loupeZoom, setLoupeZoom] = useLoupeZoom();
  // ?debug: every judged strum is saved as a WAV, for tuning
  // lib/stringCheck.ts on real takes; it stays on the device. The name says
  // what was read (per string: s rang, m missing, o open, u can't tell,
  // x quiet as it should, r rang but shouldn't) and where in the clip the
  // judged window starts.
  useEffect(() => {
    if (!strum || !debug) return;
    const read = strum.strings?.map((r, s) => `${6 - s}${STRING_CODE[r]}`).join("") ?? "";
    const name = `plainchord-strum_${strum.target?.name ?? "none"}_${read}_heard-${strum.heard?.name ?? "none"}`;
    if (!strum.clip) {
      downloadWav(strum.samples, strum.sampleRate, `${name}.wav`);
      return;
    }
    void strum.clip.then(({ samples, judgedAt }) =>
      downloadWav(samples, strum.sampleRate, `${name}_judged-at-${(judgedAt / strum.sampleRate).toFixed(3)}s.wav`),
    );
  }, [strum, debug]);

  return (
    <dialog
      ref={dialogRef}
      className="tuner-dialog m-auto w-full max-w-5xl rounded-lg border border-line bg-background p-4 text-foreground shadow-xl sm:p-6"
      aria-labelledby="camera-check-title"
      onClose={onClose}
      onClick={(e) => {
        // Backdrop click closes, like the tuner — but not mid-calibration,
        // where a click that misses the video would throw the clicks away.
        if (e.target === dialogRef.current && !cam.calibrating) dialogRef.current?.close();
      }}
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id="camera-check-title" className="text-lg font-medium">
          {t("camera.title")}
        </h2>
        <button
          onClick={() => dialogRef.current?.close()}
          aria-label={t("camera.close")}
          className="rounded-full border border-line p-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out"
        >
          <XIcon size={18} aria-hidden />
        </button>
      </div>

      {!hasFinePointer && (
        <div className="mt-6 flex flex-col items-center gap-3 px-2 pb-4 text-center">
          <LaptopIcon size={36} className="text-muted" aria-hidden />
          <p className="max-w-md font-medium">{t("camera.desktopOnly")}</p>
          <p className="max-w-md text-sm text-muted">{t("camera.desktopOnlyWhy")}</p>
        </div>
      )}
      {/* Hidden, not unmounted, on phones: nothing in it runs until "Activar
          cámara" is pressed, and the notice above takes its place. */}
      <div className={`mt-4 grid gap-4 md:grid-cols-[1fr_15rem] ${hasFinePointer ? "" : "hidden"}`}>
        <div className="flex min-w-0 flex-col gap-3">
          {/* The steps in order (camera, then calibrate) as two pills; the
              fine-tuning (which fret to calibrate on, mirror, measuring the
              frets) waits behind "Ajustes": most people never need it, and
              in the row it made calibrating read like a debug panel. */}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {running || cam.status === "loading" ? (
              <button onClick={stop} className="inline-flex items-center gap-2 rounded-lg border border-line px-3.5 py-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out">
                <CameraSlashIcon size={18} aria-hidden /> {t("camera.stop")}
              </button>
            ) : (
              <button onClick={() => { setFromFile(false); void cam.start(); }} className="inline-flex items-center gap-2 rounded-lg border border-line px-3.5 py-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out">
                <CameraIcon size={18} aria-hidden className="text-accent" /> {t("camera.start")}
              </button>
            )}
            {/* Backup for bad light: a recording picked on the spot, played
                from memory in place of the webcam (never uploaded, never in
                the repo). Picking one again restarts from it. */}
            {demo && (
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-line px-3.5 py-1.5 transition focus-within:border-accent hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out">
                <FilmStripIcon size={18} aria-hidden className="text-accent" /> {t("camera.demoVideo")}
                <input
                  type="file"
                  accept="video/*"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    stop();
                    setFromFile(true);
                    void cam.start(file);
                  }}
                />
              </label>
            )}
            {/* Same pill while the model and camera load, and on through the
                few seconds after the video appears while the hand model warms
                up (cam.ready): spinning, saying how far along it is, so the
                next step is already in place (and the row doesn't jump) when
                it becomes clickable. */}
            {(cam.status === "loading" || (running && !cam.ready)) && (
              <button
                disabled
                aria-busy
                className="inline-flex items-center gap-2 rounded-lg border border-line px-3.5 py-1.5 text-muted tabular-nums"
              >
                <CircleNotchIcon size={18} className="animate-spin text-accent" aria-hidden />
                <span role="status">
                  {cam.status === "loading" && cam.progress < 1
                    ? t("camera.loading", { percent: String(Math.round(cam.progress * 100)) })
                    : t("camera.starting")}
                </span>
              </button>
            )}
            {/* One button through calibrating: Calibrar starts it on the live picture; while
                marking it offers Congelar (a countdown, then the corners go on a photo);
                on the photo it restarts. A recording has its own pause instead. */}
            {running && cam.ready && (cam.calibrating && !fromFile && !cam.frozen ? (
              <button
                onClick={cam.freezeForCalibration}
                disabled={cam.countdown !== null}
                className="inline-flex items-center gap-2 rounded-lg border border-line px-3.5 py-1.5 tabular-nums transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out disabled:opacity-70"
              >
                <SnowflakeIcon size={18} aria-hidden className="text-accent" />
                {cam.countdown !== null ? t("camera.freezeIn", { seconds: String(cam.countdown) }) : t("camera.freeze")}
              </button>
            ) : (
              <button onClick={cam.startCalibration} className="inline-flex items-center gap-2 rounded-lg border border-line px-3.5 py-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out">
                {cam.calibrated || cam.calibrating ? <ArrowCounterClockwiseIcon size={18} aria-hidden /> : <CrosshairIcon size={18} aria-hidden className="text-accent" />}
                {t(cam.calibrated || cam.calibrating ? "camera.recalibrate" : "camera.calibrate")}
              </button>
            ))}
            {/* Independent of the camera: sound alone already says whether the chord rang right. */}
            {micListening ? (
              <button onClick={mic.stop} className="inline-flex items-center gap-2 rounded-lg border border-line px-3.5 py-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out">
                <MicrophoneSlashIcon size={18} aria-hidden /> {t("camera.micStop")}
              </button>
            ) : (
              <button
                onClick={mic.start}
                disabled={mic.status === "requesting"}
                className="inline-flex items-center gap-2 rounded-lg border border-line px-3.5 py-1.5 transition hover-fine:enabled:border-accent active:enabled:scale-[0.97] duration-[160ms] ease-out disabled:text-muted"
              >
                {mic.status === "requesting" ? (
                  <CircleNotchIcon size={18} className="animate-spin text-accent" aria-hidden />
                ) : (
                  <MicrophoneIcon size={18} aria-hidden className="text-accent" />
                )}
                {t("camera.micStart")}
              </button>
            )}
            {(running || micListening) && (
              <button
                onClick={() => setSettingsOpen((v) => !v)}
                aria-expanded={settingsOpen}
                aria-controls="camera-settings"
                className={`ml-auto inline-flex items-center gap-2 rounded-lg px-3 py-1.5 transition hover-fine:text-foreground active:scale-[0.97] duration-[160ms] ease-out ${settingsOpen ? "text-foreground" : "text-muted"}`}
              >
                <SlidersHorizontalIcon size={18} aria-hidden /> {t("camera.settings")}
              </button>
            )}
          </div>
          {/* Always mounted while the camera runs, so opening it can grow
              the dialog smoothly: the 0fr -> 1fr grid row animates the
              panel's own height (no fixed max-height to guess), the -mb-3
              cancels the column's gap while it's shut, and inert keeps its
              controls out of the tab order until it's open. */}
          {(running || micListening) && (
            <div
              inert={!settingsOpen}
              className={`grid transition-[grid-template-rows,margin] duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${
                settingsOpen ? "grid-rows-[1fr]" : "-mb-3 grid-rows-[0fr]"
              }`}
            >
            <div className="min-h-0 overflow-hidden">
            <div
              id="camera-settings"
              className={`flex flex-col gap-3 rounded-lg border border-line p-3 text-sm transition-opacity duration-[220ms] ${settingsOpen ? "opacity-100" : "opacity-0"}`}
            >
              {mic.inputs.length > 0 && (
                <label className="flex min-w-0 items-center gap-2">
                  {t("camera.micInput")}
                  <select
                    value={mic.inputId ?? mic.inputs[0].id}
                    onChange={(e) => mic.chooseInput(e.target.value)}
                    className="tuner-select min-w-0 max-w-64 truncate rounded-md border border-line bg-background px-2 py-1 text-foreground"
                  >
                    {mic.inputs.map((input) => (
                      <option key={input.id} value={input.id}>
                        {input.label || input.id.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {running && (
              <>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <label className="flex items-center gap-2">
                  {t("camera.calibrationFret")}
                  <select
                    value={cam.calFret}
                    onChange={(e) => cam.setCalFret(Number(e.target.value) as CalibrationFret)}
                    className="tuner-select rounded-md border border-line bg-background px-2 py-1 text-foreground"
                  >
                    {CALIBRATION_FRETS.map((f) => (
                      <option key={f} value={f}>
                        {f === 12 ? t("camera.recommended", { fret: String(f) }) : f}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  {t("camera.precision")}
                  <select
                    value={cam.precision}
                    onChange={(e) => cam.setPrecision(e.target.value as Precision)}
                    className="tuner-select rounded-md border border-line bg-background px-2 py-1 text-foreground"
                  >
                    <option value="normal">{t("camera.precisionNormal")}</option>
                    <option value="high">{t("camera.precisionHigh")}</option>
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  {t("camera.loupeZoom")}
                  <select
                    value={loupeZoom}
                    onChange={(e) => setLoupeZoom(Number(e.target.value))}
                    className="tuner-select rounded-md border border-line bg-background px-2 py-1 text-foreground"
                  >
                    {LOUPE_ZOOMS.map((z) => (
                      <option key={z} value={z}>
                        {z}×
                      </option>
                    ))}
                    <option value={LOUPE_OFF}>{t("camera.loupeOff")}</option>
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={cam.mirrored}
                    onChange={(e) => cam.setMirrored(e.target.checked)}
                    className="accent-accent"
                  />
                  {t("camera.mirror")}
                </label>
              </div>
              {cam.precision === "high" && cam.highStatus !== "ready" && (
                <p className={cam.highStatus === "failed" ? "text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]" : "text-muted"} role="status">
                  {t(cam.highStatus === "failed" ? "camera.precisionFailed" : "camera.precisionLoading")}
                </p>
              )}
              {/* The neck's own settings, only once there's a neck: measuring, and how the grid follows it. */}
              {cam.calibrated && (
                <div className="flex flex-col gap-3 border-t border-line pt-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <button
                      onClick={cam.measureFrets}
                      disabled={cam.fretState.state === "waiting"}
                      className="inline-flex items-center gap-2 rounded-lg border border-line px-3.5 py-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out disabled:opacity-50"
                    >
                      <RulerIcon size={18} aria-hidden /> {t("camera.measureFrets")}
                    </button>
                    {cam.fretState.state !== "none" && (
                      <p className="min-w-0 text-muted" role="status">
                        {cam.fretState.state === "waiting"
                          ? t("camera.fretsWaiting")
                          : cam.fretState.state === "measured"
                            ? t("camera.fretsMeasured", { found: String(cam.fretState.found), total: String(cam.fretState.total) })
                            : t("camera.fretsModel")}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={anchorNeck} onChange={(e) => setAnchorNeck(e.target.checked)} className="accent-accent" />
                      {t("camera.anchorNeck")}
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={followFrets} onChange={(e) => setFollowFrets(e.target.checked)} className="accent-accent" />
                      {t("camera.followFrets")}
                    </label>
                  </div>
                </div>
              )}
              </>
              )}
            </div>
            </div>
            </div>
          )}

          {(cam.status === "denied" || cam.status === "unavailable" || cam.status === "error") && (
            <p className="text-sm text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]" role="status">
              {t(cam.status === "denied" ? "camera.denied" : cam.status === "unavailable" ? "camera.unavailable" : "camera.error")}
            </p>
          )}
          {(mic.status === "denied" || mic.status === "unavailable") && (
            <p className="text-sm text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]" role="status">
              {t(mic.status === "denied" ? "camera.micDenied" : "camera.micUnavailable")}
            </p>
          )}
          {micListening && mic.micSilent && (
            <p className="text-sm text-muted" role="status">
              {t("camera.micSilent")}
            </p>
          )}
          {cam.calibrating && (
            <div className="flex flex-wrap items-center gap-3 rounded border border-accent px-3 py-2 text-sm">
              <CalibrationGuide
                step={cam.clicks.length}
                fret={cam.calFret}
                nutLabel={t("camera.guideNut")}
                fretLabel={t("camera.guideFret", { fret: String(cam.calFret) })}
              />
              <p className="min-w-48 flex-1" role="status">
                {calStepText(cam.clicks.length, cam.calFret)}
                {cam.frozen && <span className="mt-1 block text-muted">{t("camera.photoHint")}</span>}
              </p>
            </div>
          )}
          {cam.countdown !== null && (
            <p className="rounded border border-accent px-3 py-2 text-sm" role="status">
              {t("camera.countdown", { seconds: String(cam.countdown) })}
            </p>
          )}
          {cam.calError && <p className="text-sm text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]">{t(`camera.calError.${cam.calError}` as TKey)}</p>}
          {/* Dark breaks the reading, so it gets a hint of the warning red, mixed
              halfway to grey: noticed, not alarming. A smudge or glare is plain grey. */}
          {running && cam.lightIssue && (
            <p
              className={`text-sm ${cam.lightIssue === "dark" ? "text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]" : "text-muted"}`}
              role="status"
            >
              {t(`camera.light.${cam.lightIssue}` as TKey)}
            </p>
          )}
          {cam.calibrated && cam.neckState.state === "lost" && (
            <p className="text-sm text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]" role="status">
              {t("camera.lost")}
            </p>
          )}

          <div
            className={`relative w-full overflow-hidden rounded-lg border border-line bg-black ${cam.calibrating ? "cursor-crosshair" : ""}`}
            onClick={cam.handleVideoClick}
          >
            {/* Hidden until the stream starts: an empty <video> still takes
                its default size, which pushed the placeholder text off-centre. */}
            {/* suppressHydrationWarning: some browser extensions (video
                downloaders and the like) stamp crossorigin="anonymous" on every
                <video> before React hydrates, which React reports as a
                server/client mismatch. Nothing on this element is rendered
                differently on the server; this only silences that one case. */}
            <video
              ref={videoRef}
              playsInline
              muted
              suppressHydrationWarning
              className={`block w-full ${mirror} ${running ? "" : "hidden"}`}
            />
            <canvas ref={canvasRef} className={`pointer-events-none absolute inset-0 h-full w-full ${mirror}`} />
            {/* Big enough to read from where the player stands with the guitar. */}
            {cam.countdown !== null && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-8xl font-semibold text-white tabular-nums [text-shadow:0_2px_12px_rgb(0_0_0/0.6)]" aria-hidden>
                {cam.countdown}
              </div>
            )}
            <CalibrationLoupe active={cam.calibrating} videoRef={videoRef} overlayRef={canvasRef} mirrored={cam.mirrored} zoom={loupeZoom} />
            {!running && (
              <div className="flex aspect-video flex-col items-center justify-center gap-2 p-6 text-center text-sm text-white/80">
                {cam.status === "loading" ? (
                  <CircleNotchIcon size={32} className="animate-spin" aria-hidden />
                ) : (
                  <CameraIcon size={32} aria-hidden />
                )}
                <p>{t("camera.intro")}</p>
                <p className="text-xs text-white/60">{t("camera.privacy")}</p>
              </div>
            )}
          </div>
          {running && fromFile && <RecordingControls videoRef={videoRef} />}
          {running && cam.refinerFailed && (
            <p className="text-sm text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]" role="status">
              {t("camera.refinerFailed")}
            </p>
          )}
          {demo && chord && (
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => {
                  setDemoPressed("full");
                  void mic.strum(chord);
                }}
                aria-busy={demoPressed === "full" && mic.soundProgress !== null}
                className="relative inline-flex items-center gap-2 rounded-lg border border-dashed border-line px-3.5 py-1.5 text-sm transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out"
              >
                <LoadOutline progress={demoPressed === "full" ? mic.soundProgress : null} radius={8} />
                {t("camera.demoStrum", { chord: formatChord(chord.name, notation) })}
              </button>
              {/* The same chord with its highest fretted string left open, as
                  if that finger were lifted: shows the per-string check
                  without a guitar. */}
              {chord.frets.some((f) => f > 0) && (
                <button
                  onClick={() => {
                    const lifted = chord.frets.findLastIndex((f) => f > 0);
                    setDemoPressed("lifted");
                    void mic.strum({ ...chord, frets: chord.frets.map((f, s) => (s === lifted ? 0 : f)) });
                  }}
                  aria-busy={demoPressed === "lifted" && mic.soundProgress !== null}
                  className="relative inline-flex items-center gap-2 rounded-lg border border-dashed border-line px-3.5 py-1.5 text-sm transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out"
                >
                  <LoadOutline progress={demoPressed === "lifted" ? mic.soundProgress : null} radius={8} />
                  {t("camera.demoStrumLifted", { chord: formatChord(chord.name, notation) })}
                </button>
              )}
            </div>
          )}
          {micListening && (
            <div className="flex flex-col gap-1.5 rounded-lg border border-line p-3 text-sm" role="status" aria-live="polite">
              {!strum ? (
                <p className="text-muted">{t("camera.strumPrompt")}</p>
              ) : (
                // Keyed by strum, so each new one settles in even when it reads the same.
                <div
                  key={strum.id}
                  className="flex flex-col gap-1.5 transition-opacity duration-[200ms] ease-out starting:opacity-0"
                >
                  <p className="text-xs text-muted">{t("camera.lastStrum")}</p>
                  {verdict && (
                    <p
                      className={`font-medium ${
                        verdictGood ? "text-difficulty-facil" : verdict.kind === "soundsRight" ? "" : "text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]"
                      }`}
                    >
                      {verdictText(verdict)}
                    </p>
                  )}
                  {verdictIssues.length > 0 && (
                    <ul className="flex flex-col gap-0.5 text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]">
                      {verdictIssues.map((issue) => (
                        <li key={issue.string}>{issueText(issue)}</li>
                      ))}
                    </ul>
                  )}
                  {strum.strings && (
                    <StringRow
                      results={strum.strings}
                      label={t("camera.stringsLabel")}
                      describe={(s, r) => t(`camera.string.${r}` as TKey, { n: String(6 - s) })}
                    />
                  )}
                  <p
                    className={`flex items-center gap-1.5 text-xs ${
                      strum.matches ? "text-difficulty-facil" : strum.heard ? "text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]" : "text-muted"
                    }`}
                  >
                    <WaveformIcon size={16} aria-hidden className="shrink-0" />
                    {strum.matches && strum.target
                      ? t("camera.heardMatch", { chord: formatChord(strum.target.name, notation) })
                      : strum.heard && strum.target
                        ? t("camera.heardOther", {
                            heard: formatChord(strum.heard.name, notation),
                            chord: formatChord(strum.target.name, notation),
                          })
                        : t("camera.heardNone")}
                  </p>
                  <p
                    className={`flex items-center gap-1.5 text-xs ${
                      strumCamera === "right" ? "text-difficulty-facil" : strumCamera === "wrong" ? "text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]" : "text-muted"
                    }`}
                  >
                    <HandIcon size={16} aria-hidden className="shrink-0" />
                    {strumCamera === "off"
                      ? t("camera.strumNoCamera")
                      : strumCamera === "right"
                        ? t("camera.strumFingersOk")
                        : strumCamera === "unsure"
                          ? t("camera.strumFingersUnseen")
                          : t("camera.strumFingersOff", {
                              count: String(strumChecks!.filter((c) => c.status === "wrongString" || c.status === "wrongFret" || c.status === "elsewhere").length),
                            })}
                  </p>
                </div>
              )}
            </div>
          )}
          <p className="text-xs text-muted">{t("camera.placement", { fret: String(cam.calFret) })}</p>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="camera-progression" className="text-xs text-muted">
              {t("camera.progressionLabel")}
            </label>
            <ChordProgressionInput
              id="camera-progression"
              value={progression}
              onChange={onProgressionChange}
              chordLimit={chordLimit}
            />
          </div>
          {chords.length > 1 && (
            <div className="flex flex-wrap gap-1" role="group" aria-label={t("camera.chordLabel")}>
              {chords.map((c) => (
                <button
                  key={c.name}
                  onClick={() => setChordName(c.name)}
                  aria-pressed={c.name === chord?.name}
                  className={`rounded border px-2 py-0.5 text-sm transition active:scale-[0.97] duration-[160ms] ease-out ${c.name === chord?.name ? "border-accent text-accent" : "border-line hover-fine:border-accent"}`}
                >
                  {formatChord(c.name, notation)}
                </button>
              ))}
            </div>
          )}
          {chord && (
            <div className="flex justify-center">
              <ChordDiagram chord={played ?? chord} marks={marks} size={150} />
            </div>
          )}
          {/* Fingers in place or the hand's shape, whichever says more: fills
              when every finger is on its target, and also when the shape is
              right on a grid that sits a little off. */}
          {cam.calibrated && cam.shape !== null && (
            <div className="flex flex-col gap-1">
              <span id="camera-shape" className="text-xs text-muted">{t("camera.shape")}</span>
              <div
                role="meter"
                aria-labelledby="camera-shape"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(cam.shape * 100)}
                className="h-2 overflow-hidden rounded-full bg-line"
              >
                {/* Amber fading into green from SHAPE_FADE_FROM over SHAPE_FADE_SPAN, not a hard switch. */}
                <div
                  className="h-full rounded-full transition-[width,background-color] duration-200 ease-linear"
                  style={{
                    width: `${cam.shape * 100}%`,
                    backgroundColor: `color-mix(in oklab, var(--difficulty-facil) ${Math.round(Math.min(1, Math.max(0, (cam.shape - SHAPE_FADE_FROM) / SHAPE_FADE_SPAN)) * 100)}%, var(--difficulty-media))`,
                  }}
                />
              </div>
            </div>
          )}
          {!cam.calibrated ? (
            <p className="text-sm text-muted">{t("camera.calibrateFirst")}</p>
          ) : (
            <>
              {/* One fixed row per finger: its number and name, a status
                  word, and a detail line that only changes with the chord
                  (where the finger goes), plus where it is while it's off.
                  The detail keeps two lines of room, so readings flickering
                  between states never shift the rows. */}
              <ul className="flex flex-col gap-2.5">
                {checks.map((c) => {
                  const ok = c.status === "ok";
                  const unused = c.status === "unused";
                  return (
                    <li key={c.finger} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5">
                      <span
                        aria-hidden
                        className={`flex size-6 items-center justify-center rounded-full border-[1.5px] text-xs font-bold ${
                          ok
                            ? "border-difficulty-facil bg-difficulty-facil text-background"
                            : unused
                              ? "border-line text-muted"
                              : "border-difficulty-media text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]"
                        }`}
                      >
                        {c.finger}
                      </span>
                      <div className="flex min-w-0 flex-col">
                        <span className={`text-sm font-medium leading-6 ${unused ? "text-muted" : ""}`}>{t(FINGER_KEYS[c.finger - 1])}</span>
                        <span className="min-h-[2lh] text-xs leading-snug text-muted">
                          {unused
                            ? t("camera.targetNone")
                            : c.detected && !ok
                              ? t("camera.targetFrom", { position: position(c.detected!), expected: expectedText(c.expected!) })
                              : t("camera.target", { expected: expectedText(c.expected!) })}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium leading-6 ${
                          ok ? "text-difficulty-facil" : unused ? "text-muted" : "text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]"
                        }`}
                      >
                        {cam.locked[c.finger - 1] && <LockIcon size={14} aria-label={t("camera.locked")} />}
                        {t(
                          ok
                            ? "camera.statusOk"
                            : unused
                              ? "camera.statusUnused"
                              : c.status === "notSeen"
                                ? "camera.statusNotSeen"
                                : "camera.statusOff",
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className="flex min-h-5 items-center gap-1.5 text-sm text-difficulty-facil" role="status" aria-live="polite">
                {everyFingerInPlace && (
                  // A quiet acknowledgment, not a reward: a short settle in,
                  // no bounce, no sound (opacity only under reduced motion).
                  <span className="inline-flex origin-left items-center gap-1.5 transition-[opacity,scale] duration-[240ms] ease-[cubic-bezier(0.23,1,0.32,1)] starting:opacity-0 motion-safe:starting:scale-[0.96]">
                    <CheckIcon size={18} aria-hidden />
                    {t("camera.allInPlace")}
                  </span>
                )}
              </p>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

function subscribeNothing() {
  return () => {};
}

/** One letter per string result, for ?debug's WAV file names. */
const STRING_CODE: Record<StringResult, string> = {
  sounds: "s",
  missing: "m",
  open: "o",
  unknown: "u",
  silent: "x",
  ringsButShouldnt: "r",
};

/**
 * Six small marks, 6th string first (the diagram's left to right): which
 * strings rang. Green rang; red is a problem; dashed means the mic can't
 * tell that string apart (it shares every harmonic with another string);
 * faint is a string the chord leaves out, quiet as it should be.
 */
function StringRow({
  results,
  label,
  describe,
}: {
  results: StringResult[];
  label: string;
  describe: (string: number, result: StringResult) => string;
}) {
  return (
    <div className="flex items-center gap-2 text-xs text-muted">
      <span>{label}</span>
      <ul className="flex gap-1">
        {results.map((r, s) => (
          <li
            key={s}
            title={describe(s, r)}
            aria-label={describe(s, r)}
            className={`flex size-5 items-center justify-center rounded-full border text-[0.7rem] tabular-nums ${
              r === "sounds"
                ? "border-difficulty-facil text-difficulty-facil"
                : r === "silent"
                  ? "border-line/60 text-muted/60"
                  : r === "unknown"
                    ? "border-dashed border-line text-muted"
                    : "border-difficulty-media text-[color-mix(in_oklab,var(--difficulty-media)_60%,var(--muted))]"
            }`}
          >
            {6 - s}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Readings with only one finger filled in, for coloring that finger's dot. */
function fingerReadings(finger: number, reading: FingerReading): FingerReading[] {
  return [1, 2, 3, 4].map((f) => (f === finger ? reading : null));
}

/**
 * Play/pause and a seek bar for a recording played in place of the webcam
 * (/acordes?demo), so a good frame can be held still for calibrating. Not
 * the browser's own controls: those sit on the video, where calibration
 * clicks land, and would be mirrored with it.
 */
function RecordingControls({ videoRef }: { videoRef: React.RefObject<HTMLVideoElement | null> }) {
  const t = useT();
  const [paused, setPaused] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const sync = () => {
      setPaused(video.paused);
      setTime(video.currentTime);
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    };
    sync();
    const events = ["play", "pause", "timeupdate", "seeked", "durationchange"] as const;
    events.forEach((e) => video.addEventListener(e, sync));
    return () => events.forEach((e) => video.removeEventListener(e, sync));
  }, [videoRef]);
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  return (
    <div className="flex items-center gap-3 text-xs text-muted">
      <button
        type="button"
        onClick={() => {
          const video = videoRef.current;
          if (!video) return;
          if (video.paused) void video.play();
          else video.pause();
        }}
        aria-label={t(paused ? "camera.videoPlay" : "camera.videoPause")}
        className="grid size-8 shrink-0 place-items-center rounded-full border border-line text-foreground transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out"
      >
        {paused ? <PlayIcon size={16} aria-hidden className="text-accent" /> : <PauseIcon size={16} aria-hidden />}
      </button>
      <input
        type="range"
        min={0}
        max={duration || 0}
        step={0.01}
        value={time}
        onChange={(e) => {
          const video = videoRef.current;
          if (video) video.currentTime = Number(e.target.value);
        }}
        aria-label={t("camera.videoSeek")}
        className="min-w-0 flex-1"
        style={{ accentColor: "var(--accent)" }}
      />
      <span className="tabular-nums">
        {clock(time)} / {clock(duration)}
      </span>
    </div>
  );
}
