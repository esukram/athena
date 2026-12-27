import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../shared/errors.js';
import type { GenerationFailure } from './types.js';

/** The Questions changed after the author last saw them. */
export class LessonOutdatedError extends ConflictError {
  constructor(public readonly chapterId: string) {
    super(`The questions of this chapter have changed: ${chapterId}`);
  }
}

/** Without an answer on any card there is nothing to draft from. */
export class NothingToDraftError extends ValidationError {
  constructor(public readonly chapterId: string) {
    super(`The chapter has no answered question: ${chapterId}`);
  }
}

/** The Chapter has no accepted lesson that could carry a picture. */
export class LessonNotFoundError extends NotFoundError {
  constructor(public readonly chapterId: string) {
    super(`Lesson not found: ${chapterId}`);
  }
}

/** The picture is not, or no longer, the one of this Chapter. */
export class PictureNotFoundError extends NotFoundError {
  constructor(public readonly illustrationId: string) {
    super(`Picture not found: ${illustrationId}`);
  }
}

/** The AI delivered nothing. Thrown by the generation ports. */
export class GenerationError extends Error {
  constructor(
    public readonly reason: GenerationFailure,
    /** How long the provider asks to wait. */
    public readonly retryAfterMs?: number,
    options?: ErrorOptions,
  ) {
    super(`Generation ${reason}`, options);
    this.name = 'GenerationError';
  }
}
