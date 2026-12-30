export const EXPLORER_STEPS = ['discover', 'read', 'recall'] as const;
export type ExplorerStep = (typeof EXPLORER_STEPS)[number];

/** The step named in the URL; anything unknown starts the Chapter. */
export const parseStep = (value: string | null): ExplorerStep =>
  EXPLORER_STEPS.find((step) => step === value) ?? 'discover';

/** How far the recall step has come. It is kept in the history entry. */
export interface RecallProgress {
  flaggedCount: number;
  isFinished: boolean;
}

/** The step and its Question, as they stand in the URL after the Chapter. */
export const explorerSearch = (step: ExplorerStep, questionId?: string) => {
  const search = new URLSearchParams();
  if (step !== 'discover') search.set('step', step);
  if (questionId) search.set('question', questionId);
  return search.size > 0 ? `?${search}` : '';
};

/**
 * From the lesson editor back to where it was opened: its URL has the same step
 * and Question. A review also visits other Chapters, so there `from` is the one
 * it was started in.
 */
export const pathFromEditor = (
  lectureId: string,
  chapterId: string,
  search: URLSearchParams,
) =>
  `/explore/${lectureId}/${search.get('from') ?? chapterId}${explorerSearch(
    parseStep(search.get('step')),
    search.get('question') ?? undefined,
  )}`;
