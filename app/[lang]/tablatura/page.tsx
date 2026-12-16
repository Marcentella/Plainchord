"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowCounterClockwiseIcon, CaretDownIcon, BarbellIcon, CircleNotchIcon, FolderOpenIcon, MicrophoneIcon, PauseIcon, PlayIcon, RepeatIcon, SpeakerHighIcon, SpeakerXIcon, StopIcon, ToolboxIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import LoadOutline from "@/components/LoadOutline";
import PracticeToolbox from "@/components/PracticeToolbox";
import { parseTab, MAX_BEATS } from "@/lib/parseTab";
import { buildExercise, isExerciseId, type ExerciseId } from "@/lib/exercises";
import { EXTRA_ORDER, FEELS, FEEL_ORDER, feelOptions, generateTab, type Feel, type GenerateOptions } from "@/lib/generateTab";
import { findChord, type Chord } from "@/lib/chords";
import { formatChord } from "@/lib/notation";
import { currentNotation } from "@/lib/useNotation";
import type { Tab } from "@/lib/tab";
import TabRenderer, { type TabRendererHandle } from "@/components/TabRenderer";
import TabHistoryMenu from "@/components/TabHistoryMenu";
import RecordTabModal from "@/components/RecordTabModal";
import ExercisesModal from "@/components/ExercisesModal";
import { listTabHistory, saveTabToHistory, deleteTabFromHistory, renameTabInHistory, type TabHistoryEntry } from "@/lib/tabHistory";
import EditableTitle from "@/components/EditableTitle";
import { usePlayhead } from "@/lib/usePlayhead";
import { setMuted, setVolume, useVolume } from "@/lib/useAudioPlayback";
import { compareBeats, type BeatLocation, type LoopSpan } from "@/lib/playhead";
import { groupIntoBars } from "@/lib/groupIntoBars";
import { useT } from "@/i18n/LocaleProvider";
import { useLocale } from "@/i18n/useLocale";
import { href } from "@/i18n/routes";
import Link from "next/link";

// Explicit map (not a template-string key) so renaming an error variant
// without updating this breaks the build instead of silently rendering a
// missing-key fallback.
const ERROR_MESSAGE_KEY = {
  noStaff: "tab.noStaff",
  wrongStringCount: "tab.wrongStringCount",
  corruptFile: "tab.corruptFile",
  badExtension: "tab.badExtension",
} as const;

// .gp is Guitar Pro 7/8's own format — a completely different ZIP/XML
// container from the older binary .gp3-5/.gpx, but alphaTab's ScoreLoader
// (lib/importGuitarPro.ts) already auto-detects and parses it via its own
// registered Gp7To8Importer — this list is the only thing that was gating
// it out, nothing in the actual parsing path needed to change.
const GP_EXTENSIONS = [".gp3", ".gp4", ".gp5", ".gpx", ".gp"];
// MusicXML (plain .musicxml/.xml or compressed .mxl) goes through the same
// ScoreLoader; a part without tablature gets its strings and frets from
// lib/fingering.ts (see lib/importGuitarPro.ts's tabFromPitches).
const FILE_EXTENSIONS = [...GP_EXTENSIONS, ".musicxml", ".xml", ".mxl"];
const MAX_TEXTAREA_HEIGHT = 320; // px — auto-grows up to this, scrolls internally beyond it

const noSubscribe = () => () => {};

type ImportState =
  | { kind: "empty" }
  | { kind: "textError"; error: "noStaff" | "wrongStringCount" }
  | { kind: "fileError"; error: "corruptFile" | "wrongStringCount" | "badExtension" }
  // notices are pre-resolved i18n strings, not raw counts — one shape
  // covers both the plain-text path's (truncated/ignoredChars/skippedBlocks)
  // and the Guitar Pro path's (unmappedTechniques) different notice sets.
  | { kind: "ok"; tab: Tab; notices: string[] };

function hasGpExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return FILE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

// Artist, tuning, tempo — whichever of these a Guitar Pro import actually
// had (see lib/importGuitarPro.ts). A plain-text paste has none of them, so
// this returns null and the header simply skips the subtitle line rather
// than showing an empty one.
function tabSubtitle(tab: Tab): string | null {
  const parts = [
    tab.artist,
    tab.tuning?.join(" "),
    tab.tempo ? `${tab.tempo} BPM` : null,
    tab.timeSignature ? `${tab.timeSignature.numerator}/${tab.timeSignature.denominator}` : null,
  ].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(" · ") : null;
}

