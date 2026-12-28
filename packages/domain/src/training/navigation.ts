/**
 * Where the previous/next control should move within a session. Sequencing
 * walks questions inside a chapter and then crosses chapter boundaries: moving
 * forward past a chapter's last question lands on the next chapter's first
 * question; moving back before the first lands on the previous chapter's last.
 * Chapters without questions are skipped.
 */
export type TrainingStep =
  | { kind: 'question'; chapterIndex: number; questionIndex: number }
  | { kind: 'chapter-start'; chapterIndex: number }
  | { kind: 'chapter-end'; chapterIndex: number }
  | null;

export interface TrainingCursor {
  selectedChapterIndex: number;
  selectedQuestionIndex: number;
  currentChapterQuestionCount: number;
  /**
   * Questions per chapter in session order. `undefined` is not known (yet):
   * such a chapter may have questions, so it is not skipped.
   */
  chapterQuestionCounts: readonly (number | undefined)[];
}

/** The step forward, or `null` if no question follows. */
export function nextTrainingStep(cursor: TrainingCursor): TrainingStep {
  if (cursor.selectedQuestionIndex < cursor.currentChapterQuestionCount - 1) {
    return {
      kind: 'question',
      chapterIndex: cursor.selectedChapterIndex,
      questionIndex: cursor.selectedQuestionIndex + 1,
    };
  }
  for (
    let chapterIndex = cursor.selectedChapterIndex + 1;
    chapterIndex < cursor.chapterQuestionCounts.length;
    chapterIndex++
  ) {
    if (cursor.chapterQuestionCounts[chapterIndex] !== 0) {
      return { kind: 'chapter-start', chapterIndex };
    }
  }
  return null;
}

/** The step back, or `null` if no question precedes. */
export function prevTrainingStep(cursor: TrainingCursor): TrainingStep {
  if (cursor.selectedQuestionIndex > 0) {
    return {
      kind: 'question',
      chapterIndex: cursor.selectedChapterIndex,
      questionIndex: cursor.selectedQuestionIndex - 1,
    };
  }
  for (
    let chapterIndex = cursor.selectedChapterIndex - 1;
    chapterIndex >= 0;
    chapterIndex--
  ) {
    if (cursor.chapterQuestionCounts[chapterIndex] !== 0) {
      return { kind: 'chapter-end', chapterIndex };
    }
  }
  return null;
}

/** True when there is no earlier question to move to. */
export function isFirstQuestion(cursor: TrainingCursor): boolean {
  return prevTrainingStep(cursor) === null;
}

/** True when there is no later question to move to. */
export function isLastQuestion(cursor: TrainingCursor): boolean {
  return nextTrainingStep(cursor) === null;
}
