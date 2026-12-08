/**
 * Picks where on the neck to play each note. A pitch alone doesn't say: E4
 * sits on five different string/fret spots in standard tuning, and audio
 * transcription (plantechdifficulty.md, Step 2) only ever knows the pitch.
 *
 * Viterbi over (positions, hand window) states, one layer per beat. The hand
 * window is where the index finger rests: fingers 1-4 cover frets
 * hand..hand+3 without moving, hand+4 is a stretch. Keeping the hand as its
 * own state (instead of reading it off the notes) is what lets a run like
 * 5-7-8 on one string cost nothing — it's one position, not two shifts.
 *
 * Its own cost model, not lib/transitionDifficulty.ts: that one compares two
 * fixed chord shapes from the library, this one chooses the shapes.
 */

export type Position = { string: number; fret: number };

export type FingeringOptions = {
  /** MIDI note per open string, low to high (Tab.tuningMidi). Default standard tuning. */
  tuning?: number[];
  maxFret?: number;
};

const STANDARD_TUNING = [40, 45, 50, 55, 59, 64];
const DEFAULT_MAX_FRET = 20;
/** Frets past the hand position reachable without moving: index on hand, pinky on hand+3. */
const REACH = 3;
/** Widest fretted span accepted at all, as a stretch. */
const STRETCH = 4;

// Kept as one table so Step 5's ablation can zero one term at a time.
const COST = {
  /** Per fret the hand moves between beats. */
  shift: 1,
  /** Any move at all, on top of the distance: two small shifts cost more than staying put. */
  shiftStart: 0.5,
  /** A note at hand+4. */
  stretch: 1,
  /** Per fret of hand position: lower positions first, for beginners. */
  height: 0.1,
  /** Per fretted note: an open string is easier than pressing one. */
  fretted: 0.1,
  /** Per string between consecutive beats' average string. */
  stringJump: 0.2,
  /** Per fret a slide or a hammer-on/pull-off lands away from where it
   *  leaves the hand: a slide carries the hand with the finger, a legato
   *  note can't move it at all. High, not infinite: a tab can still ask for
   *  it (12p5), and the search must find some path. */
  tied: 5,
};

type State = { notes: Position[]; hand: number; cost: number; prev: number };

function positionsFor(pitch: number, tuning: number[], maxFret: number): Position[] {
  return tuning
    .map((open, string) => ({ string, fret: pitch - open }))
    .filter((p) => p.fret >= 0 && p.fret <= maxFret);
}

function frettedFrets(notes: Position[]): number[] {
  return notes.filter((n) => n.fret > 0).map((n) => n.fret);
}

/** Every way to put these pitches on distinct strings within a playable span. */
function assignments(pitches: number[], tuning: number[], maxFret: number): Position[][] {
  const out: Position[][] = [];
  const pick = (i: number, used: Position[]) => {
    if (i === pitches.length) {
      out.push(used);
      return;
    }
    for (const p of positionsFor(pitches[i], tuning, maxFret)) {
      if (used.some((u) => u.string === p.string)) continue;
      const next = [...used, p];
      const frets = frettedFrets(next);
      if (frets.length && Math.max(...frets) - Math.min(...frets) > STRETCH) continue;
      pick(i + 1, next);
    }
  };
  pick(0, []);
  return out;
}

/**
 * Candidate shapes for one beat. Pitches no string can reach (below the
 * lowest open string, above maxFret) are dropped: there's nothing to place.
 * ponytail: when the rest still can't share the neck (two pitches only one
 * string reaches, or more than six notes), inner voices go first, keeping
 * the bass and top line that carry the harmony and melody. Trying every
 * subset would keep more notes if transcription ever produces many of these.
 */
function candidatesFor(pitches: number[], tuning: number[], maxFret: number): Position[][] {
  const notes = [...new Set(pitches)]
    .filter((p) => positionsFor(p, tuning, maxFret).length > 0)
    .sort((a, b) => a - b);
  let found = assignments(notes, tuning, maxFret);
  while (found.length === 0) {
    notes.splice(notes.length >= 3 ? 1 : notes.length - 1, 1);
    found = assignments(notes, tuning, maxFret);
  }
  return found;
}

