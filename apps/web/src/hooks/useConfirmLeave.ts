import { type MouseEvent, useEffect } from 'react';

/**
 * Asks before unsaved changes are lost through a link on the page, a reload or
 * a closed tab. Put the returned handler on the element around the page.
 */
export function useConfirmLeave(isDirty: boolean, question: string) {
  useEffect(() => {
    if (!isDirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [isDirty]);

  return (event: MouseEvent) => {
    const link = event.target instanceof Element && event.target.closest('a');
    if (isDirty && link && !confirm(question)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
}
