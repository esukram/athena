import type { GenerationError } from '../errors.js';

/** What became of one look for due work. */
export type WorkResult =
  | { result: 'idle' | 'done' | 'daily-limit' }
  /** With `unavailable` the work stays due. */
  | { result: 'failed'; error: GenerationError };