// Header's fixed, known shape (a title line over a subtitle line) makes it
// a good fit for a real skeleton — unlike the notation below, which has no
// knowable shape until the import actually finishes (see the "importing"
// branch further down, which blurs the existing render instead of guessing).
function TabHeaderSkeleton() {
  return (
    <div className="flex flex-col gap-2 py-0.5">
      <div className="skeleton-shimmer h-7 w-48 rounded" />
      <div className="skeleton-shimmer h-4 w-64 rounded" />
    </div>
  );
}

function ImportingSpinner() {
  const t = useT();
  return (
    <>
      <CircleNotchIcon className="size-8 text-accent animate-spin" aria-hidden="true" />
      <span className="sr-only">{t("tab.importingStatus")}</span>
    </>
  );
}

/** Hovering (or tabbing into) the speaker slides the volume out beside it. Its own
 *  component so dragging re-renders only this, not the page and its tab. */
function VolumeControl() {
  const t = useT();
  const { muted, volume } = useVolume();
  return (
    <div className="group flex items-center">
      <button
        type="button"
        onClick={() => setMuted(!muted)}
        aria-label={t(muted ? "tab.unmute" : "tab.mute")}
        aria-pressed={muted}
        className="rounded-full border border-line p-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out"
      >
        {muted || volume === 0 ? <SpeakerXIcon size={18} aria-hidden /> : <SpeakerHighIcon size={18} aria-hidden />}
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={muted ? 0 : volume}
        onChange={(e) => setVolume(Number(e.target.value))}
        aria-label={t("tab.volume")}
        className="w-0 opacity-0 touch-manipulation transition-[width,opacity,margin] duration-[160ms] ease-out group-hover:ml-2 group-hover:w-20 group-hover:opacity-100 group-focus-within:ml-2 group-focus-within:w-20 group-focus-within:opacity-100"
        style={{ accentColor: "var(--accent)" }}
      />
    </div>
  );
}

