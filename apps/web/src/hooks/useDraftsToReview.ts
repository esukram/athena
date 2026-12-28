import { trpc } from '../utils/trpc';

/** The Chapters of a Lecture whose draft awaits the author, in their order. */
export function useDraftsToReview(lectureId: string): string[] {
  const { data: drafts = [] } = trpc.explorer.listDrafts.useQuery(
    { lectureId },
    {
      refetchInterval: ({ state }) =>
        state.data?.some((draft) => draft.state === 'waiting') ? 5_000 : false,
    },
  );
  return drafts
    .filter((draft) => draft.state !== 'waiting')
    .map((draft) => draft.chapterId);
}
