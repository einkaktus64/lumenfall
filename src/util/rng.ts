/** Deterministic seeded PRNG (mulberry32). Used for the daily challenge and bots. */
export class RNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(lo: number, hi: number): number {
    return lo + this.next() * (hi - lo);
  }

  /** Integer in [lo, hi]. */
  int(lo: number, hi: number): number {
    return Math.floor(this.range(lo, hi + 1));
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)] as T;
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Fisher–Yates shuffle in place. */
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      const tmp = arr[i] as T;
      arr[i] = arr[j] as T;
      arr[j] = tmp;
    }
    return arr;
  }
}

/** FNV-1a string hash to a 32-bit seed. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** YYYY-MM-DD for the current local date. */
export function todayKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Stable seed for today's daily challenge. */
export function dailySeed(): number {
  return hashString(`lumenfall-daily-${todayKey()}`);
}

/** Short, human-friendly room code (e.g. "KQF-7ZT"). */
export function makeRoomCode(rng: RNG = new RNG((Date.now() % 0xffffffff) >>> 0)): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let a = '';
  let b = '';
  for (let i = 0; i < 3; i++) a += chars.charAt(rng.int(0, chars.length - 1));
  for (let i = 0; i < 3; i++) b += chars.charAt(rng.int(0, chars.length - 1));
  return `${a}-${b}`;
}