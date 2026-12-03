/**
 * Fractional ordering keys — a port of the backend's `utils/positions.py`.
 *
 * A key is a base-62 string read as a fraction in [0, 1). Keys compare with
 * plain code-unit comparison (`<`, never `localeCompare`), which matches the
 * database's "C" collation. Keys never end in "0".
 */
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;
const ZERO = DIGITS[0]!;
const INDEX = new Map([...DIGITS].map((c, i) => [c, i]));

const idx = (c: string) => INDEX.get(c)!;

export function isValidKey(key: string): boolean {
  return key.length > 0 && [...key].every((c) => INDEX.has(c)) && !key.endsWith(ZERO);
}

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while (n < b.length && (n < a.length ? a[n] : ZERO) === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? idx(a[0]!) : 0;
  const db = b !== null ? idx(b[0]!) : BASE;
  if (db - da > 1) return DIGITS[Math.floor((da + db + 1) / 2)]!;
  if (b !== null && b.length > 1) return b[0]!;
  return DIGITS[da]! + midpoint(a.slice(1), null);
}

function increment(a: string): string {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== DIGITS[BASE - 1]) return a.slice(0, i) + DIGITS[idx(a[i]!) + 1];
  }
  return a + DIGITS[1];
}

function decrement(b: string): string {
  for (let i = 0; i < b.length; i++) {
    const d = idx(b[i]!);
    if (d > 1) return b.slice(0, i) + DIGITS[d - 1];
    if (d === 1) return b.slice(0, i) + ZERO + DIGITS[BASE - 1];
  }
  throw new Error(`No key below ${b}`);
}

/** A key strictly between `a` and `b` (null = open end). */
export function between(a: string | null | undefined, b: string | null | undefined): string {
  const lo = a ?? null;
  const hi = b ?? null;
  if (lo !== null && !isValidKey(lo)) throw new Error(`Invalid position key ${lo}`);
  if (hi !== null && !isValidKey(hi)) throw new Error(`Invalid position key ${hi}`);
  if (lo === null && hi === null) return DIGITS[Math.floor(BASE / 2)]!;
  if (hi === null) return increment(lo!);
  if (lo === null) return decrement(hi);
  if (lo >= hi) throw new Error(`Expected a < b, got ${lo} >= ${hi}`);
  return midpoint(lo, hi);
}

/** Compare position keys (then ids, like the backend's `ORDER BY position, id`). */
export function comparePositions(a: { position: string; id: string }, b: { position: string; id: string }): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
