import { ChapterNotFoundError } from '../../curriculum/errors.js';
import type {
  ChapterRepository,
  QuestionRepository,
} from '../../curriculum/ports.js';
import { NothingToDraftError } from '../errors.js';
import type { LessonDraftRepository } from '../ports.js';
import { isOnCards } from '../quote.js';
import { sourceTextOf } from '../source-text.js';
import type { DraftView, LessonDraft } from '../types.js';

const stateOf = (draft: LessonDraft): DraftView['state'] =>
  draft.dueAt !== null ? 'waiting' : draft.text ? 'ready' : 'failed';

export interface GetDraftDeps {
  draftRepository: LessonDraftRepository;
  questionRepository: QuestionRepository;
}

export function getDraft(
  { draftRepository, questionRepository }: GetDraftDeps,
  { chapterId }: { chapterId: string },
): DraftView | null {
  const draft = draftRepository.getByChapterId(chapterId);
  if (!draft) return null;
  const { text, sourceText, error } = draft;
  const questions = questionRepository.getByChapterId(chapterId);
  return {
    state: stateOf(draft),
    // The cards may have changed since: a passage must be there now.
    text: text && {
      ...text,
      sentences: text.sentences.map(({ text, quote }) => ({
        text,
        quote: quote && isOnCards(quote, questions) ? quote : null,
      })),
    },
    isStale: text !== null && sourceText !== sourceTextOf(questions),
    error,
  };
}

export interface ListDraftsDeps {
  draftRepository: LessonDraftRepository;
}

/** All drafts of a Lecture; the `ready` and `failed` ones await the author. */
export function listDrafts(
  { draftRepository }: ListDraftsDeps,
  { lectureId }: { lectureId: string },
): { chapterId: string; state: DraftView['state'] }[] {
  return draftRepository
    .getByLectureId(lectureId)
    .map((draft) => ({ chapterId: draft.chapterId, state: stateOf(draft) }));
}

export interface RequestDraftDeps {
  chapterRepository: ChapterRepository;
  questionRepository: QuestionRepository;
  draftRepository: LessonDraftRepository;
}

/** The author asks for a draft: it is due now and replaces an earlier one. */
export function requestDraft(
  { chapterRepository, questionRepository, draftRepository }: RequestDraftDeps,
  { chapterId, now }: { chapterId: string; now: number },
): void {
  if (!chapterRepository.getById(chapterId)) {
    throw new ChapterNotFoundError(chapterId);
  }
  const questions = questionRepository.getByChapterId(chapterId);
  if (!questions.some((question) => question.answer.trim())) {
    throw new NothingToDraftError(chapterId);
  }
  draftRepository.save({
    chapterId,
    dueAt: now,
    isRequested: true,
    attempts: 0,
    text: null,
    sourceText: null,
    error: null,
  });
}
