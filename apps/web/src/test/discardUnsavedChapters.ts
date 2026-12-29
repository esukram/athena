import { act, cleanup, renderHook } from '@testing-library/react';

import { useUnsavedChapter } from '../hooks/useChapterEditor';

/**
 * Call it after each test that can leave an unsaved Chapter draft: the drafts
 * outlive the page, and would reach the next test.
 */
export function discardUnsavedChapters() {
  cleanup();
  const { result } = renderHook(() => useUnsavedChapter());
  while (result.current) act(result.current.discard);
}
