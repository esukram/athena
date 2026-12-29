import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { onlineManager, useMutationState } from '@tanstack/react-query';
import { getMutationKey } from '@trpc/react-query';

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
const REVIEW_CHAPTER = 'review';

/** The mutation scope of all flags and ratings from the training. */
const SAVE_FLAG_SCOPE = 'annotate-question';

/** What the training pages keep in a history entry. */
interface TrainingLocationState {
  /** Start in a Chapter, not in the Review, although Questions are Annotated. */
  skipReview?: boolean;
  /** The order was switched with the keyboard, so its button gets the focus. */
  focusShuffle?: boolean;
  /** In the Review: the round this entry belongs to... */
  roundId?: string;
  /** ...and its order at this point, so Back also undoes "Review again". */
  queue?: string[];
  /** In the Review: opened from the finished session, so it ends that again. */
  afterTraining?: boolean;
  /** The last Question was rated: the session ends here, Back returns to it. */
  finished?: boolean;
}

const EMPTY: never[] = [];

/** A `?seed=` value: an unsigned 32-bit integer in canonical decimal form. */
function parseSeed(value: string | null): number | undefined {
  if (value === null || !/^(0|[1-9]\d{0,9})$/.test(value)) return undefined;
  const seed = Number(value);
  return seed <= 0xffffffff ? seed : undefined;
}

const newSeed = () => Math.floor(Math.random() * 2 ** 32);

/**
 * Whether the browser's back stays in the app. Not `navigation.canGoBack`: that
 * includes other pages of the origin, such as the login of a proxy.
 */
function isAppEntryBefore(): boolean {
  // Browsers before 2026. React Router counts its own entries, so this misses
  // only the ones after an address was typed.
  const navigation: Navigation | undefined = window.navigation;
  if (!navigation) {
    const { idx } = (window.history.state ?? {}) as { idx?: number | null };
    return (idx ?? 0) > 0;
  }
  const index = navigation.currentEntry?.index ?? 0;
  const before = navigation.entries()[index - 1];
  const page = (url: string) => url.split('#')[0];
  return !!before?.url && page(before.url) === page(window.location.href);
}

export type TrainingSessionStatus =
  'loading' | 'empty' | 'ready' | 'finished' | 'error' | 'not-found';

/**
 * One Training session over a Lecture: loads and orders its Chapters once,
 * resolves the route into the active Chapter and Question, and offers the
 * navigation and Annotated intents. Position lives in the URL; intents only
 * navigate. A session starts in the Review if anything is Annotated, and goes
 * on with the first Chapter with Questions after it. A Review opened from the
 * finished session finishes it again instead.
 */
