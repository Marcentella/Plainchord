/**
 * Opening the microphone for analysis — shared by the tuner
 * (components/TunerModal.tsx) and chord play-along (lib/useChordPlayAlong.ts),
 * so both ask for the same raw signal and both release it the same way.
 */
import type { Chord } from "./chords.ts";
import { strumAt, strumWave } from "./strum.ts";

export type MicInput = {
  analyser: AnalyserNode;
  audioCtx: AudioContext;
  /** The raw mic signal, for consumers that need more than the analyser (recording, see components/RecordTabModal.tsx). */
  source: MediaStreamAudioSourceNode;
  /** The input actually opened (may differ from the one asked for, see openMic). */
  deviceId: string;
  /** Stops the tracks (not just the AudioContext) — that's what turns off the browser's "using your microphone" indicator and frees the hardware. */
  stop: () => void;
};

export type MicError = "denied" | "unavailable";

// Names of guitar audio interfaces and amp/pedal USB outputs: a cleaner,
// louder signal than any laptop or webcam mic.
// ponytail: name list, add brands as testers report them.
const INTERFACE = /focusrite|scarlett|behringer|\bumc\d|u-phoria|presonus|audiobox|audient|\bevo\s?\d|motu|m-audio|steinberg|universal audio|\bvolt\b|irig|line ?6|helix|\bboss\b|katana|rocksmith|guitar|instrument|usb audio codec|audio interface/i;

/**
 * The audio interface to prefer over the default input, if one is plugged in.
 * `undefined` when there's none, or when it already is the default (Chrome's
 * "default" entry carries the device's name).
 */
export function preferredInput(devices: Pick<MediaDeviceInfo, "kind" | "deviceId" | "label" | "groupId">[], currentGroupId?: string) {
  const pick = devices.find((d) => d.kind === "audioinput" && d.deviceId !== "communications" && INTERFACE.test(d.label));
  if (!pick || pick.deviceId === "default" || (currentGroupId && pick.groupId === currentGroupId)) return undefined;
  return pick.deviceId;
}

function rawInput(deviceId?: string) {
  // Browsers apply speech-tuned DSP (echo cancellation, noise suppression,
  // auto gain) by default — actively harmful for instrument analysis: noise
  // suppression treats a held note or chord as background and fades it out.
  // Ask for the raw signal.
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  });
}

/**
 * `deviceId`: a specific input. Without one, an audio interface if one is
 * plugged in (lib: preferredInput), the browser's default otherwise — so the
 * Focusrite works without making it the system default.
 */
export async function openMic(fftSize: number, deviceId?: string): Promise<MicInput> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new DOMException("No microphone API in this browser", "NotFoundError");
  }
  let stream = await rawInput(deviceId);
  if (!deviceId) {
    // Input names only show once permission is granted, which it just was.
    const devices = (await navigator.mediaDevices.enumerateDevices?.()) ?? [];
    const better = preferredInput(devices, stream.getAudioTracks()[0]?.getSettings().groupId);
    if (better) {
      try {
        const external = await rawInput(better);
        stream.getTracks().forEach((track) => track.stop());
        stream = external;
      } catch {
        // busy or just unplugged: stay on the default
      }
    }
  }
  const audioCtx = new AudioContext();
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = fftSize;
  const source = audioCtx.createMediaStreamSource(stream);
  source.connect(analyser);
  return {
    analyser,
    audioCtx,
    source,
    deviceId: stream.getAudioTracks()[0]?.getSettings().deviceId ?? "",
    stop() {
      stream.getTracks().forEach((track) => track.stop());
      void audioCtx.close();
    },
  };
}

/**
 * The audio inputs to pick from. Browsers only give their names once the
 * page has had mic permission, so call this after a first openMic().
 */
export async function listInputs(): Promise<{ id: string; label: string }[]> {
  const devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
  return devices.filter((d) => d.kind === "audioinput" && d.deviceId).map((d) => ({ id: d.deviceId, label: d.label }));
}

/** What to tell the user when openMic() throws: no mic at all, or permission refused. */
export function micErrorFor(err: unknown): MicError {
  // OverconstrainedError: the chosen input was unplugged.
  const name = (err as { name?: string } | null)?.name;
  return name === "NotFoundError" || name === "OverconstrainedError" ? "unavailable" : "denied";
}

/** strum: `delay` seconds from now, to line up with what the room hears. */
export type DemoInput = Omit<MicInput, "source" | "deviceId"> & { strum: (chord: Chord, delay?: number) => void };

/**
 * Stand-in for openMic() behind /acordes?demo: no mic, a synthesized strum
 * instead, fed straight into the same analyser so the real detector does the
 * listening. Same tone color as the detection tests' synthChord — harmonics
 * 1-12 at 1/h — which every library chord already passes. Silent: the room
 * hears the same chord on the site's guitar instead (lib/useChordSound.ts),
 * started by the caller, so muting the site leaves the detector working.
 */
export function openDemoInput(fftSize: number): DemoInput {
  const audioCtx = new AudioContext();
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = fftSize;
  const bus = audioCtx.createGain();
  bus.connect(analyser);
  const wave = strumWave(audioCtx);

  return {
    analyser,
    audioCtx,
    stop() {
      void audioCtx.close();
    },
    strum(chord, delay = 0) {
      strumAt(audioCtx, wave, bus, chord, audioCtx.currentTime + delay);
    },
  };
}
