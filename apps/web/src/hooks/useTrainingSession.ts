import { useLocation, useNavigate } from 'react-router-dom';

import { useCallback, useEffect, useState } from 'react';

import type { Chapter, Question } from '@athena/api';
import {
  type TrainingMode,
  isFirstQuestion as computeIsFirstQuestion,
  isLastQuestion as computeIsLastQuestion,
  nextTrainingStep,
  orderChaptersForTraining,
  prevTrainingStep,
  seededRandom,
  trainingProgressPosition,
} from '@athena/domain/training';

import { trpc } from '../utils/trpc';
import { useReviewRound } from './useReviewRound';

export interface TrainingSessionParams {
  lectureId: string;
  mode: TrainingMode;
  /** Route params; the URL is the single source of truth for position. */
  chapterId?: string;
  questionId?: string;
}

/** Route placeholder for "the last Question of this Chapter". */
const LAST_QUESTION = '__last__';

/** The Review in place of a Chapter id: every Annotated Question, only those. */
export const REVIEW_CHAPTER = 'review';

/** What the training pages keep in a history entry. */
export interface TrainingLocationState {
  /** The entry opened the app, so there is nothing in-app to go back to. */
  firstEntry?: boolean;
  /** Start at the first Chapter although Questions are Annotated. */
  skipReview?: boolean;
}

const EMPTY: never[] = [];

/** A `?seed=` value: an unsigned 32-bit integer in canonical decimal form. */
function parseSeed(value: string | null): number | undefined {
  if (value === null || !/^(0|[1-9]\d{0,9})$/.test(value)) return undefined;
  const seed = Number(value);
  return seed <= 0xffffffff ? seed : undefined;
}

const newSeed = () => Math.floor(Math.random() * 2 ** 32);

export type TrainingSessionStatus =
  'loading' | 'empty' | 'ready' | 'error' | 'not-found';

/**
 * One Training session over a Lecture: loads and orders its Chapters once,
 * resolves the route into the active Chapter and Question, and offers the
 * navigation and Annotated intents. Position lives in the URL; intents only
 * navigate. A session starts in the Review if anything is Annotated, and goes
 * on with the first Chapter after it.
 */
