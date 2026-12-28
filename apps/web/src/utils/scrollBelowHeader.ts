/**
 * Scrolls an element into view below the sticky app header.
 *
 * The scroll padding is only set during the call, which reads it synchronously.
 * As a permanent style it would make the page jump to the top when a control in
 * the header gets the focus. A scroll margin on the element would also apply to
 * a scrollable list around it.
 */
export const scrollBelowHeader = (element: HTMLElement) => {
  const { style } = document.documentElement;
  style.scrollPaddingTop = 'var(--spacing-below-app-header)';
  element.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  style.scrollPaddingTop = '';
};
