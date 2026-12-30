import { ChapterNotFoundError } from '../../curriculum/errors.js';
import type {
  ChapterRepository,
  QuestionRepository,
} from '../../curriculum/ports.js';
import { NothingToDraftError } from '../errors.js';
import type {
  LessonDraftRepository,
  PictureProposalRepository,
} from '../ports.js';
import { isOnCards } from '../quote.js';
import { sourceTextOf } from '../source-text.js';
import type { DraftView, ExplorerAccess, LessonDraft } from '../types.js';

/**
 * An editing session saves several times, and the first Questions of a new
 * Chapter are not all of it. So a draft waits until the cards are at rest.
 */
const SETTLE_MS = 10 * 60_000;

const stateOf = (draft: LessonDraft, now: number): DraftView['state'] => {
  if (draft.dueAt === null) return draft.text ? 'ready' : 'failed';
  // Another attempt that waits a minute is still the same work.
  return draft.dueAt > now && draft.attempts === 0 ? 'scheduled' : 'waiting';
};

export interface GetDraftDeps {
  draftRepository: LessonDraftRepository;
  questionRepository: QuestionRepository;
}

export function getDraft(
  { draftRepository, questionRepository }: GetDraftDeps,
  { chapterId, now }: { chapterId: string; now: number },
): DraftView | null {
  const draft = draftRepository.getByChapterId(chapterId);
  if (!draft) return null;
  const { text, sourceText, error } = draft;
  const questions = questionRepository.getByChapterId(chapterId);
  return {
    state: stateOf(draft, now),
    // The cards may have changed since: a passage must be there now.
    text: text && {
      ...text,
      sentences: text.sentences.map(({ text, quote }) => ({
        text,
        quote:
          quote === undefined || isOnCards(quote ?? '', questions)
            ? quote
            : null,
      })),
    },
    isStale: text !== null && sourceText !== sourceTextOf(questions),
    error,
  };
}

export interface ReviewListDeps {
  chapterRepository: ChapterRepository;
  draftRepository: LessonDraftRepository;
  proposalRepository: PictureProposalRepository;
}

export interface ReviewList {
  /** Where a text or a picture awaits the author: done or failed. In order. */
  chapterIds: string[];
  /** When the next one is due that is still on its way. */
  nextDueAt: number | null;
}

export function getReviewList(
  { chapterRepository, draftRepository, proposalRepository }: ReviewListDeps,
  { lectureId }: { lectureId: string },
): ReviewList {
  const items = [
    ...draftRepository.getByLectureId(lectureId),
    ...proposalRepository
      .getByLectureId(lectureId)
      .filter(({ error }) => error !== 'unsuitable'),
  ];
  const waiting = new Set(
    items.filter((item) => item.dueAt === null).map((item) => item.chapterId),
  );
  const dueTimes = items.flatMap((item) => item.dueAt ?? []);
  return {
    chapterIds: chapterRepository
      .getByLectureId(lectureId)
      .map((chapter) => chapter.id)
      .filter((id) => waiting.has(id)),
    nextDueAt: dueTimes.length > 0 ? Math.min(...dueTimes) : null,
  };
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

export interface ScheduleDraftDeps {
  explorerAccess: ExplorerAccess;
  draftRepository: LessonDraftRepository;
}

/**
 * The exam content of a Chapter changed: draft it anew once it is at rest. An
 * earlier draft was written for other cards, so it goes. Without Explorer
 * nothing is recorded and pending work for these cards is dropped, or a key
 * added later would set it off.
 */
export function scheduleDraft(
  { explorerAccess, draftRepository }: ScheduleDraftDeps,
  { chapterId, now }: { chapterId: string; now: number },
): void {
  if (explorerAccess.status() === 'off') {
    const pending = draftRepository.getByChapterId(chapterId);
    if (pending && pending.dueAt !== null) draftRepository.delete(chapterId);
    return;
  }
  // An imported intro is not ours to rewrite; it is shown as outdated instead.
  const existing = draftRepository.getByChapterId(chapterId);
  if (existing?.text?.sentences.every(({ quote }) => quote === undefined)) {
    return;
  }
  draftRepository.save({
    chapterId,
    dueAt: now + SETTLE_MS,
    isRequested: false,
    attempts: 0,
    text: null,
    sourceText: null,
    error: null,
  });
}
