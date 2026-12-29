import type { ChapterRepository, New } from '../ports.js';
import type { Chapter } from '../types.js';

/**
 * Creates a Chapter. A repeated id is a retry whose first request did arrive:
 * it returns the Chapter as stored and changes nothing.
 */
export function createChapter(
  { chapterRepository }: { chapterRepository: ChapterRepository },
  chapter: New<Chapter>,
): Chapter {
  const existing = chapter.id && chapterRepository.getById(chapter.id);
  return existing || chapterRepository.create(chapter);
}