/** Hand positions that cover every fretted note. Open strings and rests leave the hand free. */
function handPositions(notes: Position[], maxFret: number): number[] {
  const frets = frettedFrets(notes);
  const lo = frets.length ? Math.max(1, Math.max(...frets) - STRETCH) : 1;
  const hi = frets.length ? Math.min(...frets) : maxFret - REACH;
  const hands: number[] = [];
  for (let h = lo; h <= hi; h++) hands.push(h);
  return hands;
}

function ownCost(notes: Position[], hand: number): number {
  const frets = frettedFrets(notes);
  const stretched = frets.some((f) => f > hand + REACH);
  return COST.height * (hand - 1) + COST.fretted * frets.length + (stretched ? COST.stretch : 0);
}

function averageString(notes: Position[]): number {
  return notes.reduce((sum, n) => sum + n.string, 0) / notes.length;
}

function transitionCost(from: State, notes: Position[], hand: number, follow?: number): number {
  const shift = Math.abs(hand - from.hand);
  let cost =
    follow === undefined
      ? COST.shift * shift + (shift > 0 ? COST.shiftStart : 0)
      : COST.tied * Math.abs(hand - (from.hand + follow));
  if (from.notes.length && notes.length) {
    cost += COST.stringJump * Math.abs(averageString(notes) - averageString(from.notes));
  }
  return cost;
}

type Candidate = { notes: Position[]; hands: number[] };

/** The cheapest (notes, hand) per beat, given each beat's candidates.
 *  follow[i]: how far beat i is tied to move the hand from beat i-1 (a
 *  slide's distance, 0 for a hammer-on or pull-off), if it is. */
function cheapestPath(beats: Candidate[][], follow: (number | undefined)[] = []): { notes: Position[]; hand: number }[] {
  const layers: State[][] = [];
  for (const [b, candidates] of beats.entries()) {
    const before = layers.at(-1);
    const layer: State[] = [];
    for (const { notes, hands } of candidates) {
      for (const hand of hands) {
        const own = ownCost(notes, hand);
        let cost = own;
        let prev = -1;
        if (before) {
          cost = Infinity;
          before.forEach((from, i) => {
            const c = from.cost + transitionCost(from, notes, hand, follow[b]) + own;
            if (c < cost) {
              cost = c;
              prev = i;
            }
          });
        }
        layer.push({ notes, hand, cost, prev });
      }
    }
    layers.push(layer);
  }

  if (!layers.length) return [];
  const last = layers[layers.length - 1];
  let i = last.reduce((best, s, j) => (s.cost < last[best].cost ? j : best), 0);
  const result: { notes: Position[]; hand: number }[] = [];
  for (let b = layers.length - 1; b >= 0; b--) {
    result[b] = layers[b][i];
    i = layers[b][i].prev;
  }
  return result;
}

/**
 * One list of MIDI pitches per beat (simultaneous notes together, [] for a
 * rest) in, the cheapest string/fret for each out, aligned beat for beat.
 */
export function assignFingering(beats: number[][], options: FingeringOptions = {}): Position[][] {
  const tuning = options.tuning ?? STANDARD_TUNING;
  const maxFret = options.maxFret ?? DEFAULT_MAX_FRET;
  return cheapestPath(
    beats.map((pitches) =>
      candidatesFor(pitches, tuning, maxFret).map((notes) => ({ notes, hands: handPositions(notes, maxFret) })),
    ),
  ).map((s) => s.notes);
}

/** A note as the tab has it, for assignHands. */
export type HandNote = Position & {
  /** 1-4, written by the source (Guitar Pro, MusicXML): it wins. */
  finger?: number;
  /** Reached from the previous beat's note on this string: by a slide
   *  from that fret (the finger travels, and the hand with it), or by
   *  hammer-on/pull-off (the hand stays). */
  slideFrom?: number;
  legato?: boolean;
};

/** Where the hand sits for one beat, and the finger on each of its notes. */
export type HandBeat = {
  /** Fret under the index finger (the position: 5 = "V"). */
  hand: number;
  /** Aligned with the beat's notes: 0 = open string, 1-4 = index..pinky,
   *  null = out of the hand's reach (see assignHands). */
  fingers: (number | null)[];
};

/**
 * Fingers from the hand position: one finger per fret (index on `hand`,
 * pinky on hand+3, and on hand+4 as a stretch). Notes are taken low fret
 * first, low string first on a tie, and a finger can't sit behind one
 * already placed: three notes on fret 2 (an A chord) take 1-2-3, not 1-1-1.
 * More than four fingers needed means a barre: the index lies across every
 * note on the hand's fret (F). Still more than four, and every fret pressed
 * on several strings is barred by one finger (B: the ring finger across D,
 * G and B).
 */
