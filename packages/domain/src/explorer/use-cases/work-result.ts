import type { GenerationError } from '../errors.js';

/** What became of one look for due work. */
export type WorkResult = (
  | { result: 'idle' | 'done' | 'daily-limit' }
  /** With `unavailable` the work stays due. */
  | { result: 'failed'; error: GenerationError }
) & {
  /** Other work was passed over, because the daily limit is reached. */
  isLimitReached?: boolean;
};
