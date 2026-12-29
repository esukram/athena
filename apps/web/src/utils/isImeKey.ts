/**
 * The key belongs to an input method editor (IME), for example for Japanese, so
 * no shortcut may use it. Safari sends the key that ends a composition after
 * its end, and only the key code 229 tells.
 */
export const isImeKey = (event: KeyboardEvent): boolean =>
  event.isComposing || event.keyCode === 229;
