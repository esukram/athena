import type { Question } from '../curriculum/types.js';
import type { DraftedText, ExplorerLesson, LessonDraft } from './types.js';

export interface ExplorerLessonRepository {
  getByChapterId: (chapterId: string) => ExplorerLesson | undefined;
  /** Titles by Chapter id, for the Chapters of a Lecture that have a lesson. */
  getTitlesByLectureId: (lectureId: string) => Record<string, string>;
  save: (lesson: ExplorerLesson) => void;
  delete: (chapterId: string) => boolean;
}

export interface LessonDraftRepository {
  getByChapterId: (chapterId: string) => LessonDraft | undefined;
  /** In the order of the Chapters. */
  getByLectureId: (lectureId: string) => LessonDraft[];
  /** The draft that has been due the longest at `now`. */
  getNextDue: (now: number) => LessonDraft | undefined;
  save: (draft: LessonDraft) => void;
  delete: (chapterId: string) => boolean;
}

/** Counts paid calls per day, so that a mistake cannot become expensive. */
export interface GenerationBudget {
  /** Takes one call from today's budget; false if it is used up. */
  take: (kind: 'text') => boolean;
  /** Gives a call back that the provider turned down without charging it. */
  giveBack: (kind: 'text') => void;
}

/** Writes a draft from the Questions alone. Throws `GenerationError`. */
export interface LessonDrafter {
  draft: (questions: readonly Question[]) => Promise<DraftedText>;
}
