import { ConflictError } from '../shared/errors.js';

/** The Questions changed after the author last saw them. */
export class LessonOutdatedError extends ConflictError {
  constructor(public readonly chapterId: string) {
    super(`The questions of this chapter have changed: ${chapterId}`);
  }
}
