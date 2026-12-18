/* ─────────────────────────────────────────────────────────────
 *  SHORTS DECK — RANDOM ORDER WITHOUT REPEATS
 * ─────────────────────────────────────────────────────────────
 *  Pure functions, no imports, so they run unchanged under the headless
 *  tests in tests/shortsDeck.test.ts (plain `node --test`, no bundler).
 *
 *  The model is a deck of cards: every eligible video is dealt exactly once
 *  per cycle, in a fresh random order, before any of them comes round again.
 *  When the deck runs out a new one is shuffled — and the videos played most
 *  recently are moved to the back of it, so a cycle boundary cannot bounce
 *  the last few straight back on screen.
 *
 *  Nothing here is persisted. The deck and the recent list live only in
 *  memory: what someone watched, and in what order, is private viewing state
 *  and has no business on disk.
 * ───────────────────────────────────────────────────────────── */

type RandomInt = (maxExclusive: number) => number;

/**
 * Uniform integer in [0, maxExclusive).
 *
 * crypto.getRandomValues where it exists (it does in every browser this app
 * runs in), with rejection sampling: `x % n` on its own favours the low
 * values whenever n does not divide 2³². Math.random is only the fallback.
 */
export const randomInt: RandomInt = (maxExclusive) => {
  if (maxExclusive <= 1) return 0;
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) {
    const range = 0x1_0000_0000;
    const limit = range - (range % maxExclusive);
    const buf = new Uint32Array(1);
    do c.getRandomValues(buf);
    while (buf[0] >= limit);
    return buf[0] % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
};

/** Fisher–Yates on a copy: every permutation equally likely. */
export function shuffle<T>(items: readonly T[], rand: RandomInt = randomInt): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * How many recent plays a new deck keeps away from its front.
 *
 * At most half the pool: in a five-video folder, holding back thirty would
 * leave nothing to deal, and holding back all but one would turn "random"
 * into a fixed rotation.
 */
export function recentWindow(poolSize: number, limit: number): number {
  return Math.max(0, Math.min(limit, Math.floor(poolSize / 2)));
}

/**
 * A fresh deck over `pool`.
 *
 * Shuffled uniformly, then the ids in `recent` (most recent last) that fall
 * inside the window are moved to the back, keeping their shuffled order.
 * Everything else stays uniformly random. With the window at most half the
 * pool, a recently played video cannot reappear within `window` plays of
 * its last showing.
 */
export function buildDeck(
  pool: readonly string[],
  recent: readonly string[],
  recentLimit: number,
  rand: RandomInt = randomInt,
): string[] {
  const unique = [...new Set(pool)];
  const deck = shuffle(unique, rand);
  const window = recentWindow(unique.length, recentLimit);
  if (window === 0) return deck;
  const held = new Set(recent.slice(-window));
  const fresh: string[] = [];
  const back: string[] = [];
  for (const id of deck) (held.has(id) ? back : fresh).push(id);
  return fresh.concat(back);
}

export interface Deal {
  /** The id to play, or null when nothing eligible is left anywhere. */
  next: string | null;
  /** The deck after dealing (possibly a freshly built one). */
  deck: string[];
}

/**
 * Takes the next video off the deck.
 *
 * - Ids that stopped being eligible since the deck was dealt — vaulted,
 *   deleted, or outside the folders — are dropped here, at pop time. A deck
 *   is built once and then outlives changes to the library and the vault,
 *   so checking only at build time would let a just-locked video through.
 * - An empty deck is rebuilt from the current pool.
 * - Never returns `playing` while anything else is eligible.
 */
export function deal(
  deck: readonly string[],
  pool: readonly string[],
  playing: string | null,
  recent: readonly string[],
  recentLimit: number,
  rand: RandomInt = randomInt,
): Deal {
  const eligible = new Set(pool);
  let live = deck.filter((id) => eligible.has(id));
  if (live.length === 0) live = buildDeck(pool, recent, recentLimit, rand);
  if (live.length === 0) return { next: null, deck: [] };

  let idx = live.findIndex((id) => id !== playing);
  if (idx === -1) {
    /* Everything left in this deck is the current video. Deal a new deck
       rather than repeat it — unless the pool really is just that one. */
    const fresh = buildDeck(pool, recent, recentLimit, rand);
    idx = fresh.findIndex((id) => id !== playing);
    if (idx === -1) return { next: fresh[0] ?? null, deck: fresh.slice(1) };
    live = fresh;
  }
  const next = live[idx];
  return { next, deck: live.slice(0, idx).concat(live.slice(idx + 1)) };
}
