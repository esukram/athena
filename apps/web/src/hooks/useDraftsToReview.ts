import { trpc } from '../utils/trpc';

/** The Chapters of a Lecture whose draft awaits the author, in their order. */
export function useDraftsToReview(lectureId: string): string[] {
  const { data: drafts = [] } = trpc.explorer.listDrafts.useQuery(
    { lectureId },
    {
      refetchInterval: ({ state }) => {
        const states = state.data?.map((draft) => draft.state) ?? [];
        if (states.includes('waiting')) return 5_000;
        return states.includes('scheduled') ? 60_000 : false;
      },
    },
  );
  return drafts
    .filter((draft) => draft.state === 'ready' || draft.state === 'failed')
    .map((draft) => draft.chapterId);
}
