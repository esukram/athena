import type { TrainableChapter, TrainingMode } from './types.js';

/**
 * Fisher–Yates shuffle returning a new array. `random` is injectable so the
 * shuffle is deterministic under test; it defaults to `Math.random`.
 */
export function shuffle<T>(
  items: readonly T[],
  random: () => number = Math.random,
): T[] {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Produces the chapter order for a session: shuffled for `randomized`,
 * their natural `order` for `regular`.
 */
export function orderChaptersForTraining<T extends TrainableChapter>(
  chapters: readonly T[],
  mode: TrainingMode,
  random: () => number = Math.random,
): T[] {
  return mode === 'randomized'
    ? shuffle(chapters, random)
    : [...chapters].sort((a, b) => a.order - b.order);
}

/**
 * Seeded pseudo-random generator (mulberry32) returning values in [0, 1).
 * The same seed always yields the same sequence, so a shuffle fed by it is
 * reproducible from the seed alone. Not suitable for anything security-related.
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
