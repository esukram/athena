import type { Question } from '../curriculum/types.js';

/**
 * Formatting and line breaks differ between a card and a quote of it. Only
 * markers that can format are removed: the star in "2*3" is content.
 */
const normalize = (text: string): string =>
  text
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/\*\*|__/g, '')
    .replace(/(?<![\p{L}\p{N}])[*_`]|[*_`](?![\p{L}\p{N}])/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Whether the quoted words really are on the cards. This proves that a passage
 * exists, not that the sentence built on it is right.
 */
export function isOnCards(
  quote: string,
  questions: readonly Pick<Question, 'question' | 'answer'>[],
): boolean {
  const wanted = normalize(quote);
  return (
    wanted !== '' &&
    questions.some((card) =>
      [card.question, card.answer].some((text) =>
        normalize(text).includes(wanted),
      ),
    )
  );
}
