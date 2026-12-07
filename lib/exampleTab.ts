// Relative imports only: exercised directly by `node --test` (see lib/parseTab.ts).
import { parseTab } from "./parseTab.ts";
import type { Tab } from "./tab.ts";

/**
 * The example behind /tablatura's "Ver un ejemplo": an original exercise
 * (composed for PlainChord, no song), per the no-hosting rule. Am and C
 * arpeggios, then an A-minor pentatonic run that touches a hammer-on, a
 * pull-off, a slide, a full bend and vibrato, ending on an open Am. Plain
 * text on purpose: loading it also fills the box, so it shows what to paste.
 */
export const EXAMPLE_TAB = [
  "e|-------------0-----------|-------------0-----------|---------------------------|-----------------------|-0--|",
  "B|----------1-----1--------|----------1-----1--------|--------------5--8--p5-----|-5--/8-----------------|-1--|",
  "G|-------2-----------2-----|-------0-----------0-----|-------5--h7------------7--|--------7b9--5---------|-2--|",
  "D|----2-----------------2--|----2-----------------2--|-5--7----------------------|----------------7------|-2--|",
  "A|-0-----------------------|-3-----------------------|---------------------------|-----------------------|-0--|",
  "E|-------------------------|-------------------------|---------------------------|-------------------5~--|----|",
].join("\n");

export const EXAMPLE_TEMPO = 80;

// Plain text carries no rhythm, so the example's lives here: quarter notes
// per beat, in order. Eighth-note arpeggios and run, then the bend held for
// a quarter, the low A ringing with vibrato, and the Am for a whole bar.
const EIGHTHS = Array(8).fill(0.5);
const RHYTHM = [...EIGHTHS, ...EIGHTHS, ...EIGHTHS, 0.5, 0.5, 1, 0.5, 0.5, 1, 4];

/** The parsed example with its tempo, 4/4 and rhythm, titled for the header. */
export function buildExampleTab(title: string): Tab {
  const result = parseTab(EXAMPLE_TAB);
  if (!result.ok) throw new Error("the example tab must parse");
  return {
    ...result.tab,
    title,
    tempo: EXAMPLE_TEMPO,
    timeSignature: { numerator: 4, denominator: 4 },
    beats: result.tab.beats.map((beat, i) => ({ ...beat, duration: RHYTHM[i] })),
  };
}
