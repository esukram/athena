import type { Chapter, Lecture, Question } from './types.js';

/** What a repository needs to create a `T`. Without an id, it makes one. */
export type New<T extends { id: string }> = Omit<T, 'id'> & { id?: string };

/**
 * Repository ports for the curriculum context — aggregate persistence only.
 * Denormalised/cross-aggregate reads (overviews, search, counts) live in the
 * query ports in `read-models.ts`. These contracts carry no
 * persistence-technology types so the dependency direction stays
 * presentation → domain ← infrastructure.
 */

export interface LectureRepository {
  getById: (id: string) => Lecture | undefined;
  getAll: () => Lecture[];
  // `order` is assigned by the repository (append at the end).
  create: (lecture: Omit<Lecture, 'id' | 'order'>) => Lecture;
  // Accepts a partial patch, consistent with the chapter and question
  // repositories, rather than requiring a full replacement object.
  update: (
    id: string,
    lecture: Partial<Omit<Lecture, 'id'>>,
  ) => Lecture | undefined;
  delete: (id: string) => boolean;
}

export interface ChapterRepository {
  getById: (id: string) => Chapter | undefined;
  getByLectureId: (lectureId: string) => Chapter[];
  create: (chapter: New<Chapter>) => Chapter;
  update: (
    id: string,
    chapter: Partial<Omit<Chapter, 'id'>>,
  ) => Chapter | undefined;
  delete: (id: string) => boolean;
}

export interface QuestionRepository {
  getById: (id: string) => Question | undefined;
  getByChapterId: (chapterId: string) => Question[];
  getFirstByChapterId: (chapterId: string) => Question | undefined;
  create: (question: New<Question>) => Question;
  update: (
    id: string,
    question: Partial<Omit<Question, 'id'>>,
  ) => Question | undefined;
  delete: (id: string) => boolean;
}

/** Told, within the same unit of work, that a Chapter's exam content changed. */
export interface ChapterContentListener {
  contentChanged: (chapterId: string) => void;
}
