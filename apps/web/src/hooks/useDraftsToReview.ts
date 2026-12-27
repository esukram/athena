import { trpc } from '../utils/trpc';

/** The Chapters of a Lecture whose draft awaits the author, in their order. */
export function useDraftsToReview(lectureId: string): string[] {
  const drafts = trpc.explorer.listDrafts.useQuery({ lectureId }).data ?? [];
  return drafts
    .filter((draft) => draft.state !== 'waiting')
    .map((draft) => draft.chapterId);
}
