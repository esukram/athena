/**
 * Sets the scroll padding for the sticky app header during a scroll call, which
 * reads it synchronously.
 *
 * As a permanent style it would make the page jump to the top when a control in
 * the header gets the focus. A scroll margin on the element would also apply to
 * a scrollable list around it.
 */
const withHeaderPadding = (scroll: () => void) => {
  const { style } = document.documentElement;
  style.scrollPaddingTop = 'var(--spacing-below-app-header)';
  scroll();
  style.scrollPaddingTop = '';
};

const scrollTo = (element: HTMLElement, block: ScrollLogicalPosition) => {
  // Browsers animate a smooth scroll also when reduced motion is set.
  const { matches } = window.matchMedia('(prefers-reduced-motion: reduce)');
  element.scrollIntoView({ behavior: matches ? 'auto' : 'smooth', block });
};

/** Scrolls an element into view below the sticky app header. */
export const scrollBelowHeader = (element: HTMLElement) =>
  withHeaderPadding(() => scrollTo(element, 'nearest'));

/**
 * Scrolls an element to the middle of the space below the sticky app header.
 * If that would hide its start or the heading above it, scrolls to the heading,
 * or without one to the start of the element.
 */
export const centerBelowHeader = (
  element: HTMLElement,
  heading: HTMLElement = element,
) =>
  withHeaderPadding(() => {
    const root = document.documentElement;
    const space =
      root.clientHeight - parseFloat(getComputedStyle(root).scrollPaddingTop);
    const { top, height } = element.getBoundingClientRect();
    const headingHeight = top - heading.getBoundingClientRect().top;
    if ((space - height) / 2 < headingHeight) scrollTo(heading, 'start');
    else scrollTo(element, 'center');
  });
