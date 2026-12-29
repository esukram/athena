import { scrollBelowHeader } from './scrollBelowHeader';

/** As the `ref` of a message, scrolls it into view when it appears. */
export const revealMessage = (element: HTMLElement | null) => {
  if (element) scrollBelowHeader(element);
};
