import { trpc } from '../utils/trpc';

/** The Chapters of a Lecture where a text or picture awaits the author. */
export function useReviewList(lectureId: string): string[] {
  const { data } = trpc.explorer.getReviewList.useQuery(
    { lectureId },
    {
      refetchInterval: ({ state }) => {
        const nextDueAt = state.data?.nextDueAt ?? null;
        if (nextDueAt === null) return false;
        return nextDueAt <= Date.now() ? 5_000 : 60_000;
      },
    },
  );
  return data?.chapterIds ?? [];
}
