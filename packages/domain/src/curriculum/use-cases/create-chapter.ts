import { nextOrder } from '../chapter-ordering.js';
import { LectureNotFoundError } from '../errors.js';
import type { ChapterRepository, LectureRepository, New } from '../ports.js';
import type { Chapter, Question } from '../types.js';
import type { QuestionUseCaseDeps } from './question-use-cases.js';

export interface CreateChapterDeps extends QuestionUseCaseDeps {
  lectureRepository: LectureRepository;
  chapterRepository: ChapterRepository;
}

/**
 * Creates a Chapter with its first Questions, all or nothing, as the last one of
 * its Lecture. A repeated id is a retry whose first request did arrive: it
 * returns the Chapter and its Questions as stored and changes nothing.
 *
 * @throws {LectureNotFoundError} if the Lecture does not exist.
 */
export function createChapter(
  {
    lectureRepository,
    chapterRepository,
    questionRepository,
    contentListener,
    unitOfWork,
  }: CreateChapterDeps,
  {
    questions,
    ...chapter
  }: Omit<New<Chapter>, 'order'> & {
    questions: Omit<New<Question>, 'chapterId'>[];
  },
): Chapter & { questions: Question[] } {
  return unitOfWork.run(() => {
    const existing = chapter.id && chapterRepository.getById(chapter.id);
    if (existing) {
      return {
        ...existing,
        questions: questionRepository.getByChapterId(existing.id),
      };
    }
    if (!lectureRepository.getById(chapter.lectureId)) {
      throw new LectureNotFoundError(chapter.lectureId);
    }
    const order = nextOrder(
      chapterRepository.getByLectureId(chapter.lectureId),
    );
    const created = chapterRepository.create({ ...chapter, order });
    const chapterId = created.id;
    const stored = questions.map((question) =>
      questionRepository.create({ ...question, chapterId }),
    );
    if (stored.length > 0) contentListener.contentChanged(chapterId);
    return { ...created, questions: stored };
  });
}
