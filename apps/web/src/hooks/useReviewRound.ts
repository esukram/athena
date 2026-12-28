import { startTransition, useCallback, useMemo, useState } from 'react';

import type { Question } from '@athena/api';
import { seededRandom, shuffle } from '@athena/domain/training';

import { trpc } from '../utils/trpc';

interface ReviewRoundParams {
  lectureId: string;
  /** Shuffles the round; without it the Questions keep the Lecture's order. */
  seed: number | undefined;
  /** Whether the learner is in the Review; only then a round starts. */
  isActive: boolean;
  /** Whether a flag is being written, so the Annotated list may be outdated. */
  isSaving: boolean;
}

/**
 * The Annotated Questions of a Lecture and one round through them. A round is
 * a snapshot: un-flagging a card must not pull it away under the learner. It
 * lasts until `restart`, another Lecture or another seed.
 */
export function useReviewRound({
  lectureId,
  seed,
  isActive,
  isSaving,
}: ReviewRoundParams) {
  const annotatedQuery = trpc.questions.getAnnotatedQuestionsByLecture.useQuery(
    { lectureId },
    { enabled: !!lectureId },
  );
  const annotated = annotatedQuery.data;

  const [restarts, setRestarts] = useState(0);
  const [round, setRound] = useState<{
    key: string;
    questions: Question[];
    firstId: string | undefined;
    requeues: number;
  } | null>(null);
  const key = `${lectureId}/${seed}/${restarts}`;
  const questions = round?.key === key ? round.questions : undefined;

  // A cached list may still hold the cards of the last round.
  const isCurrent =
    !isSaving && annotatedQuery.isSuccess && !annotatedQuery.isFetching;

  // Set during render, like the Chapter order.
  if (isActive && !questions && isCurrent) {
    const ordered =
      seed === undefined
        ? annotatedQuery.data
        : shuffle(annotatedQuery.data, seededRandom(seed));
    setRound({
      key,
      questions: ordered,
      firstId: ordered[0]?.id,
      requeues: 0,
    });
  }

  const restart = useCallback(() => setRestarts((n) => n + 1), []);

  /** Moves a card to the end of the round, so it comes up once more. */
  const requeue = (id: string) =>
    // A transition like the navigation to the next card, so both show at once.
    startTransition(() =>
      setRound(
        (current) =>
          current && {
            ...current,
            questions: [
              ...current.questions.filter((q) => q.id !== id),
              ...current.questions.filter((q) => q.id === id),
            ],
            requeues: current.requeues + 1,
          },
      ),
    );

  const annotatedIds = useMemo(
    () => new Set(annotated?.map((q) => q.id)),
    [annotated],
  );
  const annotatedChapterIds = useMemo(
    () => new Set(annotated?.map((q) => q.chapterId)),
    [annotated],
  );

  return {
    annotatedQuery,
    /** Whether the Annotated list is known to be up to date. */
    isCurrent,
    annotatedChapterIds,
    /** How many Questions are flagged right now; not the size of the round. */
    annotatedCount: annotated?.length,
    /** The round's Questions with their current flag, once it has started. */
    questions: questions?.map((q) => ({
      ...q,
      isAnnotated: annotatedIds.has(q.id),
    })),
    /** Where the round started, also once that card was put back. */
    firstId: round?.firstId,
    /** Changes with every round and every card that was put back. */
    cardKey: `${key}/${round?.requeues}`,
    restart,
    requeue,
  };
}
