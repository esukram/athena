import type { KeyboardEvent } from 'react';

/**
 * For the `onKeyDown` of a button that keeps the focus: held down, Enter would
 * click it again and again. The other keys, for example Tab, can repeat.
 */
export const ignoreHeldEnter = (event: KeyboardEvent) => {
  if (event.key === 'Enter' && event.repeat) event.preventDefault();
};
