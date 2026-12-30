import { trpc } from '../utils/trpc';

/** Fetches the pictures again after a change. */
export function useRefreshPictures(lectureId: string): () => Promise<unknown> {
  const { explorer } = trpc.useUtils();
  return () =>
    Promise.all([
      explorer.getReviewList.invalidate({ lectureId }),
      // A picture may be shown in other places, too.
      explorer.getPicture.invalidate(),
      explorer.getQuestionPictures.invalidate(),
      explorer.getLesson.invalidate(),
    ]);
}
