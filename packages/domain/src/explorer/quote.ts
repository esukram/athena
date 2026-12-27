import type { Question } from '../curriculum/types.js';

/** Markdown markers and line breaks differ between a card and a quote of it. */
const normalize = (text: string): string =>
  text
    .replace(/[*_#`]/g, '')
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
