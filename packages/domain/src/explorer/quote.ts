import type { Question } from '../curriculum/types.js';

/**
 * Formatting and line breaks differ between a card and a quote of it. Only
 * markers that come in pairs around words are removed: a star that stands for
 * itself, as in "2*3", is content, or "23" would count as found.
 */
const normalize = (text: string): string =>
  text
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/(?<=\d)[*_]+(?=\d)/g, '×')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(
      /(?<![\p{L}\p{N}])([*_`])(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}])/gu,
      '$2',
    )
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
    /[\p{L}\p{N}]/u.test(wanted) &&
    questions.some((card) =>
      [card.question, card.answer].some((text) =>
        normalize(text).includes(wanted),
      ),
    )
  );
}
