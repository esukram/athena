import type { MouseEvent } from 'react';

/**
 * Takes the focus from a button that was clicked with the mouse, so that the
 * next Space is for the page, for example to flip the card in the training.
 * With the keyboard (detail is 0) the focus stays.
 */
export const blurAfterMouse = (event: MouseEvent<HTMLElement>) => {
  if (event.detail > 0) event.currentTarget.blur();
};
