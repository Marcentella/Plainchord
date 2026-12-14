/**
 * The original exercise that used to sit behind /tablatura's "Ver un
 * ejemplo", now the "recorrido" entry in lib/exercises.ts: composed for
 * PlainChord (no song), per the no-hosting rule. Am and C arpeggios, then an
 * A-minor pentatonic run that touches a hammer-on, a pull-off, a slide, a
 * full bend and vibrato, ending on an open Am. Hand-written text, kept as is.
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
export const EXAMPLE_RHYTHM = [...EIGHTHS, ...EIGHTHS, ...EIGHTHS, 0.5, 0.5, 1, 0.5, 0.5, 1, 4];
