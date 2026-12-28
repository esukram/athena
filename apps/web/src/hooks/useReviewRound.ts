import { useMemo, useState } from 'react';

import type { Question } from '@athena/api';
import { seededRandom, shuffle } from '@athena/domain/training';

import { trpc } from '../utils/trpc';

interface ReviewRoundParams {
  lectureId: string;
  /** Shuffles the round; without it the Questions keep the Lecture's order. */
  seed: number | undefined;
  /** Identifies the round; another id starts a new one. */
  roundId: string;
  /** Question ids in the order they come up; without it, as snapshotted. */
  queue: string[] | undefined;
  /** Whether the learner is in the Review; only then a round starts. */
  isActive: boolean;
  /** Whether a flag is being written, so the Annotated list may be outdated. */
  isSaving: boolean;
}

/**
 * The Annotated Questions of a Lecture and one round through them. A round is
 * a snapshot: un-flagging a card must not pull it away under the learner.
 */
export function useReviewRound({
  lectureId,
  seed,
  roundId,
  queue,
  isActive,
  isSaving,
}: ReviewRoundParams) {
  const annotatedQuery = trpc.questions.getAnnotatedQuestionsByLecture.useQuery(
    { lectureId },
    { enabled: !!lectureId },
  );
  const annotated = annotatedQuery.data;

  const [round, setRound] = useState<{
    key: string;
    questions: Question[];
  } | null>(null);
  const key = `${lectureId}/${seed}/${roundId}`;
  const snapshot = round?.key === key ? round.questions : undefined;

  // A cached list may still hold the cards of the last round. Not `isFetching`:
  // that is also false for a refetch that waits for the network.
  const isCurrent =
    !isSaving &&
    annotatedQuery.isSuccess &&
    annotatedQuery.fetchStatus === 'idle';

  // Set during render, like the Chapter order.
  if (isActive && !snapshot && isCurrent) {
    setRound({
      key,
      questions:
        seed === undefined
          ? annotatedQuery.data
          : shuffle(annotatedQuery.data, seededRandom(seed)),
    });
  }

  // Take over corrected texts; un-flagging a card must not bring the old back.
  const current = useMemo(
    () => new Map(annotated?.map((q) => [q.id, q])),
    [annotated],
  );
  if (snapshot?.some((q) => (current.get(q.id) ?? q) !== q)) {
    setRound({ key, questions: snapshot.map((q) => current.get(q.id) ?? q) });
  }

  const annotatedChapterIds = useMemo(
    () => new Set(annotated?.map((q) => q.chapterId)),
    [annotated],
  );

  /** The round's Questions with their current flag, in their current order. */
  const questions = useMemo(() => {
    // After a reload the round may differ from the queue: new cards go last.
    const rank = new Map(queue?.map((id, index) => [id, index]));
    const rankOf = (q: Question) => rank.get(q.id) ?? rank.size;
    return snapshot
      ?.map((q) => ({ ...q, isAnnotated: current.has(q.id) }))
      .sort((a, b) => rankOf(a) - rankOf(b));
  }, [snapshot, current, queue]);

  return {
    annotatedQuery,
    /** Whether the Annotated list is known to be up to date. */
    isCurrent,
    annotatedChapterIds,
    /** Undefined until the round has started. */
    questions,
  };
}
