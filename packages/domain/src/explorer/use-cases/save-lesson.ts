import { ChapterNotFoundError } from '../../curriculum/errors.js';
import type {
  ChapterRepository,
  QuestionRepository,
} from '../../curriculum/ports.js';
import type { UnitOfWork } from '../../shared/unit-of-work.js';
import { LessonOutdatedError } from '../errors.js';
import type {
  ExplorerLessonRepository,
  LessonDraftRepository,
} from '../ports.js';
import { sourceTextOf } from '../source-text.js';
import type { ExplorerLesson } from '../types.js';

export interface SaveLessonDeps {
  chapterRepository: ChapterRepository;
  questionRepository: QuestionRepository;
  lessonRepository: ExplorerLessonRepository;
  draftRepository: LessonDraftRepository;
  unitOfWork: UnitOfWork;
}

/**
 * Accepts a lesson, which settles a draft for it. `sourceText` is what the author had on screen; if the
 * Questions changed meanwhile, nothing is saved.
 */
export function saveLesson(
  {
    chapterRepository,
    questionRepository,
    lessonRepository,
    draftRepository,
    unitOfWork,
  }: SaveLessonDeps,
  lesson: ExplorerLesson,
): void {
  unitOfWork.run(() => {
    const { chapterId, sourceText } = lesson;
    if (!chapterRepository.getById(chapterId)) {
      throw new ChapterNotFoundError(chapterId);
    }
    if (
      sourceTextOf(questionRepository.getByChapterId(chapterId)) !== sourceText
    ) {
      throw new LessonOutdatedError(chapterId);
    }
    lessonRepository.save(lesson);
    draftRepository.delete(chapterId);
  });
}
