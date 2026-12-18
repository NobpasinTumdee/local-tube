/*
 * Headless checks for the Shorts deck. No bundler, no test framework:
 *   npm test   (node --experimental-strip-types --test tests/)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDeck, deal, recentWindow, shuffle, randomInt } from '../src/utils/shortsDeck.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `Movies/clip-${i}.mp4`);

/** Plays `count` items through `deal`, threading state the way the store does. */
function play(pool: string[], count: number, limit = 30) {
  let deck: string[] = [];
  let playing: string | null = null;
  const history: string[] = [];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const recent = playing ? [...history, playing] : history;
    const r = deal(deck, pool, playing, recent, limit);
    assert.ok(r.next);
    if (playing) history.push(playing);
    if (history.length > limit) history.shift();
    deck = r.deck;
    playing = r.next;
    out.push(r.next);
  }
  return out;
}

test('randomInt stays in range and hits every value', () => {
  const seen = new Set<number>();
  for (let i = 0; i < 5000; i++) {
    const v = randomInt(7);
    assert.ok(Number.isInteger(v) && v >= 0 && v < 7);
    seen.add(v);
  }
  assert.equal(seen.size, 7);
});

test('shuffle is a permutation and roughly uniform', () => {
  const items = ['a', 'b', 'c'];
  const counts = new Map<string, number>();
  const N = 60000;
  for (let i = 0; i < N; i++) {
    const p = shuffle(items);
    assert.deepEqual([...p].sort(), items);
    counts.set(p.join(''), (counts.get(p.join('')) ?? 0) + 1);
  }
  assert.equal(counts.size, 6);
  for (const c of counts.values()) assert.ok(Math.abs(c - N / 6) < N / 6 * 0.1, `skewed: ${[...counts]}`);
});

test('full-pool coverage: one cycle deals every eligible video exactly once', () => {
  const pool = ids(250); // well past any old slice cap
  const dealt = play(pool, pool.length);
  assert.equal(new Set(dealt).size, pool.length);
});

test('order is not fixed across resets / re-opens', () => {
  const pool = ids(40);
  const firsts = new Set<string>();
  const orders = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const order = play(pool, 10); // fresh state each time = a re-opened feed
    firsts.add(order[0]);
    orders.add(order.join(','));
  }
  assert.equal(orders.size, 50, 'two re-opens produced the same order');
  assert.ok(firsts.size > 15, `only ${firsts.size} distinct openers in 50 re-opens`);
});

test('no immediate consecutive repeats, including across deck boundaries', () => {
  for (const n of [2, 3, 5, 12]) {
    const order = play(ids(n), n * 20);
    for (let i = 1; i < order.length; i++) assert.notEqual(order[i], order[i - 1], `repeat at ${i} with pool ${n}`);
  }
});

test('recent plays stay off the front of the next deck', () => {
  const pool = ids(20);
  const limit = 30;
  const w = recentWindow(pool.length, limit); // 10
  const order = play(pool, 400, limit);
  for (let i = 0; i < order.length; i++) {
    const back = order.slice(Math.max(0, i - w), i);
    assert.ok(!back.includes(order[i]), `${order[i]} returned within ${w} plays at ${i}`);
  }
});

test('vault exclusion: hidden ids never dealt, even from a deck dealt before locking', () => {
  const all = ids(30);
  const hidden = new Set(all.slice(0, 10));
  const visible = all.filter((id) => !hidden.has(id));

  /* Deck built while unlocked, then the vault locks: pool shrinks. */
  let deck = buildDeck(all, [], 30);
  let playing: string | null = null;
  for (let i = 0; i < 60; i++) {
    const r = deal(deck, visible, playing, [], 30);
    assert.ok(r.next && !hidden.has(r.next), `leaked ${r.next}`);
    assert.ok(r.deck.every((id) => !hidden.has(id)));
    deck = r.deck;
    playing = r.next;
  }
});

test('empty pool deals nothing; single-item pool replays rather than dead-ending', () => {
  assert.deepEqual(deal([], [], null, [], 30), { next: null, deck: [] });
  const one = ['Movies/only.mp4'];
  assert.equal(deal([], one, null, [], 30).next, one[0]);
  assert.equal(deal([], one, one[0], one, 30).next, one[0]);
});

test('duplicate ids in the pool do not produce duplicate deals', () => {
  const deck = buildDeck(['a', 'a', 'b', 'c'], [], 30);
  assert.deepEqual([...deck].sort(), ['a', 'b', 'c']);
});
