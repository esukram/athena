import { useState } from 'react';

const STORAGE_KEY = 'exploredChapters';

// Storage is guarded: private mode or disabled storage falls back to
// session-only.
const read = (): string[] => {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? '[]',
    );
    return Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
};

/** The Chapters this browser has recalled to the end in Explorer. */
export function useExploredChapters() {
  const [explored, setExplored] = useState<ReadonlySet<string>>(
    () => new Set(read()),
  );

  const markExplored = (chapterId: string) => {
    const next = new Set([...explored, chapterId]);
    setExplored(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
    } catch {
      // Storage unavailable: the mark stays in memory for this session.
    }
  };

  return { explored, markExplored };
}
