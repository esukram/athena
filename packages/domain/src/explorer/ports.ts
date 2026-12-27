import type { ExplorerLesson } from './types.js';

export interface ExplorerLessonRepository {
  getByChapterId: (chapterId: string) => ExplorerLesson | undefined;
  /** Titles by Chapter id, for the Chapters of a Lecture that have a lesson. */
  getTitlesByLectureId: (lectureId: string) => Record<string, string>;
  save: (lesson: ExplorerLesson) => void;
  delete: (chapterId: string) => boolean;
}