export function useTrainingSession({
  lectureId,
  mode,
  chapterId,
  questionId,
}: TrainingSessionParams) {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const basePath = mode === 'randomized' ? 'train-random' : 'train';
  // Randomized order is a function of the URL's shuffle seed, so a reload,
  // Back/Forward or a shared link reproduce it. Regular order ignores it.
  const seed =
    mode === 'randomized'
      ? parseSeed(new URLSearchParams(location.search).get('seed'))
      : undefined;
  const needsSeed = mode === 'randomized' && seed === undefined;
  const isReview = chapterId === REVIEW_CHAPTER;
  // Every address typed into the address bar has the key 'default', so that one
  // cannot name a round. A replace gives the entry a key of its own.
  const needsRoundKey = isReview && location.key === 'default';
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

  const locationState = location.state as TrainingLocationState | null;

  const utils = trpc.useUtils();
  const updateQuestion = trpc.questions.updateQuestion.useMutation({
    // One write after the other: two ratings of one card must not overtake.
    scope: { id: SAVE_FLAG_SCOPE },
    // The callbacks see the latest render, so the learner may have moved on to
    // another Lecture or Chapter ("Review again"). Hence the Lecture is kept from
    // the click, and the Chapter is the one the server reports.
    onMutate: () => lectureInput,
    // The answer goes into both lists: until they are reloaded, they would show
    // the old flag. Also reloaded after a failure, as only the answer may be lost.
    // Cancelled first: an initial load that is still running would otherwise be
    // reused, although it may have been answered before the write. The refetches
    // are not awaited, they would hold back the next write; they have begun when
    // this write counts as settled, so the lists never look current.
    onSettled: async (updated, _error, _input, savedIn = lectureInput) => {
      const { getQuestions, getAnnotatedQuestionsByLecture } = utils.questions;
      const chapterInput = updated && { chapterId: updated.chapterId };
      await Promise.all([
        getQuestions.cancel(chapterInput),
        getAnnotatedQuestionsByLecture.cancel(savedIn),
      ]);
      if (updated) {
        getQuestions.setData({ chapterId: updated.chapterId }, (old) =>
          old?.map((q) => (q.id === updated.id ? updated : q)),
        );
        getAnnotatedQuestionsByLecture.setData(savedIn, (old) => {
          const others = old?.filter((q) => q.id !== updated.id);
          return updated.isAnnotated ? others?.concat(updated) : others;
        });
      }
      void getQuestions.invalidate(chapterInput);
      void getAnnotatedQuestionsByLecture.invalidate(savedIn);
    },
  });

  // From the shared cache: a write outlives the page it was made on, for
  // example when the learner switches to randomized order. Oldest first.
  const saving = useMutationState({
    filters: {
      mutationKey: getMutationKey(trpc.questions.updateQuestion),
      status: 'pending',
    },
    select: (mutation) =>
      mutation.state.variables as Pick<Question, 'id'> & Partial<Question>,
  });
  const isSaving = saving.length > 0;
  // Not `isPaused` of the write: that is also true while it waits for another one.
  const isOnline = useSyncExternalStore(onlineManager.subscribe, () =>
    onlineManager.isOnline(),
  );

  // The entry that opens the Review names the round, later ones carry it on.
  const roundId = locationState?.roundId ?? location.key;
  const queue = locationState?.queue;
  const review = useReviewRound({
    lectureId,
    seed,
    roundId,
    queue,
    isActive: isReview && !needsSeed && !needsRoundKey,
    isSaving,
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
  const questionIndex =
    questionId === LAST_QUESTION
      ? -1
      : questionId
        ? questions.findIndex((q) => q.id === questionId)
        : 0;
  const savedQuestion: Question | undefined = questions[questionIndex];
  // A flag that is being saved counts already, so that the next click undoes it.
  // If the write fails, the saved flag shows again.
  const savingFlag = [...saving]
    .reverse()
    .find(
      (q) => q.id === savedQuestion?.id && q.isAnnotated !== undefined,
    )?.isAnnotated;
  const question = savedQuestion && {
    ...savedQuestion,
    isAnnotated: savingFlag ?? savedQuestion.isAnnotated,
  };
  // In the Review, the Chapter a card comes from.
  const chapter = isReview
    ? chapters.find((c) => c.id === question?.chapterId)
    : routeChapter;

  const questionCounts = questionCountsPerChapterQuery.data;
  // Like the steps, this does not skip a Chapter whose count is unknown.
  const firstChapter: Chapter | undefined =
    chapters.find((c) => questionCounts?.[c.id] !== 0) ?? chapters[0];
  const afterTraining = isReview && locationState?.afterTraining === true;
  // The Review sits at -1, right before the first Chapter.
  const cursor = {
    selectedChapterIndex: chapterIndex,
    selectedQuestionIndex: Math.max(questionIndex, 0),
    currentChapterQuestionCount: questions.length,
    // No Chapter follows the last card of a Review after the training.
    chapterQuestionCounts:
      afterTraining && questions.length > 0
        ? []
        : chapters.map((c) => questionCounts?.[c.id]),
  };
  const isFinalQuestion = computeIsLastQuestion(cursor);

  let status: TrainingSessionStatus;
  let notFound: 'chapter' | 'question' | undefined;
  if (!isOrdered) {
    status = chaptersQuery.isError ? 'error' : 'loading';
  } else if (isReview) {
    const { isError, isFetching } = review.annotatedQuery;
    if (locationState?.finished) {
      // Also after a reload, when the last card may have left the Review.
      status = 'finished';
    } else if (!review.questions) {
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
    // Not if Questions were added since. Until the counts are known, the entry
    // is trusted, so that a reload does not show the card for a moment.
    status =
      locationState?.finished && (isFinalQuestion || !questionCounts)
        ? 'finished'
        : 'ready';
  } else if (questionId) {
    status = 'not-found';
    notFound = 'question';
  } else {
    status = 'empty';
  }

  // Next/previous only move from a settled position: while loading (which
  // includes resolving the placeholder) a second press is ignored.
  const canStep = status === 'ready' || status === 'empty';
  // From the finished state, previous leads back to the card.
  const isFirst =
    status === 'finished'
      ? !question
      : !canStep || computeIsFirstQuestion(cursor);
  const isLast = !canStep || isFinalQuestion;

  const skipReview = locationState?.skipReview;
  // Not after a reload or the browser's back, which show the same entry again.
  const focusShuffle =
    navigationType !== 'POP' && locationState?.focusShuffle === true;
  const goTo = useCallback(
    (
      toChapterId?: string,
      toQuestionId?: string,
      {
        replace = false,
        flushSync = false,
        toSeed = seed,
        state,
      }: {
        replace?: boolean;
        /** Render within the call. Not possible in an effect. */
        flushSync?: boolean;
        toSeed?: number;
        state?: Pick<
          TrainingLocationState,
          'skipReview' | 'roundId' | 'queue' | 'afterTraining' | 'finished'
        >;
      } = {},
    ) =>
      navigate(
        {
          pathname: `/${[basePath, lectureId, toChapterId, toQuestionId].filter(Boolean).join('/')}`,
          search: toSeed === undefined ? '' : `?seed=${toSeed}`,
        },
        {
          replace,
          flushSync,
          state: {
            ...(replace && {
              skipReview,
              focusShuffle,
            }),
            ...state,
          } satisfies TrainingLocationState,
        },
      ),
    [navigate, basePath, lectureId, skipReview, focusShuffle, seed],
  );

  // A randomized URL without a valid seed gets a fresh one in place, so the
  // URL becomes canonical before anything is ordered. The same replace names the
  // round of a Review that was opened by its address.
  useEffect(() => {
    if (needsSeed || needsRoundKey) {
      goTo(chapterId, questionId, {
        replace: true,
        toSeed: needsSeed ? newSeed() : seed,
        state: { afterTraining },
      });
    }
  }, [
    needsSeed,
    needsRoundKey,
    seed,
    goTo,
    chapterId,
    questionId,
    afterTraining,
  ]);

  // A URL without a Chapter is only an entrance and gets replaced by where the
  // session starts. Decided once: flagging a card later must not move anyone.
  // Without the Annotated list, training still works from the first Chapter.
  // That one waits for the question counts, unless they cannot be loaded; cached
  // ones may be outdated, and would skip a Chapter that has Questions by now.
  let start: string | undefined;
  if (!chapterId && firstChapter) {
    const startsInChapter =
      skipReview ||
      review.annotatedQuery.isError ||
      (review.isCurrent && !review.annotatedQuery.data?.length);
    if (startsInChapter) {
      const { isPending, isFetching } = questionCountsPerChapterQuery;
      if (!isPending && !isFetching) start = firstChapter.id;
    } else if (review.isCurrent) {
      start = REVIEW_CHAPTER;
    }
  }
  useEffect(() => {
    if (start) goTo(start, undefined, { replace: true });
  }, [start, goTo]);

  // Where the learner is on the way to. The page stays until the navigation has
  // rendered, so the second click of a double click still reaches it: it must
  // neither add another history entry nor save the flag again. Reset instead of
  // comparing keys, because Back returns to an entry with the same key. Back can
  // also overtake the navigation: then the key never changes, and only
  // `popstate` tells.
  // A layout effect, so that no click on the new card finds the guard still set.
  const pendingRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const release = () => {
      pendingRef.current = null;
    };
    release();
    window.addEventListener('popstate', release);
    return () => window.removeEventListener('popstate', release);
  }, [location.key]);

  /** Navigates, unless the learner is already on the way to that target. */
  const leaveFor = (target: string, leave: () => void) => {
    if (pendingRef.current === target) return;
    pendingRef.current = target;
    leave();
  };

  /** `goTo` from anywhere on the page: the last of several targets wins. */
  const jumpTo = (...args: Parameters<typeof goTo>) =>
    leaveFor(`${args[0]}/${args[1] ?? ''}`, () => goTo(...args));

  /** `goTo` for leaving the current card, at most once until that rendered. */
  const stepTo: typeof jumpTo = (...args) => {
    if (pendingRef.current === null) jumpTo(...args);
  };

  /** To a Question where the learner is: in the Chapter or in the round. */
  const goToQuestion = (id: string, finished?: boolean) => {
    if (!isReview) {
      stepTo(routeChapter?.id, id, { state: { finished } });
      return;
    }
    // Always with the order: a reload shuffles the remaining cards differently.
    const queue = questions.map((q) => q.id);
    stepTo(REVIEW_CHAPTER, id, {
      state: { roundId, queue, afterTraining, finished },
    });
  };

  const next = () => {
    if (!canStep) return;
    const step = nextTrainingStep(cursor);
    if (step?.kind === 'question') {
      goToQuestion(questions[step.questionIndex].id);
    } else if (step?.kind === 'chapter-start') {
      stepTo(chapters[step.chapterIndex].id);
    }
  };

  const previous = () => {
    if (status === 'finished' && question) {
      goToQuestion(question.id);
      return;
    }
    if (!canStep) return;
    const step = prevTrainingStep(cursor);
    if (step?.kind === 'question') {
      goToQuestion(questions[step.questionIndex].id);
    } else if (step?.kind === 'chapter-end') {
      stepTo(chapters[step.chapterIndex].id, LAST_QUESTION);
    }
  };

  // The jumps from the sidebar render within the click. If the new place is loaded,
  // an arrow key right after it starts from there, instead of being ignored as a
  // second step. A second click finds the new place too: `replace` handles that.

  /** Opens the Chapter at its start; if it is there, without a new entry. */
  const selectChapter = (target: Chapter) =>
    jumpTo(target.id, undefined, {
      flushSync: true,
      replace:
        pendingRef.current === null &&
        target.id === chapterId &&
        questionIndex === 0 &&
        status !== 'finished',
    });

  /** Opens the Review with a new round of what is flagged by now. */
  const startReview = () =>
    jumpTo(REVIEW_CHAPTER, undefined, {
      flushSync: true,
      replace: pendingRef.current === null && isReview && !questionId,
      state: { afterTraining: afterTraining || status === 'finished' },
    });

  /** From a card of the Review to the same card in its Chapter. */
  const goToOrigin = () => {
    if (chapter && question) stepTo(chapter.id, question.id);
  };

  /** Switches the order. That is not a new start, so it skips the Review. */
  const setRandomized = (randomized: boolean, byKeyboard: boolean) => {
    const path = `/${randomized ? 'train-random' : 'train'}/${lectureId}${isReview ? `/${REVIEW_CHAPTER}` : ''}`;
    const state: TrainingLocationState = {
      skipReview: true,
      focusShuffle: byKeyboard,
      afterTraining,
    };
    leaveFor(path, () => navigate(path, { state }));
  };

  // Resolve the placeholder once the Chapter's Questions are known. The
  // destination lives in the URL, so once the learner moves on there is
  // nothing left to redirect. An empty Chapter lands on its Chapter-only URL.
  useEffect(() => {
    if (questionId !== LAST_QUESTION || !routeChapter || !questionsQuery.data) {
      return;
    }
    const lastQuestion = questionsQuery.data[questionsQuery.data.length - 1];
    goTo(routeChapter.id, lastQuestion?.id, { replace: true });
  }, [questionId, routeChapter, questionsQuery.data, goTo]);

  /** Re-runs the lookups that failed; the URL is left as it is. */
  const retry = () => {
    for (const query of [
      chaptersQuery,
      firstQuestionsQuery,
      review.annotatedQuery,
      questionsQuery,
    ]) {
      if (query.isError) void query.refetch();
    }
  };

  const canGoBack = isAppEntryBefore();

  // The page stays until the entry before has rendered, which is later than its
  // `popstate`. Until then, a second click must not go back once more.
  const wentBackFromRef = useRef<typeof location | null>(null);
  const goBack = () => {
    if (wentBackFromRef.current === location) return;
    wentBackFromRef.current = location;
    void navigate(-1);
  };

  /**
   * Unknown Chapter: where the session starts, but not in the Review. Unknown
   * Question: its Chapter, or a new round of the Review.
   */
  const goToCanonical = () => {
    if (notFound === 'chapter') {
      goTo(undefined, undefined, {
        replace: true,
        state: { skipReview: true },
      });
      return;
    }
    goTo(isReview ? REVIEW_CHAPTER : chapter?.id, undefined, {
      replace: true,
      state: { afterTraining },
    });
  };

  const toggleAnnotated = () => {
    if (!question) return;
    updateQuestion.mutate({
      id: question.id,
      isAnnotated: !question.isAnnotated,
    });
  };

  /** Move on after a rating; the last Question finishes the session. */
  const gotIt = () => {
    if (status !== 'ready' || !isFinalQuestion) {
      next();
    } else if (question) {
      goToQuestion(question.id, true);
    }
  };

  /**
   * Flag the current Question for review, then move on. In the Review it also
   * comes up again at the end of the round; as the last card, right away.
   */
  const reviewAgain = () => {
    if (!question || pendingRef.current !== null) return;
    updateQuestion.mutate({ id: question.id, isAnnotated: true });
    if (!isReview) {
      gotIt();
      return;
    }
    const others = questions
      .map((q) => q.id)
      .filter((id) => id !== question.id);
    const following = questions[questionIndex + 1];
    stepTo(REVIEW_CHAPTER, (following ?? question).id, {
      replace: !following,
      state: { roundId, queue: [...others, question.id], afterTraining },
    });
  };

  /** Take the current Question out of the Review, then move on. */
  const mastered = () => {
    if (!question || pendingRef.current !== null) return;
    updateQuestion.mutate({ id: question.id, isAnnotated: false });
    gotIt();
  };

  const annotatedCount = review.annotatedQuery.isError
    ? undefined
    : (review.annotatedQuery.data?.length ?? 0);

  return {
    status,
    /** Whether the switch of the order gets the focus when it appears. */
    focusesShuffle: focusShuffle,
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
    cardKey: `${location.key}/${question?.id}`,
    isFirst,
    isLast,
    next,
    previous,
    selectChapter,
    isReview,
    startReview,
    goToOrigin,
    setRandomized,
    progress: isReview
      ? { position: cursor.selectedQuestionIndex + 1, total: questions.length }
      : {
          position: trainingProgressPosition({
            sortedChapters: chapters,
            selectedChapterIndex: chapterIndex,
            selectedQuestionIndex: cursor.selectedQuestionIndex,
            questionCountsPerChapter: questionCounts ?? {},
          }),
          total: totalQuestionsQuery.data,
        },
    toggleAnnotated,
    gotIt,
    reviewAgain,
    mastered,
    annotatedChapterIds: review.annotatedChapterIds,
    /** How many Questions are flagged right now; undefined if unknown. */
    annotatedCount,
    /**
     * Whether to suggest the Review: something is flagged, or that is unknown.
     * Not while a flag is being saved, the last one may just be going away.
     */
    suggestsReview:
      !isSaving &&
      review.annotatedQuery.fetchStatus === 'idle' &&
      annotatedCount !== 0,
    /** A flag is not saved yet, and will not be before the network is back. */
    savesWhenOnline: isSaving && !isOnline,
    firstQuestionText,
    /** Whether `firstQuestionText` knows the Chapters; not while it loads. */
    hasFirstQuestions: firstQuestionsQuery.data !== undefined,
    /** Not after a failed refetch, which keeps the texts. */
    firstQuestionsFailed: firstQuestionsQuery.isLoadingError,
  };
}

export type TrainingSession = ReturnType<typeof useTrainingSession>;
