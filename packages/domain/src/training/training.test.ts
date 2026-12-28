import { describe, expect, it } from 'vitest';

import {
  orderChaptersForTraining,
  seededRandom,
  shuffle,
} from './chapter-sequence.js';
import {
  isFirstQuestion,
  isLastQuestion,
  nextTrainingStep,
  prevTrainingStep,
} from './navigation.js';
import { trainingProgressPosition } from './progress.js';
import { filterChaptersByQuestionText } from './search.js';

const chapter = (id: string, order: number) => ({ id, order });

describe('shuffle', () => {
  it('is a permutation and does not mutate the input', () => {
    const input = [1, 2, 3, 4, 5];
    // Deterministic "random" so the test never flakes.
    const result = shuffle(input, () => 0);
    expect([...result].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(input).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('seededRandom', () => {
  it('repeats the same sequence for the same seed', () => {
    const draw = (seed: number) => {
      const random = seededRandom(seed);
      return Array.from({ length: 5 }, () => random());
    };
    expect(draw(42)).toEqual(draw(42));
    expect(draw(42)).not.toEqual(draw(43));
  });

  it('stays within [0, 1)', () => {
    const random = seededRandom(0xffffffff);
    for (let i = 0; i < 1000; i++) {
      const value = random();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('orderChaptersForTraining', () => {
  it('shuffles in randomized mode', () => {
    const chapters = [chapter('a', 0), chapter('b', 1), chapter('c', 2)];
    const result = orderChaptersForTraining(chapters, 'randomized', () => 0);
    expect(result.map((c) => c.id)).toEqual(['b', 'c', 'a']);
  });

  it('keeps the natural order in regular mode', () => {
    const chapters = [chapter('b', 1), chapter('a', 0)];
    const result = orderChaptersForTraining(chapters, 'regular');
    expect(result.map((c) => c.id)).toEqual(['a', 'b']);
  });
});

describe('trainingProgressPosition', () => {
  it('sums questions of earlier chapters plus current index + 1', () => {
    const position = trainingProgressPosition({
      sortedChapters: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      selectedChapterIndex: 2,
      selectedQuestionIndex: 1,
      questionCountsPerChapter: { a: 3, b: 2, c: 4 },
    });
    // 3 + 2 (previous chapters) + 1 (current index) + 1 = 7
    expect(position).toBe(7);
  });
});

describe('filterChaptersByQuestionText', () => {
  const chapters = [
    { id: 'a', text: 'What is a matrix' },
    { id: 'b', text: 'Define eigenvalue' },
  ];
  const textOf = (c: { text: string }) => c.text;

  it('returns all chapters for a blank query', () => {
    expect(filterChaptersByQuestionText(chapters, '  ', textOf)).toHaveLength(
      2,
    );
  });

  it('matches every token (AND), case-insensitively', () => {
    const result = filterChaptersByQuestionText(
      chapters,
      'WHAT matrix',
      textOf,
    );
    expect(result.map((c) => c.id)).toEqual(['a']);
  });
});

describe('navigation steps', () => {
  const cursor = {
    selectedChapterIndex: 0,
    selectedQuestionIndex: 0,
    currentChapterQuestionCount: 2,
    chapterQuestionCounts: [2, 2],
  };

  it('advances within a chapter', () => {
    expect(nextTrainingStep(cursor)).toEqual({
      kind: 'question',
      chapterIndex: 0,
      questionIndex: 1,
    });
  });

  it('crosses to the next chapter start at a chapter end', () => {
    expect(nextTrainingStep({ ...cursor, selectedQuestionIndex: 1 })).toEqual({
      kind: 'chapter-start',
      chapterIndex: 1,
    });
  });

  it('stops at the last question of the last chapter', () => {
    const last = {
      selectedChapterIndex: 1,
      selectedQuestionIndex: 1,
      currentChapterQuestionCount: 2,
      chapterQuestionCounts: [2, 2],
    };
    expect(nextTrainingStep(last)).toBeNull();
    expect(isLastQuestion(last)).toBe(true);
  });

  it('crosses back to the previous chapter end at a chapter start', () => {
    expect(prevTrainingStep({ ...cursor, selectedChapterIndex: 1 })).toEqual({
      kind: 'chapter-end',
      chapterIndex: 0,
    });
  });

  it('stops at the first question of the first chapter', () => {
    expect(prevTrainingStep(cursor)).toBeNull();
    expect(isFirstQuestion(cursor)).toBe(true);
  });

  it('skips chapters without questions, but not unknown ones', () => {
    const at = (
      selectedChapterIndex: number,
      chapterQuestionCounts: (number | undefined)[],
    ) => ({
      selectedChapterIndex,
      selectedQuestionIndex: 0,
      currentChapterQuestionCount: 1,
      chapterQuestionCounts,
    });

    expect(nextTrainingStep(at(0, [1, 0, 0, 1]))?.chapterIndex).toBe(3);
    expect(prevTrainingStep(at(3, [1, 0, 0, 1]))?.chapterIndex).toBe(0);
    expect(nextTrainingStep(at(1, [0, 1, 0]))).toBeNull();
    expect(prevTrainingStep(at(1, [0, 1, 0]))).toBeNull();
    expect(nextTrainingStep(at(0, [1, undefined, 1]))?.chapterIndex).toBe(1);
  });
});
