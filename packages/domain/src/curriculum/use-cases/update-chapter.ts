import type { UnitOfWork } from '../../shared/unit-of-work.js';
import type { ChapterRepository } from '../ports.js';
import type { Chapter } from '../types.js';

export interface UpdateChapterDeps {
  chapterRepository: ChapterRepository;
  unitOfWork: UnitOfWork;
}

/**
 * Returns the Chapter as stored. With `replaces`, nothing is changed if its Tag
 * is not one of these: somebody else has written a newer one.
 */
export function updateChapter(
  { chapterRepository, unitOfWork }: UpdateChapterDeps,
  {
    id,
    replaces,
    ...changes
  }: { id: string; replaces?: string[] } & Partial<Omit<Chapter, 'id'>>,
): Chapter | undefined {
  return unitOfWork.run(() => {
    const before = chapterRepository.getById(id);
    if (before && replaces && !replaces.includes(before.association)) {
      return before;
    }
    return chapterRepository.update(id, changes);
  });
}
