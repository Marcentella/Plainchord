"use client";

// Listening bench for the guitar sound — never linked from the real UI, same
// convention as /dev/synth: hardcoded Spanish on purpose. Plays Ultimate
// Guitar Kit v2's presets on single notes and strums through the tone
// chain's presets (lib/toneChain.ts); where FluidR3 was compared and the kit
// and TONE_DRIVEN were picked (2026-12-08).

import { useEffect, useRef, useState, type ReactNode } from "react";
import { DownloadSimpleIcon, PauseIcon, PlayIcon, StopIcon } from "@phosphor-icons/react";
import { useAudioPlayback } from "@/lib/useAudioPlayback";
import type { Tab, TabBeat, TabNote, TechniqueSymbol } from "@/lib/tab";
import { TONE_DEFAULT, TONE_DRIVEN, TONE_OFF, type ToneSettings } from "@/lib/toneChain";

// The kit's presets; the site plays Lead (lib/tabToScore.ts KIT_PROGRAM).
const PROGRAMS = [
  { label: "Lead (0)", program: 0 },
  { label: "Slides (1)", program: 1 },
  { label: "Chord (2)", program: 2 },
  { label: "Smooth (3)", program: 3 },
];

// Starting points to tune by ear; the sliders below change them live.
const TONES: Record<string, { label: string; tone: ToneSettings }> = {
  off: { label: "Sin cadena", tone: TONE_OFF },
  clean: { label: "Limpio (el del sitio)", tone: TONE_DEFAULT },
  overdrive: { label: "Overdrive (el del sitio para 29/30)", tone: TONE_DRIVEN },
  distortion: {
    label: "Distorsión",
    tone: { enabled: true, compressor: true, drive: 16, cab: true, cabLowpassHz: 3500, chorusMix: 0.1, reverbMix: 0.15, outputGain: 0.6 },
  },
};

// Strings: 0 = low E ... 5 = high e. A shape lists frets low to high, null = not played.
type Shape = (number | null)[];
const note = (string: number, fret: number, techniques: TechniqueSymbol[] = [], bendTo?: number): TabNote => ({
  string,
  fret,
  techniques,
  ...(bendTo !== undefined && { bendTo, bendAmount: (bendTo - fret) * 2 }),
});
const chord = (shape: Shape): TabNote[] =>
  shape.flatMap((fret, string) => (fret === null ? [] : [note(string, fret)]));

function buildTab(bars: [TabNote[], number, TabBeat["strum"]?][][]): Tab {
  return {
    beats: bars
      .flatMap((bar, barIdx) => bar.map(([notes, duration, strum]) => ({ bar: barIdx, duration, notes, ...(strum && { strum }) })))
      .map((beat, position) => ({ ...beat, position })),
  };
}

const G: Shape = [3, 2, 0, 0, 0, 3];
const C: Shape = [null, 3, 2, 0, 1, 0];
const D: Shape = [null, null, 0, 2, 3, 2];
const Em: Shape = [0, 2, 2, 0, 0, 0];
const strumBar = (shape: Shape): [TabNote[], number, TabBeat["strum"]][] =>
  (
    [
      [1, "down"],
      [0.5, "down"],
      [0.5, "up"],
      [0.5, "up"],
      [0.5, "down"],
      [1, "up"],
    ] as const
  ).map(([duration, strum]) => [chord(shape), duration, strum]);
const power = (root: number, string = 0): TabNote[] => [note(string, root), note(string + 1, root + 2), note(string + 2, root + 2)];

const SNIPPETS: Record<string, { label: string; bpm: number; tab: Tab }> = {
  single: {
    label: "Notas sueltas (escala, bend, vibrato)",
    bpm: 90,
    tab: buildTab([
      [[[note(3, 5)], 0.5], [[note(3, 7)], 0.5], [[note(4, 5)], 0.5], [[note(4, 6)], 0.5], [[note(4, 8)], 1], [[note(5, 5)], 1]],
      [[[note(4, 8, ["b"], 10)], 1], [[note(4, 8, ["b", "~"], 10)], 1], [[note(3, 7)], 1], [[note(3, 9, ["~"])], 1]],
      [[[note(1, 3)], 1], [[note(2, 2)], 1], [[note(2, 5)], 1], [[note(3, 4, ["~"])], 1]],
    ]),
  },
  strum: { label: "Rasgueo (G C D Em)", bpm: 90, tab: buildTab([strumBar(G), strumBar(C), strumBar(D), strumBar(Em)]) },
  arpeggio: {
    label: "Arpegio (C, Am)",
    bpm: 80,
    tab: buildTab(
      [
        [1, 3, 2, 0, 1, 0],
        [1, 0, 2, 2, 1, 0],
      ].map(([bass, ...rest]): [TabNote[], number][] => {
        const [s1, s2, s3, s4, s5] = rest;
        const seq = [note(bass, s1), note(2, s2), note(3, s3), note(4, s4), note(5, s5), note(4, s4), note(3, s3), note(2, s2)];
        return seq.map((n) => [[n], 0.5]);
      }),
    ),
  },
  riff: {
    label: "Riff con power chords (para overdrive)",
    bpm: 110,
    tab: buildTab([
      [[power(0), 0.5], [power(0), 0.5], [power(3), 0.5], [power(0), 0.5], [power(5), 1], [power(3), 1]],
      [[power(0), 0.5], [power(0), 0.5], [power(3), 0.5], [power(0), 0.5], [power(2, 1), 1], [power(0, 1), 1]],
    ]),
  },
};

