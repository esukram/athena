import { type BlockerFunction, useBlocker } from 'react-router-dom';

import { useEffect, useRef } from 'react';

/** Asks before a reload or a closed tab loses unsaved changes. */
export function useConfirmUnload(isDirty: boolean) {
  useEffect(() => {
    if (!isDirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [isDirty]);
}

interface ConfirmLeaveOptions {
  /** Which navigations lose the changes. By default, all of them do. */
  isLeaving?: BlockerFunction;
  /** Called when the user agrees to leave. */
  onLeave?: () => void;
}

/**
 * Asks before unsaved changes are lost, whichever way the page is left: a link,
 * the search, the browser's Back button, a reload or a closed tab. Call the
 * returned function to leave without the question, after saving.
 */
export function useConfirmLeave(
  isDirty: boolean,
  question: string,
  { isLeaving = () => true, onLeave }: ConfirmLeaveOptions = {},
) {
  const isDoneRef = useRef(false);
  // Asks right here: a later answer could come after the page has changed, for
  // example when a save has finished in the meantime.
  const blocker = useBlocker((navigation) => {
    if (!isDirty || isDoneRef.current || !isLeaving(navigation)) return false;
    if (!confirm(question)) return true;
    onLeave?.();
    return false;
  });

  useEffect(() => {
    if (blocker.state === 'blocked') blocker.reset();
  }, [blocker]);

  useConfirmUnload(isDirty);

  return () => {
    isDoneRef.current = true;
  };
}
