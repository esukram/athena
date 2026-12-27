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
  PictureProposalRepository,
} from '../ports.js';
import { sourceTextOf } from '../source-text.js';
import type { ExplorerLesson } from '../types.js';
import { newProposal } from './pictures.js';

export interface SaveLessonDeps {
  chapterRepository: ChapterRepository;
  questionRepository: QuestionRepository;
  lessonRepository: ExplorerLessonRepository;
  draftRepository: LessonDraftRepository;
  proposalRepository: PictureProposalRepository;
  unitOfWork: UnitOfWork;
}

/**
 * Accepts a lesson, which settles a draft for it and starts the way to a
 * picture if the Chapter has none. `sourceText` is what the author had on screen; if the
 * Questions changed meanwhile, nothing is saved.
 */
export function saveLesson(
  {
    chapterRepository,
    questionRepository,
    lessonRepository,
    draftRepository,
    proposalRepository,
    unitOfWork,
  }: SaveLessonDeps,
  { now, ...lesson }: Omit<ExplorerLesson, 'illustrationId'> & { now: number },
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
    const illustrationId =
      lessonRepository.getByChapterId(chapterId)?.illustrationId ?? null;
    lessonRepository.save({ ...lesson, illustrationId });
    draftRepository.delete(chapterId);
    // Accepting a text again must not buy another picture.
    if (!illustrationId && !proposalRepository.getByChapterId(chapterId)) {
      proposalRepository.save(newProposal(chapterId, now));
    }
  });
}