export function useTrainingSession({
  lectureId,
  mode,
  chapterId,
  questionId,
}: TrainingSessionParams) {
  const navigate = useNavigate();
  const location = useLocation();
  const basePath = mode === 'randomized' ? 'train-random' : 'train';
  // Randomized order is a function of the URL's shuffle seed, so a reload,
  // Back/Forward or a shared link reproduce it. Regular order ignores it.
  const seed =
    mode === 'randomized'
      ? parseSeed(new URLSearchParams(location.search).get('seed'))
      : undefined;
  const needsSeed = mode === 'randomized' && seed === undefined;
  const lectureInput = { lectureId };
  const byLecture = { enabled: !!lectureId };

  const chaptersQuery = trpc.chapters.getChapters.useQuery(
    lectureInput,
    byLecture,
  );
  const firstQuestionsQuery =
    trpc.questions.getFirstQuestionsByLecture.useQuery(lectureInput, byLecture);
  const totalQuestionsQuery =
    trpc.questions.getQuestionCountsByLecture.useQuery(lectureInput, byLecture);
  const questionCountsPerChapterQuery =
    trpc.questions.getQuestionCountsPerChapter.useQuery(
      lectureInput,
      byLecture,
    );

  const utils = trpc.useUtils();
  const updateQuestion = trpc.questions.updateQuestion.useMutation({
    // One write after the other, so `isPending` of the latest covers them all.
    scope: { id: 'annotate-question' },
    // Invalidate by the Chapter the server reports for the updated Question.
    // `onSuccess` sees the latest render, so the current Questions may already
    // belong to the Chapter the learner moved on to ("Review again").
    onSuccess: (updated) => {
      void utils.questions.getQuestions.invalidate(
        updated ? { chapterId: updated.chapterId } : undefined,
      );
    },
    // Awaited, so the write is pending until the Annotated list is current.
    // Cancelled first: an initial load that is still running would otherwise
    // be reused, although it may have been answered before the write.
    onSettled: async () => {
      await utils.questions.getAnnotatedQuestionsByLecture.cancel(lectureInput);
      await utils.questions.getAnnotatedQuestionsByLecture.invalidate(
        lectureInput,
      );
    },
  });

  const isReview = chapterId === REVIEW_CHAPTER;
  const review = useReviewRound({
    lectureId,
    seed,
    isActive: isReview && !needsSeed,
    isSaving: updateQuestion.isPending,
  });

  const firstQuestionText = useCallback(
    (id: string): string | undefined =>
      firstQuestionsQuery.data?.[id]?.question,
    [firstQuestionsQuery.data],
  );

  // Ordered once per Lecture and seed: a refetch must not reshuffle the
  // Chapters under the learner.
  const [ordering, setOrdering] = useState<{
    lectureId: string;
    seed: number | undefined;
    chapters: Chapter[];
  } | null>(null);
  const isOrdered = ordering?.lectureId === lectureId && ordering.seed === seed;
  const chapters = isOrdered ? ordering.chapters : EMPTY;

  // Set during render rather than in an effect (React's pattern for state
  // derived from other values); `chapters` stays empty until then.
  if (!isOrdered && !needsSeed && chaptersQuery.data !== undefined) {
    setOrdering({
      lectureId,
      seed,
      chapters: orderChaptersForTraining(
        chaptersQuery.data,
        mode,
        seed === undefined ? undefined : seededRandom(seed),
      ),
    });
  }

  // -1 for an unknown id, for the Review, and until the start is resolved.
  const chapterIndex = chapters.findIndex((c) => c.id === chapterId);
  const routeChapter: Chapter | undefined = chapters[chapterIndex];

  const questionsQuery = trpc.questions.getQuestions.useQuery(
    { chapterId: routeChapter?.id ?? '' },
    { enabled: !!routeChapter?.id },
  );
  const questions =
    (isReview ? review.questions : questionsQuery.data) ?? EMPTY;

  // The placeholder resolves below; until then no Question is active.
  const activeId = questionId ?? (isReview ? review.firstId : undefined);
  const questionIndex =
    questionId === LAST_QUESTION
      ? -1
      : activeId
        ? questions.findIndex((q) => q.id === activeId)
        : 0;
  const question: Question | undefined = questions[questionIndex];
  // In the Review, the Chapter a card comes from.
  const chapter = isReview
    ? chapters.find((c) => c.id === question?.chapterId)
    : routeChapter;

  let status: TrainingSessionStatus;
  let notFound: 'chapter' | 'question' | undefined;
  if (!isOrdered) {
    status = chaptersQuery.isError ? 'error' : 'loading';
  } else if (isReview) {
    const { isError, isFetching } = review.annotatedQuery;
    if (!review.questions) {
      status = isError && !isFetching ? 'error' : 'loading';
    } else if (review.questions.length === 0) {
      status = 'empty';
    } else if (question) {
      status = 'ready';
    } else {
      status = 'not-found';
      notFound = 'question';
    }
  } else if (!chapter) {
    // An explicit unknown id is not found, even in a Lecture without
    // Chapters; no id there means there is nothing to train yet. Otherwise the
    // effect below is about to resolve where the session starts.
    if (chapterId) {
      status = 'not-found';
      notFound = 'chapter';
    } else {
      status = chapters.length > 0 ? 'loading' : 'empty';
    }
  } else if (questionsQuery.data === undefined) {
    status = questionsQuery.isError ? 'error' : 'loading';
  } else if (questionId === LAST_QUESTION) {
    // Resolving: the effect below replaces the URL.
    status = 'loading';
  } else if (question) {
    status = 'ready';
  } else if (questionId) {
    status = 'not-found';
    notFound = 'question';
  } else {
    status = 'empty';
  }

  // Next/previous only move from a settled position: while loading (which
  // includes resolving the placeholder) a second press is ignored.
  const canStep = status === 'ready' || status === 'empty';
  // The Review sits at -1, right before the first Chapter.
  const cursor = {
    selectedChapterIndex: chapterIndex,
    selectedQuestionIndex: Math.max(questionIndex, 0),
    currentChapterQuestionCount: questions.length,
    chapterCount: chapters.length,
  };
  const isFirst = !canStep || computeIsFirstQuestion(cursor);
  const isLast = !canStep || computeIsLastQuestion(cursor);

  // React Router keys the first history entry 'default', but a replace gives
  // it a fresh key. The session's own replaces carry the marker forward, so
  // "Go back" never leaves the app (only this hook replaces on this page).
  const locationState = location.state as TrainingLocationState | null;
  const isFirstEntry =
    location.key === 'default' || locationState?.firstEntry === true;

  const goTo = useCallback(
    (
      toChapterId?: string,
      toQuestionId?: string,
      replace = false,
      toSeed = seed,
    ) =>
      navigate(
        {
          pathname: `/${[basePath, lectureId, toChapterId, toQuestionId].filter(Boolean).join('/')}`,
          search: toSeed === undefined ? '' : `?seed=${toSeed}`,
        },
        {
          replace,
          state: replace
            ? { ...locationState, firstEntry: isFirstEntry }
            : null,
        },
      ),
    [navigate, basePath, lectureId, isFirstEntry, locationState, seed],
  );

  // A randomized URL without a valid seed gets a fresh one in place, so the
  // URL becomes canonical before anything is ordered.
  useEffect(() => {
    if (needsSeed) goTo(chapterId, questionId, true, newSeed());
  }, [needsSeed, goTo, chapterId, questionId]);

  // A URL without a Chapter is only an entrance and gets replaced by where the
  // session starts. Decided once: flagging a card later must not move anyone.
  // Without the Annotated list, training still works from the first Chapter.
  let start: string | undefined;
  if (!chapterId && chapters.length > 0) {
    if (locationState?.skipReview || review.annotatedQuery.isError) {
      start = chapters[0].id;
    } else if (review.isCurrent) {
      start = review.annotatedCount ? REVIEW_CHAPTER : chapters[0].id;
    }
  }
  const { restart: restartReview } = review;
  useEffect(() => {
    if (!start) return;
    // Opened again in the same tab, the round of last time may still be there.
    if (start === REVIEW_CHAPTER) restartReview();
    goTo(start, undefined, true);
  }, [start, goTo, restartReview]);

  // A step to a Question stays where the learner is: Chapter or Review.
  const currentChapterId = isReview ? REVIEW_CHAPTER : routeChapter?.id;

  const next = () => {
    if (!canStep) return;
    const step = nextTrainingStep(cursor);
    if (step?.kind === 'question') {
      goTo(currentChapterId, questions[step.questionIndex].id);
    } else if (step?.kind === 'chapter-start') {
      goTo(chapters[step.chapterIndex].id);
    }
  };

  const previous = () => {
    if (!canStep) return;
    const step = prevTrainingStep(cursor);
    if (step?.kind === 'question') {
      goTo(currentChapterId, questions[step.questionIndex].id);
    } else if (step?.kind === 'chapter-end') {
      goTo(chapters[step.chapterIndex].id, LAST_QUESTION);
    }
  };

  const selectChapter = (target: Chapter) => goTo(target.id);

  /** Opens the Review with a new round of what is flagged by now. */
  const startReview = () => {
    restartReview();
    goTo(REVIEW_CHAPTER, undefined, isReview && !questionId);
  };

  /** From a card of the Review to the same card in its Chapter. */
  const goToOrigin = () => {
    if (chapter && question) goTo(chapter.id, question.id);
  };

  // Resolve the placeholder once the Chapter's Questions are known. The
  // destination lives in the URL, so once the learner moves on there is
  // nothing left to redirect. An empty Chapter lands on its Chapter-only URL.
  useEffect(() => {
    if (questionId !== LAST_QUESTION || !routeChapter || !questionsQuery.data) {
      return;
    }
    const lastQuestion = questionsQuery.data[questionsQuery.data.length - 1];
    goTo(routeChapter.id, lastQuestion?.id, true);
  }, [questionId, routeChapter, questionsQuery.data, goTo]);

  /** Re-runs the lookups that failed; the URL is left as it is. */
  const retry = () => {
    for (const query of [
      chaptersQuery,
      review.annotatedQuery,
      questionsQuery,
    ]) {
      if (query.isError) void query.refetch();
    }
  };

  const canGoBack = !isFirstEntry;
  const goBack = () => navigate(-1);

  /**
   * Unknown Chapter: the Lecture's first (or the Lecture itself when it has
   * none). Unknown Question: its Chapter, or a new round of the Review.
   */
  const goToCanonical = () => {
    if (isReview) {
      startReview();
      return;
    }
    const target = notFound === 'chapter' ? chapters[0] : chapter;
    goTo(target?.id, undefined, true);
  };

  const toggleAnnotated = () => {
    if (!question) return;
    updateQuestion.mutate({
      id: question.id,
      isAnnotated: !question.isAnnotated,
    });
  };

  /**
   * Flag the current Question for review, then move on. In the Review it also
   * comes up again at the end of the round; as the last card, right away.
   */
  const reviewAgain = () => {
    if (!question) return;
    updateQuestion.mutate({ id: question.id, isAnnotated: true });
    if (!isReview) {
      next();
      return;
    }
    review.requeue(question.id);
    const following = questions[questionIndex + 1];
    if (following) goTo(REVIEW_CHAPTER, following.id);
  };

  /** Take the current Question out of the Review, then move on. */
  const mastered = () => {
    if (!question) return;
    updateQuestion.mutate({ id: question.id, isAnnotated: false });
    next();
  };

  return {
    status,
    /** Which route id is unknown while `status` is `not-found`. */
    notFound,
    retry,
    canGoBack,
    goBack,
    goToCanonical,
    /** Chapters in session order. */
    chapters,
    /** Position of the selected Chapter; -1 in the Review. */
    chapterIndex,
    /** Chapter of the current Question. */
    chapter,
    questions,
    questionIndex,
    question,
    /** Changes with every card shown, also for one Question shown twice. */
    cardKey: isReview ? `${review.cardKey}/${question?.id}` : question?.id,
    isFirst,
    isLast,
    next,
    previous,
    selectChapter,
    isReview,
    startReview,
    goToOrigin,
    progress: isReview
      ? { position: cursor.selectedQuestionIndex + 1, total: questions.length }
      : {
          position: trainingProgressPosition({
            sortedChapters: chapters,
            selectedChapterIndex: chapterIndex,
            selectedQuestionIndex: cursor.selectedQuestionIndex,
            questionCountsPerChapter: questionCountsPerChapterQuery.data ?? {},
          }),
          total: totalQuestionsQuery.data,
        },
    toggleAnnotated,
    reviewAgain,
    mastered,
    annotatedChapterIds: review.annotatedChapterIds,
    annotatedCount: review.annotatedCount ?? 0,
    firstQuestionText,
  };
}

export type TrainingSession = ReturnType<typeof useTrainingSession>;
