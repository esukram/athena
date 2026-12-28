/**
 * Keys with a modifier are browser shortcuts (Alt+Left is "back", Shift+Space
 * scrolls up), so the key handling of a page must ignore them.
 */
export const hasModifierKey = (event: KeyboardEvent): boolean =>
  event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
