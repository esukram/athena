import type { Question } from '../curriculum/types.js';

/**
 * The exam content a lesson was written from, in a form that can be compared.
 * Order and annotations are left out: neither makes a lesson wrong.
 */
export function sourceTextOf(
  questions: readonly Pick<Question, 'question' | 'answer'>[],
): string {
  const cards = questions.map(({ question, answer }) =>
    JSON.stringify([question.trim(), answer.trim()]),
  );
  return `[${cards.sort().join(',')}]`;
}
