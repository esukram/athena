import type { UnitOfWork } from '../../shared/unit-of-work.js';
import { nextOrder } from '../chapter-ordering.js';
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

type QuestionText = Pick<Question, 'question' | 'answer'>;

/** Somebody else has written `stored` since the caller has read or sent `known`. */
const isNewer = (stored: QuestionText, known: QuestionText[] | undefined) =>
  known?.every(
    ({ question, answer }) =>
      question !== stored.question || answer !== stored.answer,
  ) ?? false;

/**
 * Creates a Question. If another one of the Chapter already has its position, it
 * becomes the last one. A repeated id is a retry whose first request did arrive:
 * it returns the Question as stored and changes nothing.
 */
export function createQuestion(
  { questionRepository, contentListener, unitOfWork }: QuestionUseCaseDeps,
  question: New<Question>,
): Question {
  return unitOfWork.run(() => {
    const existing = question.id && questionRepository.getById(question.id);
    if (existing) return existing;
    const others = questionRepository.getByChapterId(question.chapterId);
    const isTaken = others.some(({ order }) => order === question.order);
    const created = questionRepository.create({
      ...question,
      order: isTaken ? nextOrder(others) : question.order,
    });
    contentListener.contentChanged(created.chapterId);
    return created;
  });
}

/**
 * Only a different text is a change of content. Annotating a Question in
 * training and reordering come through here as well.
 *
 * Returns the Question as stored. With `replaces`, nothing is changed if its
 * text is not one of these: somebody else has written a newer one.
 */
export function updateQuestion(
  { questionRepository, contentListener, unitOfWork }: QuestionUseCaseDeps,
  {
    id,
    replaces,
    ...changes
  }: {
    id: string;
    replaces?: QuestionText[];
  } & Partial<Omit<Question, 'id'>>,
): Question | undefined {
  return unitOfWork.run(() => {
    const before = questionRepository.getById(id);
    if (before && isNewer(before, replaces)) return before;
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

/**
 * With `replaces`, a Question whose text is not one of these stays, and is
 * returned: somebody else has written a newer one. Returns nothing once the
 * Question is gone.
 */
export function deleteQuestion(
  { questionRepository, contentListener, unitOfWork }: QuestionUseCaseDeps,
  { id, replaces }: { id: string; replaces?: QuestionText[] },
): Question | undefined {
  return unitOfWork.run(() => {
    const question = questionRepository.getById(id);
    if (!question) return undefined;
    if (isNewer(question, replaces)) return question;
    questionRepository.delete(id);
    contentListener.contentChanged(question.chapterId);
    return undefined;
  });
}
