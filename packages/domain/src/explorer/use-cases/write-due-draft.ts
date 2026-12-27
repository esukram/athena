import type { QuestionRepository } from '../../curriculum/ports.js';
import type { UnitOfWork } from '../../shared/unit-of-work.js';
import { GenerationError } from '../errors.js';
import type {
  ExplorerLessonRepository,
  GenerationBudget,
  LessonDraftRepository,
  LessonDrafter,
} from '../ports.js';
import { isOnCards } from '../quote.js';
import { sourceTextOf } from '../source-text.js';
import type { LessonDraft } from '../types.js';

const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 60_000;

export interface WriteDueDraftDeps {
  questionRepository: QuestionRepository;
  lessonRepository: ExplorerLessonRepository;
  draftRepository: LessonDraftRepository;
  budget: GenerationBudget;
  drafter: LessonDrafter;
  unitOfWork: UnitOfWork;
}

export type WriteDueDraftResult =
  | { result: 'idle' | 'done' | 'daily-limit' }
  /** With `unavailable` the draft stays due. */
  | { result: 'failed'; error: GenerationError };

/**
 * Writes the draft that has been due the longest. A draft that was changed,
 * discarded or accepted during the paid call is left alone: whatever happened
 * in the meantime is newer than the answer.
 */
export async function writeDueDraft(
  deps: WriteDueDraftDeps,
  { now, isStopped }: { now: () => number; isStopped: () => boolean },
): Promise<WriteDueDraftResult> {
  const {
    questionRepository,
    lessonRepository,
    draftRepository,
    budget,
    drafter,
    unitOfWork,
  } = deps;

  const due = draftRepository.getNextDue(now());
  if (!due) return { result: 'idle' };
  const { chapterId } = due;

  const questions = questionRepository.getByChapterId(chapterId);
  const sourceText = sourceTextOf(questions);
  const isUpToDate =
    !due.isRequested &&
    lessonRepository.getByChapterId(chapterId)?.sourceText === sourceText;
  if (isUpToDate || !questions.some((q) => q.answer.trim())) {
    draftRepository.delete(chapterId);
    return { result: 'done' };
  }

  if (!budget.take('text')) return { result: 'daily-limit' };

  /** Saves what came out, unless the draft is no longer the one started. */
  const settle = (changes: Partial<LessonDraft>) =>
    unitOfWork.run(() => {
      const current = draftRepository.getByChapterId(chapterId);
      if (current?.dueAt !== due.dueAt) return;
      draftRepository.save({ ...current, ...changes });
    });

  try {
    const text = await drafter.draft(questions);
    if (isStopped()) return { result: 'idle' };
    settle({
      dueAt: null,
      attempts: 0,
      error: null,
      sourceText,
      text: {
        ...text,
        sentences: text.sentences.map(({ text, quote }) => ({
          text,
          quote: quote && isOnCards(quote, questions) ? quote : null,
        })),
      },
    });
    return { result: 'done' };
  } catch (cause) {
    // Shutting down: the draft is still due and continues after the restart.
    if (isStopped()) return { result: 'idle' };
    const error =
      cause instanceof GenerationError
        ? cause
        : new GenerationError('failed', undefined, { cause });

    if (error.reason === 'unavailable') {
      budget.giveBack('text');
      return { result: 'failed', error };
    }
    const attempts = due.attempts + 1;
    const isFinal = error.reason !== 'failed' || attempts >= MAX_ATTEMPTS;
    settle(
      isFinal
        ? { dueAt: null, attempts, error: error.reason, text: null }
        : { dueAt: now() + RETRY_AFTER_MS, attempts },
    );
    return { result: 'failed', error };
  }
}
