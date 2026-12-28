/**
 * Arrow keys with a modifier are browser shortcuts (Alt+Left is "back"), so
 * the arrow key navigation of a page must ignore them.
 */
export const hasModifierKey = (event: KeyboardEvent): boolean =>
  event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
