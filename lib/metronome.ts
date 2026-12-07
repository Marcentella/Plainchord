/**
 * One metronome for the whole app: the floating tool (components/
 * MetronomePanel.tsx, free-running at its own tempo), the tab's practice
 * click and count-in (lib/usePlayhead.ts, following playback), and the
 * recorder's count-in (components/RecordTabModal.tsx).
 *
 * Clicks are scheduled ahead on the AudioContext clock (Chris Wilson's "A
 * Tale of Two Clocks"): a timer wakes every 25 ms and books every beat due
 * in the next 120 ms at its exact context time, so a busy main thread delays
 * the booking, never the click. The beat grid comes from a `clock` that says
 * where in the music we are right now; free-running, that's simply time
 * since start; following a tab, it's the playhead's heard position.
 */

const WAKE_MS = 25;
const LOOKAHEAD_S = 0.12;

/** A short sine blip; the accented one (a bar's first beat) is higher. */
export function scheduleClick(ctx: AudioContext, at: number, accent: boolean, destination: AudioNode = ctx.destination): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.frequency.value = accent ? 1500 : 1000;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, at);
  env.gain.linearRampToValueAtTime(0.4, at + 0.002);
  env.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  osc.connect(env).connect(destination);
  osc.start(at);
  osc.stop(at + 0.06);
  return osc; // stop() it to cancel a click booked ahead (a count-in cut short)
}

export type LoopRange = { start: number; end: number };
export type UpcomingBeat = { time: number; delay: number };

/**
 * The beats (multiples of `secondsPerBeat`) that will sound in the next
 * `horizon` seconds from music position `now`, in playing order, each with
 * how far away it is. Inside a loop the grid restarts at the loop's start,
 * and the beats just past the wrap are included before it happens, so the
 * first click of the next pass is booked on time.
 */
export function upcomingBeats(now: number, horizon: number, secondsPerBeat: number, loop?: LoopRange | null): UpcomingBeat[] {
  const eps = 1e-6;
  const out: UpcomingBeat[] = [];
  let position = now;
  let remaining = horizon;
  let waited = 0;
  // Two passes at most: the rest of this one, then the start of the next.
  for (let pass = 0; pass < 2 && remaining > 0; pass++) {
    const gridStart = loop ? loop.start : 0;
    const segmentEnd = loop ? loop.end : Infinity;
    const end = Math.min(segmentEnd, position + remaining);
    let beat = gridStart + Math.ceil((position - gridStart - eps) / secondsPerBeat) * secondsPerBeat;
    for (; beat < end - eps; beat += secondsPerBeat) out.push({ time: beat, delay: waited + beat - position });
    if (!loop || position + remaining <= segmentEnd) break;
    waited += segmentEnd - position;
    remaining -= segmentEnd - position;
    position = loop.start;
  }
  return out;
}

export type MetronomeOptions = {
  ctx: AudioContext;
  /** Where in the music we are now, in seconds (null: not running yet, book nothing). */
  clock: () => number | null;
  bpm: number;
  loop?: () => LoopRange | null;
  /** Whether the beat at this music time opens a bar. */
  isAccent: (time: number) => boolean;
  /** Called as each click sounds, for a beat light. */
  onBeat?: (time: number, accent: boolean) => void;
  destination?: AudioNode;
};

export type Metronome = { stop: () => void; setBpm: (bpm: number) => void; resync: () => void };

export function startMetronome(options: MetronomeOptions): Metronome {
  const { ctx } = options;
  let secondsPerBeat = 60 / options.bpm;
  // The last booked click's context time: the clock jitters by a few ms
  // between wakes, so a beat booked once comes back slightly moved; anything
  // within half a beat of the last booking is that same beat again.
  let lastBooked = -Infinity;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const wake = () => {
    const now = options.clock();
    if (now === null) return;
    const base = ctx.currentTime;
    for (const { time, delay } of upcomingBeats(now, LOOKAHEAD_S, secondsPerBeat, options.loop?.())) {
      const at = base + delay;
      if (at <= lastBooked + secondsPerBeat / 2) continue;
      lastBooked = at;
      const accent = options.isAccent(time);
      scheduleClick(ctx, at, accent, options.destination);
      if (options.onBeat) {
        const timer = setTimeout(() => {
          timers.delete(timer);
          options.onBeat!(time, accent);
        }, Math.max(0, delay * 1000));
        timers.add(timer);
      }
    }
  };
  const interval = setInterval(wake, WAKE_MS);
  wake();

  return {
    stop: () => {
      clearInterval(interval);
      timers.forEach(clearTimeout);
      timers.clear();
    },
    setBpm: (bpm) => {
      secondsPerBeat = 60 / bpm;
    },
    // After a seek the next beat can be "earlier" than the last booked one.
    resync: () => {
      lastBooked = -Infinity;
    },
  };
}
