// Fixed-point positions and whole-number angles (canon section 2), so the same seed gives the same world on every machine.
// Nothing here calls Math.sin, Math.cos or Math.atan2: their last digits can differ between JavaScript engines.

/** Fixed-point units per tile. */
export const UNIT = 256;
export const UNIT_SHIFT = 8;
/** Headings in a full turn. Heading 0 points along +x, 256 along +y. */
export const TURN = 1024;
/** Sine and cosine are stored times this. */
export const TRIG_ONE = 4096;
export const TRIG_SHIFT = 12;

const HALF_PI = 1.5707963267948966;

/** Sine by its Taylor series, using only + - * /, which are exact to the last bit everywhere. Accurate for 0 to a quarter turn. */
function sineSeries(x: number): number {
  const x2 = x * x;
  return (
    x *
    (1 -
      (x2 / 6) *
        (1 - (x2 / 20) * (1 - (x2 / 42) * (1 - (x2 / 72) * (1 - (x2 / 110) * (1 - (x2 / 156) * (1 - x2 / 210)))))))
  );
}

function buildSine(): Int16Array {
  const table = new Int16Array(TURN);
  const quarter = TURN / 4;
  for (let i = 0; i <= quarter; i++) {
    const v = Math.round(sineSeries((i * HALF_PI) / quarter) * TRIG_ONE);
    table[i] = v;
    table[TURN / 2 - i] = v;
    if (i > 0) {
      table[TURN / 2 + i] = -v;
      table[(TURN - i) % TURN] = -v;
    }
  }
  return table;
}

const SINE = buildSine();

/** Sine of a heading, times TRIG_ONE. */
export function sinT(heading: number): number {
  return SINE[heading & (TURN - 1)] ?? 0;
}

/** Cosine of a heading, times TRIG_ONE. */
export function cosT(heading: number): number {
  return SINE[(heading + TURN / 4) & (TURN - 1)] ?? 0;
}

/** For a slope of i/256 (0 to 1), the heading 0 to 128 whose tangent is closest, found by search over the sine table. */
function buildArctan(): Uint8Array {
  const table = new Uint8Array(257);
  let a = 0;
  for (let i = 0; i <= 256; i++) {
    // Move up while the next heading is at least as close: |sin(a) * 256 - i * cos(a)| is the error.
    while (a < 128 && Math.abs(sinT(a + 1) * 256 - i * cosT(a + 1)) <= Math.abs(sinT(a) * 256 - i * cosT(a))) a++;
    table[i] = a;
  }
  return table;
}

const ARCTAN = buildArctan();

/** The heading (0 to 1,023) of the vector (dx, dy). (0, 0) gives 0. */
export function headingOf(dx: number, dy: number): number {
  if (dx === 0 && dy === 0) return 0;
  const ax = dx < 0 ? -dx : dx;
  const ay = dy < 0 ? -dy : dy;
  const steep = ay > ax;
  const slope = steep ? Math.floor((ax * 256) / ay) : Math.floor((ay * 256) / ax);
  let a = ARCTAN[slope] ?? 0;
  if (steep) a = 256 - a;
  if (dx < 0) a = 512 - a;
  if (dy < 0) a = TURN - a;
  return a & (TURN - 1);
}

/** Whole-number distance between two fixed-point positions. Math.sqrt is exact to the last bit on every machine. */
export function distance(dx: number, dy: number): number {
  return Math.floor(Math.sqrt(dx * dx + dy * dy));
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : Math.min(v, hi);
}