function fingersFor(notes: Position[], hand: number): number[] {
  const order = notes
    .map((_, i) => i)
    .filter((i) => notes[i].fret > 0)
    .sort((a, b) => notes[a].fret - notes[b].fret || notes[a].string - notes[b].string);
  const place = (barre: "none" | "index" | "all") => {
    const fingers = notes.map(() => 0);
    let prev = 0;
    let prevFret = 0;
    for (const i of order) {
      const { fret } = notes[i];
      const own = Math.min(4, Math.max(1, fret - hand + 1));
      if (barre !== "none" && fret === hand) fingers[i] = 1;
      else if (barre === "all" && fret === prevFret) fingers[i] = prev;
      else fingers[i] = Math.max(own, prev + 1);
      prev = fingers[i];
      prevFret = fret;
    }
    return fingers;
  };
  // ponytail: a shape that needs five fingers even then is clamped to the
  // pinky; real tabs with these (thumb over the neck, tapping) are rare.
  const fits = (fingers: number[]) => Math.max(0, ...fingers) <= 4;
  const best = [place("none"), place("index")].find(fits) ?? place("all");
  return best.map((f) => Math.min(f, 4));
}

/**
 * For a tab, where the notes already sit on the neck: only the hand is
 * left to choose. Same search as assignFingering, with one candidate per
 * beat (the tab's own notes). A chord shape anchors the index on its lowest
 * fret, where a chord chart puts it; single notes may sit anywhere the hand
 * reaches them, so a run like 5-7-8 stays in position V.
 *
 * A beat no hand can span (an octave written 15 over 8 on neighbouring
 * strings: two parts on one staff, or an unmarked tap) isn't forced into one
 * shape. The hand takes the most notes it can reach (the search picks which
 * group, by what comes before and after); the rest get a null finger.
 *
 * A written finger sets the hand (finger 3 on fret 7: index on 5) and is
 * kept as written. A slide keeps its finger (not the pinky), the hand
 * moving with it; a hammer-on or pull-off is played without moving the hand.
 */
export function assignHands(beats: HandNote[][], options: Pick<FingeringOptions, "maxFret"> = {}): HandBeat[] {
  const maxFret = options.maxFret ?? DEFAULT_MAX_FRET;
  const candidate = (notes: HandNote[]): Candidate => {
    const frets = frettedFrets(notes);
    const written = notes.find((n) => n.fret > 0 && n.finger);
    // ponytail: the first written finger decides; a source whose fingers
    // disagree within one beat (two index fingers a fret apart) is ignored.
    if (written) return { notes, hands: [Math.max(1, written.fret - written.finger! + 1)] };
    const hands = frets.length >= 2 ? [Math.min(...frets)] : handPositions(notes, maxFret);
    // The pinky rarely slides: a sliding note goes to index, middle or ring.
    const slid = notes.find((n) => n.slideFrom !== undefined && n.fret > 0);
    const unpinky = slid ? hands.filter((h) => slid.fret - h <= 2) : [];
    return { notes, hands: unpinky.length ? unpinky : hands };
  };
  const follow = beats.map((notes) => {
    const slid = notes.find((n) => n.slideFrom !== undefined && n.slideFrom > 0 && n.fret > 0);
    if (slid) return slid.fret - slid.slideFrom!;
    return notes.some((n) => n.legato) ? 0 : undefined;
  });
  const chosen = cheapestPath(
    beats.map((notes) => {
      const frets = frettedFrets(notes);
      if (!frets.length || Math.max(...frets) - Math.min(...frets) <= STRETCH) return [candidate(notes)];
      const groups = [...new Set(frets)].map((low) => notes.filter((n) => n.fret === 0 || (n.fret >= low && n.fret <= low + STRETCH)));
      const most = Math.max(...groups.map((g) => frettedFrets(g).length));
      return groups.filter((g) => frettedFrets(g).length === most).map(candidate);
    }),
    follow,
  );
  return chosen.map(({ notes, hand }, i) => {
    const fingers = fingersFor(notes, hand);
    return {
      hand,
      fingers: beats[i].map((n) => (notes.includes(n) ? (n.fret > 0 && n.finger) || fingers[notes.indexOf(n)] : null)),
    };
  });
}
