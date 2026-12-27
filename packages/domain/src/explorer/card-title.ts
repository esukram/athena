/** An author marks an important Question with a leading "!". */
const IMPORTANT = /^!\s*/;

export const isImportant = (question: string): boolean =>
  IMPORTANT.test(question);

/** The Question without the author's "!" marker, for use as a heading. */
export const cardTitle = (question: string): string =>
  question.replace(IMPORTANT, '');
