/**
 * Jump gate: the hand model sometimes puts a hand somewhere else for a frame
 * or two (a teleport) and then puts it back. The One Euro filter can't tell
 * that from a real move: the jump is fast, so its cutoff opens and the dots
 * fly off and back. The gate holds the last accepted hand while a jump is
 * new, and accepts it only once JUMP_FRAMES frames in a row agree on where
 * the hand went (a real move does; a teleport returns or keeps jumping).
 *
 * Distances are in pixels, relative to the hand's own size (wrist to middle
 * knuckle), so the gate means the same near and far from the camera.
 */

type Point = { x: number; y: number };

/** A jump is a mean landmark move above this share of the hand's size in one frame. */
export const JUMP_SIZE = 0.6;
/** Frames in a row a jump has to hold to be accepted (~130 ms at 30 fps). */
export const JUMP_FRAMES = 4;

const WRIST = 0;
const MIDDLE_KNUCKLE = 9;

export class JumpGate<T extends Point> {
  private held: T[] | null = null;
  private candidate: T[] | null = null;
  private count = 0;

  /** `points` normalized 0-1; `width`/`height` turn them into pixels. Returns the points to use. */
  gate(points: T[], width: number, height: number): T[] {
    const held = this.held;
    if (!held) return (this.held = points);
    const dist = (a: T[], b: T[]) => {
      let sum = 0;
      for (let i = 0; i < a.length; i++) sum += Math.hypot((a[i].x - b[i].x) * width, (a[i].y - b[i].y) * height);
      return sum / a.length;
    };
    const size = Math.hypot((held[WRIST].x - held[MIDDLE_KNUCKLE].x) * width, (held[WRIST].y - held[MIDDLE_KNUCKLE].y) * height);
    const limit = JUMP_SIZE * size;
    if (dist(points, held) <= limit) {
      this.candidate = null;
      this.count = 0;
      return (this.held = points);
    }
    // A jump: it counts toward acceptance only while each frame agrees with the last.
    this.count = this.candidate && dist(points, this.candidate) <= limit ? this.count + 1 : 1;
    this.candidate = points;
    if (this.count < JUMP_FRAMES) return held;
    this.candidate = null;
    this.count = 0;
    return (this.held = points);
  }

  reset() {
    this.held = null;
    this.candidate = null;
    this.count = 0;
  }
}