export default function Tablatura() {
  const t = useT();
  const locale = useLocale();
  const [text, setText] = useState("");
  const [state, setState] = useState<ImportState>({ kind: "empty" });
  const [expanded, setExpanded] = useState(true);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  // True while a Guitar Pro file is being read/parsed — the only import
  // path with a real async gap (dynamic-imports alphaTab, then parses).
  // Plain-text paste is synchronous and never sets this.
  const [isImporting, setIsImporting] = useState(false);
  const [history, setHistory] = useState<TabHistoryEntry[]>([]);
  // Not persisted (see FEATURES.md) — a manual typed-in tempo for a tab that
  // has none of its own (plain-text pastes never have tab.tempo). The one
  // piece of state a future tap-tempo tool would also write into.
  const [bpmOverride, setBpmOverride] = useState<number | null>(null);
  const [recordOpen, setRecordOpen] = useState(false);
  const [exercisesOpen, setExercisesOpen] = useState(false);
  // Practice toolbox (components/PracticeToolbox.tsx). Per visit, not saved:
  // a loop belongs to the tab on screen, and a new tab clears it.
  const [loop, setLoop] = useState<LoopSpan | null>(null);
  // Until a handle is first moved, a line under the controls says how.
  const [loopTouched, setLoopTouched] = useState(false);
  const [countIn, setCountIn] = useState(false);
  const [click, setClick] = useState(false);
  const [fingers, setFingers] = useState(false);
  // The toolbox row's disclosure, below the wide-screen breakpoint.
  const [toolsOpen, setToolsOpen] = useState(false);
  // Audio-to-tab ("escuchar y escribir") is an experiment now, not a
  // feature (plantechdifficulty.md, 2026-11-08): only /tablatura?debug shows
  // it, which also makes it download the analyzed WAV. Same
  // useSyncExternalStore pattern as /acordes?demo, so hydration matches the
  // server (no link) before the real URL is read.
  const debug = useSyncExternalStore(
    noSubscribe,
    () => new URLSearchParams(location.search).has("debug"),
    () => false,
  );
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tabRendererRef = useRef<TabRendererHandle>(null);
  // Set true the instant the user does anything with the input — guards the
  // initial history read below against a real race: if that read is still
  // in flight when the user pastes/drops their own tab, it must not later
  // overwrite that with a stale "most recent from history" entry once it
  // resolves.
  const userInteractedRef = useRef(false);

  function refreshHistory() {
    listTabHistory()
      .then(setHistory)
      .catch(() => {});
  }

  // IndexedDB has no synchronous read API, unlike the localStorage version
  // this replaces — restoring the most recent tab necessarily happens after
  // first paint now, not before it. Accepted: this page already shows a
  // loading state for a slower async gap (isImporting's Guitar Pro path).
  useEffect(() => {
    let cancelled = false;
    // Arriving from /acordes' "Ver como tablatura": build it, then drop the
    // query so a reload reopens it from history like any other tab.
    const fromChords = (new URLSearchParams(location.search).get("chords") ?? "")
      .split(",")
      .map((name) => findChord(name))
      .filter((chord) => chord !== undefined);
    if (fromChords.length > 0) {
      userInteractedRef.current = true;
      showGenerated(fromChords, feelOptions("calm"));
      window.history.replaceState(null, "", location.pathname);
    }
    // An exercise link (the Guía's "Practícalo", or a reload while one is
    // open): it stays in the URL, since exercises never enter the history.
    const exercise = new URLSearchParams(location.search).get("exercise");
    if (isExerciseId(exercise)) loadExercise(exercise);
    listTabHistory()
      .then((entries) => {
        if (cancelled) return;
        setHistory(entries);
        const [mostRecent] = entries;
        if (mostRecent && !userInteractedRef.current) {
          setState({ kind: "ok", tab: mostRecent.tab, notices: [] });
          setExpanded(false);
        }
      })
      .catch(() => {
        // IndexedDB unavailable/blocked — same fallback posture as the old
        // localStorage try/catch: keep the empty default.
      });
    try {
      localStorage.removeItem("lastTab"); // one-off cleanup, not a migration — see FEATURES.md
    } catch {
      // Safari private browsing throws unconditionally — harmless to skip.
    }
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, on arrival

  // Auto-grow, capped, then scroll internally — replaces the manual resize
  // handle, which made no sense once this box also collapses to a pill the
  // moment a tab loads (point 2 of the brief).
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }, [text]);

  // Every source (paste, Guitar Pro, recording) lands here once it has a
  // non-empty Tab: show it, collapse the input, and keep it in local history.
  function clearLoop() {
    setLoop(null);
  }

  // `save` false only for exercises: the history is the user's own tabs.
  // Anything else replacing an exercise also drops its ?exercise= link.
  function showTab(tab: Tab, notices: string[], save = true) {
    setState({ kind: "ok", tab, notices });
    setExpanded(false);
    setBpmOverride(null);
    clearLoop();
    if (!save) return;
    dropExerciseLink();
    saveTabToHistory(tab)
      .then(refreshHistory)
      .catch(() => {});
  }

  function dropExerciseLink() {
    if (new URLSearchParams(location.search).has("exercise")) window.history.replaceState(null, "", location.pathname);
  }

  // `title`: a feel or extra switched in place keeps the tab's current name
  // (renamed or not); a new progression is named after its chords.
  function showGenerated(chords: Chord[], options: GenerateOptions, title?: string) {
    const name = title ?? chords.map((chord) => formatChord(chord.name, currentNotation())).join(" – ");
    showTab(generateTab(chords, options, name), []);
  }

  function renameTab(title: string | undefined) {
    if (state.kind !== "ok") return;
    renameTabInHistory(state.tab, title)
      .then(refreshHistory)
      .catch(() => {});
    setState({ ...state, tab: { ...state.tab, title } });
  }

  // An exercise (lib/exercises.ts), kept out of the history and linked by
  // URL instead. Fills the box too, so it shows what a paste looks like.
  function loadExercise(id: ExerciseId) {
    userInteractedRef.current = true;
    const { text, tab } = buildExercise(id, t(`exercise.${id}.title`));
    setText(text);
    showTab(tab, [], false);
    window.history.replaceState(null, "", `${location.pathname}?exercise=${id}`);
  }

  function applyTextChange(value: string) {
    userInteractedRef.current = true;
    setText(value);
    if (!value.trim()) {
      setState({ kind: "empty" });
      return;
    }
    const result = parseTab(value);
    if (!result.ok) {
      setState({ kind: "textError", error: result.error });
      return;
    }
    // A block of six valid staff lines with no fret numbers anywhere (e.g.
    // all dashes) parses as a technically-successful, empty tab — nothing
    // actually loaded, so don't collapse the input or render an empty
    // renderer for it.
    if (result.tab.beats.length === 0) {
      setState({ kind: "empty" });
      return;
    }
    const notices: string[] = [];
    if (result.truncatedFrom) notices.push(t("tab.truncated", { limit: String(MAX_BEATS) }));
    if (result.ignoredChars > 0) notices.push(t("tab.ignoredChars"));
    if (result.skippedBlocks > 0) notices.push(t("tab.skippedBlocks"));
    showTab(result.tab, notices);
  }

  async function applyGuitarProFile(file: File) {
    if (isImporting) return; // already importing one — ignore a second drop/pick mid-flight
    userInteractedRef.current = true;
    if (!hasGpExtension(file.name)) {
      setState({ kind: "fileError", error: "badExtension" });
      return;
    }
    setIsImporting(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { importGuitarProFile } = await import("@/lib/importGuitarPro");
      const result = await importGuitarProFile(bytes);
      if (!result.ok) {
        setState({ kind: "fileError", error: result.error });
        return;
      }
      if (result.tab.beats.length === 0) {
        setState({ kind: "empty" });
        return;
      }
      const notices: string[] = [];
      if (result.placedByPitch) notices.push(t("tab.placedByPitch"));
      if (result.unmappedTechniques > 0) notices.push(t("tab.unmappedTechniques"));
      showTab(result.tab, notices);
    } finally {
      setIsImporting(false);
    }
  }

  function handleSelectHistoryEntry(entry: TabHistoryEntry) {
    dropExerciseLink();
    setState({ kind: "ok", tab: entry.tab, notices: [] });
    setExpanded(false);
    setBpmOverride(null);
    clearLoop();
  }

  // Bucle on: a loop over the bar the playhead is on (the first bar if it
  // hasn't moved), with handles to drag. Off: gone.
  function handleLoopButton() {
    if (loop || state.kind !== "ok") {
      clearLoop();
      return;
    }
    const bars = groupIntoBars(state.tab.beats);
    const barIdx = currentLocation()?.barIdx ?? 0;
    setLoop({ start: { barIdx, colIdx: 0 }, end: { barIdx, colIdx: bars[barIdx].length - 1 } });
  }

  // Clicking a beat outside the loop means going there: the loop lets go.
  function handleSeek(location: BeatLocation) {
    if (loop && (compareBeats(location, loop.start) < 0 || compareBeats(location, loop.end) > 0)) clearLoop();
    seek(location);
  }

  // TabRenderer is memoized, so it gets a seek handler that keeps one identity
  // yet always runs the latest handleSeek (seek closes over the BPM's timeline).
  const handleSeekRef = useRef(handleSeek);
  useLayoutEffect(() => {
    handleSeekRef.current = handleSeek;
  });
  const stableSeek = useCallback((location: BeatLocation) => handleSeekRef.current(location), []);
  const handleLoopChange = useCallback((next: LoopSpan) => {
    setLoop(next);
    setLoopTouched(true);
  }, []);

  function handleDeleteHistoryEntry(id: string) {
    // Deliberately doesn't special-case deleting the entry for the tab
    // currently on screen — state.tab is an independent value copy, so the
    // visible render is unaffected either way; only a future reload would
    // stop finding it.
    // The row goes at once: Firefox's IndexedDB commit can take a second.
    // The re-read afterwards brings it back if the delete actually failed.
    setHistory((entries) => entries.filter((entry) => entry.id !== id));
    deleteTabFromHistory(id)
      .catch(() => {})
      .then(refreshHistory);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files[0];
    if (file) applyGuitarProFile(file);
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    // Moving over a child element (the hint text, the picker link) fires
    // dragleave on this container too — only clear the indicator once the
    // pointer has actually left the whole drop zone, not just crossed into
    // a child of it.
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDraggingFile(false);
    }
  }

  const showInput = expanded || state.kind !== "ok";
  // A generated tab (also from history or after a reload) keeps its controls.
  const generatedFrom = state.kind === "ok" ? state.tab.generatedFrom : undefined;
  const generated = generatedFrom && {
    options: generatedFrom.options,
    chords: generatedFrom.chords.map((name) => findChord(name)).filter((chord) => chord !== undefined),
  };
  const subtitle = state.kind === "ok" ? tabSubtitle(state.tab) : null;
  const showTabArea = state.kind === "ok" || isImporting;
  const effectiveBpm = state.kind === "ok" ? (bpmOverride ?? state.tab.tempo ?? null) : null;
  const { isPlaying, isLoading, countdown, play, pause, stop, seek, currentLocation, audioStatus, audioProgress } = usePlayhead(
    state.kind === "ok" ? state.tab : null,
    effectiveBpm,
    tabRendererRef,
    { loop, countIn, click },
  );

  // Speed as a share of the tab's own tempo (Guitar Pro / MusicXML carry
  // one); a plain-text paste has none, so its BPM field is the speed.
  const SPEEDS = [100, 75, 50];
  const baseTempo = state.kind === "ok" ? state.tab.tempo : undefined;
  const speed = baseTempo ? Math.round(((bpmOverride ?? baseTempo) / baseTempo) * 100) : null;
  function cycleSpeed() {
    if (!baseTempo) return;
    const next = SPEEDS[(SPEEDS.indexOf(speed ?? 100) + 1) % SPEEDS.length];
    setBpmOverride(next === 100 ? null : Math.round((baseTempo * next) / 100));
  }
  const toolboxProps = {
    loop: loop !== null,
    onLoop: handleLoopButton,
    speed,
    speedDisabled: isPlaying || isLoading,
    onSpeed: cycleSpeed,
    countIn,
    countdown,
    onCountIn: () => setCountIn((on) => !on),
    click,
    onClick: () => setClick((on) => !on),
    fingers,
    onFingers: () => setFingers((on) => !on),
  };

  // Spacebar toggles play/pause while following along — same gate as the
  // transport buttons themselves (isImporting/effectiveBpm), so the
  // shortcut never does something the visible controls say isn't currently
  // available. Ignored while typing in any input/textarea (the BPM field,
  // the paste textarea) so a literal space still types normally there.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isImporting || !effectiveBpm) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (e.code !== "Space") return;
      e.preventDefault(); // stop the page scrolling, even on OS key-repeat
      if (e.repeat) return; // ...but only toggle once per press, not on every repeat while held
      if (isPlaying) pause();
      else void play();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isImporting, effectiveBpm, isPlaying, play, pause]);

  return (
    <div
      className="flex flex-1 flex-col items-center gap-8 px-6 py-12"
      // On the whole page, not just the small input card — dragging a file
      // in from anywhere should register, not just a precise hover over the
      // textarea itself. The visual "drop here" cue still appears on the
      // textarea (see below); this only widens where the drag is DETECTED.
      onDragOver={(e) => {
        e.preventDefault();
        if (!isImporting) setIsDraggingFile(true);
      }}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Standalone fallback — only when there's no Document Header to dock
          into at all (nothing ever loaded). Once a tab is loaded, this same
          menu instead lives inside that header, next to "Importar otra". */}
      {state.kind !== "ok" && (
        <div className="w-full max-w-xl flex justify-end">
          <TabHistoryMenu
            history={history}
            onSelect={handleSelectHistoryEntry}
            onDelete={handleDeleteHistoryEntry}
          />
        </div>
      )}

      {showInput && (
        // One label line, the box (six rows, so its placeholder already shows
        // the format), then the other ways in: open a file, or pick an exercise.
        <div className="w-full max-w-xl flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-4">
            <label htmlFor="tab-input" className="text-sm font-medium">
              {t("tab.inputLabel")}
            </label>
            <Link
              href={href("guide", locale, "tablatura")}
              className="text-xs text-muted underline underline-offset-2 transition hover-fine:text-accent"
            >
              {t("guide.howToReadTab")}
            </Link>
          </div>
          <div className="relative">
            <textarea
              ref={textareaRef}
              id="tab-input"
              value={text}
              rows={6}
              onChange={(e) => applyTextChange(e.target.value)}
              placeholder={t("tab.inputPlaceholder")}
              spellCheck={false}
              className={`themed-scrollbar w-full resize-none overflow-y-auto rounded-lg border bg-transparent px-4 py-3 font-mono text-sm leading-relaxed transition-colors focus:border-accent focus:outline-2 focus:outline-accent focus:outline-offset-2 pointer-coarse:text-base ${isDraggingFile ? "border-dashed border-accent" : "border-line"}`}
              style={{ maxHeight: MAX_TEXTAREA_HEIGHT }}
            />
            {/* pointer-events-none: purely visual, drag events keep landing
                on the container above (and its onDragOver/onDrop) either
                way — this only needs to sit on top, not intercept anything. */}
            {isDraggingFile && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg bg-background/90 pointer-events-none">
                <UploadSimpleIcon className="size-6 text-accent" aria-hidden="true" />
                <p className="text-sm text-accent">{t("tab.dropHint")}</p>
              </div>
            )}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept={FILE_EXTENSIONS.join(",")}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) applyGuitarProFile(file);
              e.target.value = ""; // lets picking the same file twice re-trigger onChange
            }}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isImporting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3.5 py-1.5 text-sm font-medium select-none transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out disabled:opacity-50 disabled:pointer-events-none"
            >
              <UploadSimpleIcon size={16} aria-hidden className="text-accent" />
              {t("tab.openFile")}
            </button>
            <span className="text-xs text-muted">{t("tab.fileFormats")}</span>
            <button
              type="button"
              onClick={() => setExercisesOpen(true)}
              disabled={isImporting}
              aria-haspopup="dialog"
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-line px-3.5 py-1.5 text-sm font-medium select-none transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out disabled:opacity-50 disabled:pointer-events-none"
            >
              <BarbellIcon size={16} aria-hidden className="text-accent" />
              {t("tab.exercisesButton")}
            </button>
            {debug && (
              <button
                type="button"
                onClick={() => setRecordOpen(true)}
                disabled={isImporting}
                className="inline-flex items-center gap-1 text-xs text-muted underline transition hover-fine:text-accent active:scale-[0.97] duration-[160ms] ease-out disabled:opacity-50 disabled:pointer-events-none"
              >
                <MicrophoneIcon className="size-3.5" aria-hidden="true" />
                {t("tab.recordLink")}
              </button>
            )}
          </div>
        </div>
      )}

      {(state.kind === "textError" || state.kind === "fileError") && (
        <p className="w-full max-w-xl text-sm text-difficulty-dificil">
          {t(ERROR_MESSAGE_KEY[state.error])}
        </p>
      )}

      {showTabArea && (
        // Wider than the paste input on purpose — components/TabRenderer.tsx
        // now wraps bars with plain CSS flex-wrap, so a wide container is
        // what actually lets multiple bars sit per line instead of one.
        <div className="relative w-full max-w-4xl flex flex-col gap-4">
          {/* Wide screens: the toolbox as a rail in the left margin, sticky
              so it stays at hand down a long tab. It hangs outside the
              column, so the tab stays centred. */}
          {!isImporting && state.kind === "ok" && (
            <div className="absolute top-0 right-full bottom-0 mr-8 hidden xl:block">
              <div className="sticky top-24">
                <PracticeToolbox variant="rail" {...toolboxProps} />
              </div>
            </div>
          )}
          {/* Document header, not the old "Tablatura cargada" pill — this
              lives with the render itself (not gated behind !showInput), so
              it stays visible even while "Importar otra" has reopened the
              input above to load a replacement. Skeletons while importing:
              its shape (a title line over a subtitle line) is always the
              same, known width range, so a real skeleton fits — unlike the
              notation below. */}
          <div className="flex items-start justify-between gap-4 border-b border-line pb-3">
            {isImporting ? (
              <TabHeaderSkeleton />
            ) : (
              state.kind === "ok" && (
                <div className="min-w-0">
                  <EditableTitle title={state.tab.title} placeholder={t("tab.untitled")} editLabel={t("tab.editTitle")} onRename={renameTab} />
                  {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
                  {generated && (
                    // Feel, then the extras that feel offers (lib/generateTab.ts), each regenerating in place.
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <select
                        aria-label={t("tab.feel")}
                        value={generated.options.feel}
                        onChange={(e) => showGenerated(generated.chords, feelOptions(e.target.value as Feel), state.tab.title)}
                        className="rounded-lg border border-line bg-background px-2.5 py-1 text-foreground transition hover-fine:border-accent"
                      >
                        {FEEL_ORDER.map((feel) => (
                          <option key={feel} value={feel}>
                            {t(`tab.feel.${feel}`)}
                          </option>
                        ))}
                      </select>
                      {EXTRA_ORDER.filter((extra) => extra in FEELS[generated.options.feel].extras).map((extra) => (
                        <button
                          key={extra}
                          type="button"
                          aria-pressed={generated.options[extra]}
                          title={t(`tab.extra.${extra}Hint`)}
                          onClick={() => showGenerated(generated.chords, { ...generated.options, [extra]: !generated.options[extra] }, state.tab.title)}
                          className={`rounded-lg border px-2.5 py-1 touch-manipulation select-none transition-colors duration-[160ms] ${
                            generated.options[extra] ? "border-accent text-foreground" : "border-line text-muted hover-fine:text-foreground"
                          }`}
                        >
                          {t(`tab.extra.${extra}`)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            )}
            {state.kind === "ok" && (
              // Condition on state.kind alone (not also !isImporting): a
              // reimport-in-progress still has state.kind === "ok" (the old
              // tab, blurred, stays on screen under the spinner until the
              // new one replaces it) — this keeps the history trigger in
              // place through that transient window instead of jumping out
              // to the standalone fallback position and back.
              <div className="flex items-center gap-2 shrink-0">
                <TabHistoryMenu
                  history={history}
                  onSelect={handleSelectHistoryEntry}
                  onDelete={handleDeleteHistoryEntry}
                />
                {!isImporting && (
                  <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    className="inline-flex items-center gap-1.5 text-sm text-accent transition hover-fine:opacity-70 active:scale-[0.97] duration-[160ms] ease-out"
                  >
                    <FolderOpenIcon className="size-4" aria-hidden="true" />
                    {t("tab.reimportButton")}
                  </button>
                )}
              </div>
            )}
          </div>

          {!isImporting && state.kind === "ok" && (
            <div className="flex items-center gap-3 text-sm">
              <button
                type="button"
                // While the sound is loading this stays enabled and acts as
                // pause, so a slow first download can be cancelled.
                onClick={() => (isPlaying || isLoading ? pause() : void play())}
                disabled={!effectiveBpm}
                aria-label={t(isPlaying || isLoading ? "tab.pause" : "tab.play")}
                aria-busy={isLoading}
                className="relative rounded-full border border-line p-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out disabled:opacity-50 disabled:pointer-events-none"
              >
                {/* The first play downloads the guitar: the button's outline fills in. */}
                <LoadOutline progress={isLoading && audioStatus === "loading" ? audioProgress : null} radius="full" />
                {isLoading && audioStatus === "loading" ? (
                  <PlayIcon size={18} className="opacity-40" aria-hidden />
                ) : isLoading ? (
                  <CircleNotchIcon size={18} className="animate-spin" aria-hidden />
                ) : isPlaying ? (
                  <PauseIcon size={18} aria-hidden />
                ) : (
                  <PlayIcon size={18} aria-hidden />
                )}
              </button>
              <button
                type="button"
                onClick={stop}
                disabled={!effectiveBpm}
                aria-label={t("tab.stop")}
                className="rounded-full border border-line p-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out disabled:opacity-50 disabled:pointer-events-none"
              >
                <StopIcon size={18} aria-hidden />
              </button>
              <VolumeControl />
              <label className="flex items-center gap-1.5 text-muted">
                {t("tab.bpmLabel")}
                <input
                  type="number"
                  min={20}
                  max={400}
                  value={bpmOverride ?? state.tab.tempo ?? ""}
                  disabled={isPlaying || isLoading}
                  onChange={(e) => setBpmOverride(e.target.value ? Math.min(Number(e.target.value), 400) : null)}
                  className="w-16 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none rounded-md border border-line bg-transparent px-2 py-1 text-foreground focus:border-accent focus:outline-2 focus:outline-accent focus:outline-offset-2 disabled:opacity-50"
                />
              </label>
              {bpmOverride !== null && bpmOverride !== state.tab.tempo && (
                <button
                  type="button"
                  onClick={() => setBpmOverride(null)}
                  disabled={isPlaying || isLoading}
                  aria-label={t("tab.resetBpmAriaLabel")}
                  className="rounded-full border border-line p-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out disabled:opacity-50 disabled:pointer-events-none"
                >
                  <ArrowCounterClockwiseIcon size={16} aria-hidden />
                </button>
              )}
              {!effectiveBpm && <span className="text-xs text-muted">{t("tab.bpmHint")}</span>}
              {isLoading && audioStatus === "loading" && (
                <span className="sr-only" role="status">
                  {t("tab.audioLoading", { percent: String(Math.round(audioProgress * 100)) })}
                </span>
              )}
              {/* Below the rail's breakpoint the toolbox folds out under this row. */}
              <button
                type="button"
                onClick={() => setToolsOpen((open) => !open)}
                aria-expanded={toolsOpen}
                aria-controls="practice-tools"
                className={`ml-auto inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 font-medium touch-manipulation select-none transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out xl:hidden ${
                  toolsOpen || loop || countIn || click ? "border-accent" : "border-line"
                }`}
              >
                <ToolboxIcon size={16} aria-hidden className="text-accent" />
                {t("practice.toolbar")}
                <CaretDownIcon size={14} aria-hidden className={`transition-transform duration-[220ms] ${toolsOpen ? "rotate-180" : ""}`} />
              </button>
            </div>
          )}

          {!isImporting && state.kind === "ok" && (
            // Same disclosure as the camera's "Ajustes": a grid row from 0fr
            // to 1fr, inert while closed.
            <div
              id="practice-tools"
              inert={!toolsOpen}
              className={`grid transition-[grid-template-rows,opacity,margin] duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] xl:hidden ${
                toolsOpen ? "grid-rows-[1fr] opacity-100" : "-mt-4 grid-rows-[0fr] opacity-0"
              }`}
            >
              <div className="overflow-hidden">
                <PracticeToolbox variant="row" {...toolboxProps} />
              </div>
            </div>
          )}

          {!isImporting && state.kind === "ok" && loop && !loopTouched && (
            <p role="status" className="flex items-center gap-2 text-sm">
              <RepeatIcon size={16} aria-hidden className="shrink-0 text-accent" />
              {t("practice.loopHint")}
            </p>
          )}

          {!isImporting && state.kind === "ok" && audioStatus === "error" && (
            <p className="text-xs text-muted" role="status">
              {t("tab.audioUnavailable")}
            </p>
          )}

          {!isImporting && state.kind === "ok" && state.notices.length > 0 && (
            <div className="flex flex-col gap-1">
              {state.notices.map((notice) => (
                <p key={notice} className="text-xs text-muted">
                  {notice}
                </p>
              ))}
            </div>
          )}

          {isImporting ? (
            state.kind === "ok" ? (
              // Re-importing over an existing tab: blur the real, already-
              // correctly-shaped notation instead of faking one — there's
              // no way to know the new tab's bar count/width ahead of time,
              // but the OLD one is real content sitting right there already.
              <div className="relative">
                <div className="blur-sm pointer-events-none select-none">
                  <TabRenderer tab={state.tab} />
                </div>
                <div
                  role="status"
                  aria-live="polite"
                  className="absolute inset-0 rounded-lg bg-background/30"
                >
                  {/* sticky + top-1/2 + -translate-y-1/2: a long tab's
                      notation is far taller than the viewport, so centering
                      against the FULL blurred height (plain items-center on
                      the inset-0 parent) would place the spinner far below
                      the fold — this keeps it pinned to the center of
                      whatever's actually in view as the page scrolls. */}
                  <div className="sticky top-1/2 flex -translate-y-1/2 items-center justify-center">
                    <ImportingSpinner />
                  </div>
                </div>
              </div>
            ) : (
              // First import ever: nothing to blur, so just a plain spinner
              // in a placeholder box roughly where the notation will land.
              <div
                role="status"
                aria-live="polite"
                className="flex items-center justify-center rounded-lg border border-line py-20"
              >
                <ImportingSpinner />
              </div>
            )
          ) : (
            state.kind === "ok" && (
              <TabRenderer
                ref={tabRendererRef}
                tab={state.tab}
                onSeek={stableSeek}
                playing={isPlaying}
                fingers={fingers}
                loop={loop}
                onLoopChange={handleLoopChange}
              />
            )
          )}
        </div>
      )}

      <ExercisesModal open={exercisesOpen} onClose={() => setExercisesOpen(false)} onPick={loadExercise} />

      <RecordTabModal
        open={recordOpen}
        onClose={() => setRecordOpen(false)}
        onResult={(tab) => {
          userInteractedRef.current = true;
          showTab(tab, []);
        }}
      />
    </div>
  );
}
