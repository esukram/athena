import { type BlockerFunction, useBlocker } from 'react-router-dom';

import { useEffect, useRef } from 'react';

/**
 * Asks before unsaved changes are lost, whichever way the page is left: a link,
 * the search, the browser's Back button, a reload or a closed tab. Call the
 * returned function to leave without the question, after saving. `isLeaving`
 * tells which navigations lose the changes; without it, all of them do.
 */
export function useConfirmLeave(
  isDirty: boolean,
  question: string,
  isLeaving: BlockerFunction = () => true,
) {
  const isDoneRef = useRef(false);
  const blocker = useBlocker(
    (navigation) => isDirty && !isDoneRef.current && isLeaving(navigation),
  );

  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (!confirm(question)) return blocker.reset();
    // After Back, the router first has to restore the address.
    const timer = setTimeout(blocker.proceed, 0);
    return () => clearTimeout(timer);
  }, [blocker, question]);

  useEffect(() => {
    if (!isDirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [isDirty]);

  return () => {
    isDoneRef.current = true;
  };
}
