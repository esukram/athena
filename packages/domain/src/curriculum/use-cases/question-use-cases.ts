import type { UnitOfWork } from '../../shared/unit-of-work.js';
import type {
  ChapterContentListener,
  New,
  QuestionRepository,
} from '../ports.js';
import type { Question } from '../types.js';

export interface QuestionUseCaseDeps {
  questionRepository: QuestionRepository;
  contentListener: ChapterContentListener;
  unitOfWork: UnitOfWork;
}

/**
 * Creates a Question. A repeated id is a retry whose first request did arrive:
 * it returns the Question as stored and changes nothing.
 */
export function createQuestion(
  { questionRepository, contentListener, unitOfWork }: QuestionUseCaseDeps,
  question: New<Question>,
): Question {
  return unitOfWork.run(() => {
    const existing = question.id && questionRepository.getById(question.id);
    if (existing) return existing;
    const created = questionRepository.create(question);
    contentListener.contentChanged(created.chapterId);
    return created;
  });
}

/**
 * Only a different text is a change of content. Annotating a Question in
 * training and reordering come through here as well.
 */
export function updateQuestion(
  { questionRepository, contentListener, unitOfWork }: QuestionUseCaseDeps,
  { id, ...changes }: { id: string } & Partial<Omit<Question, 'id'>>,
): Question | undefined {
  return unitOfWork.run(() => {
    const before = questionRepository.getById(id);
    const after = questionRepository.update(id, changes);
    if (
      before &&
      after &&
      (before.question.trim() !== after.question.trim() ||
        before.answer.trim() !== after.answer.trim())
    ) {
      contentListener.contentChanged(after.chapterId);
    }
    return after;
  });
}

export function deleteQuestion(
  { questionRepository, contentListener, unitOfWork }: QuestionUseCaseDeps,
  { id }: { id: string },
): boolean {
  return unitOfWork.run(() => {
    const question = questionRepository.getById(id);
    const deleted = questionRepository.delete(id);
    if (question && deleted) contentListener.contentChanged(question.chapterId);
    return deleted;
  });
}