export default function SoundBenchPage() {
  const [snippet, setSnippet] = useState("strum");
  const [program, setProgram] = useState<number>(PROGRAMS[0].program);
  const [tone, setToneState] = useState<ToneSettings>(TONE_DEFAULT);
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [clock, setClock] = useState("");
  const audio = useAudioPlayback(() => setPlaying(false));
  const audioRef = useRef(audio);
  useEffect(() => {
    audioRef.current = audio;
  });
  useEffect(() => audioRef.current.setTone(tone), [tone]);
  // What the audio is doing, so "no sound" can be told apart from "not playing".
  useEffect(() => {
    const id = setInterval(() => {
      const a = audioRef.current;
      setClock(`${a.getContext()?.state ?? "sin audio"} · ${a.getElapsedSeconds().toFixed(1)} s`);
    }, 200);
    return () => clearInterval(id);
  }, []);

  // Step 1: the click that creates the audio and downloads the font.
  async function load() {
    const { tab, bpm } = SNIPPETS[snippet];
    if (await audio.ensureReady(tab, bpm, program)) setLoaded(true);
  }

  async function play(nextSnippet = snippet, nextProgram = program) {
    const { tab, bpm } = SNIPPETS[nextSnippet];
    if (!(await audio.ensureReady(tab, bpm, nextProgram))) return;
    audio.seek(0);
    audio.play();
    setPlaying(true);
  }

  // Changing what plays restarts it, so A/B is one click.
  function choose(nextSnippet: string, nextProgram: number) {
    setSnippet(nextSnippet);
    setProgram(nextProgram);
    if (playing) void play(nextSnippet, nextProgram);
  }

  return (
    <main className="mx-auto max-w-2xl p-6 text-foreground">
      <h1 className="text-xl font-semibold">Banco de sonido</h1>
      <p className="mt-1 text-sm text-muted">Página interna. Presets de Ultimate Guitar Kit y la cadena de tono, con el mismo fragmento.</p>
      <section className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={audio.status === "loading"}
          onClick={() => {
            if (!loaded) return void load();
            if (!playing) return void play();
            audio.pause();
            setPlaying(false);
          }}
          className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-white disabled:opacity-60"
        >
          {!loaded ? <DownloadSimpleIcon size={18} /> : playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
          {!loaded ? (audio.status === "loading" ? "Cargando…" : "Cargar sonido") : playing ? "Pausar" : "Reproducir"}
        </button>
        <button
          type="button"
          onClick={() => {
            audio.stop();
            setPlaying(false);
          }}
          className="flex items-center gap-2 rounded-lg border border-border px-4 py-2"
        >
          <StopIcon size={18} />
          Detener
        </button>
        <span className="text-sm text-muted">
          {audio.status === "loading" ? `Cargando soundfont ${Math.round(audio.progress * 100)}%` : audio.status} · {clock}
        </span>
      </section>

      <Group title="Fragmento">
        {Object.entries(SNIPPETS).map(([key, s]) => (
          <Radio key={key} name="snippet" checked={snippet === key} onChange={() => choose(key, program)} label={s.label} />
        ))}
      </Group>

      <Group title="Preset del soundfont">
        {PROGRAMS.map((p) => (
          <Radio key={p.program} name="program" checked={program === p.program} onChange={() => choose(snippet, p.program)} label={p.label} />
        ))}
      </Group>

      <Group title="Cadena de tono">
        {Object.entries(TONES).map(([key, t]) => (
          <button key={key} type="button" className="rounded-lg border border-border px-3 py-1 text-sm" onClick={() => setToneState(t.tone)}>
            {t.label}
          </button>
        ))}
      </Group>
      <div className="mt-3 grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 text-sm">
        <Slider label="Saturación" min={0} max={20} step={0.5} value={tone.drive} show={tone.drive === 0 ? "limpio" : String(tone.drive)} onChange={(drive) => setToneState({ ...tone, enabled: true, drive })} />
        <Slider label="Corte de agudos" min={2000} max={9000} step={250} value={tone.cabLowpassHz} show={`${tone.cabLowpassHz} Hz`} onChange={(cabLowpassHz) => setToneState({ ...tone, enabled: true, cab: true, cabLowpassHz })} />
        <Slider label="Chorus" min={0} max={1} step={0.05} value={tone.chorusMix} show={tone.chorusMix.toFixed(2)} onChange={(chorusMix) => setToneState({ ...tone, chorusMix })} />
        <Slider label="Reverb" min={0} max={0.6} step={0.02} value={tone.reverbMix} show={tone.reverbMix.toFixed(2)} onChange={(reverbMix) => setToneState({ ...tone, reverbMix })} />
        <Slider label="Salida" min={0.3} max={2} step={0.05} value={tone.outputGain} show={tone.outputGain.toFixed(2)} onChange={(outputGain) => setToneState({ ...tone, outputGain })} />
      </div>
      <pre className="mt-3 overflow-x-auto rounded-lg border border-border p-2 text-xs">{JSON.stringify(tone)}</pre>
    </main>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="font-medium">{title}</h2>
      <div className="mt-2 flex flex-wrap gap-3">{children}</div>
    </section>
  );
}

function Radio({ name, checked, onChange, label }: { name: string; checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="flex items-center gap-1 text-sm">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      {label}
    </label>
  );
}

function Slider(props: { label: string; min: number; max: number; step: number; value: number; show: string; onChange: (v: number) => void }) {
  return (
    <>
      <span>{props.label}</span>
      <input type="range" min={props.min} max={props.max} step={props.step} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} />
      <span>{props.show}</span>
    </>
  );
}
