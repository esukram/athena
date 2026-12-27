import type { ChapterRepository } from '../../curriculum/ports.js';
import type { Question } from '../../curriculum/types.js';
import type {
  ExplorerLessonRepository,
  LessonDraftRepository,
} from '../ports.js';
import { sourceTextOf } from '../source-text.js';

export interface ImportDraftDeps {
  chapterRepository: ChapterRepository;
  lessonRepository: ExplorerLessonRepository;
  draftRepository: LessonDraftRepository;
}

export interface ImportedIntro {
  chapterId: string;
  title: string;
  intro: string;
  /** The cards the intro was written for. If they changed, the author is told. */
  cards: Pick<Question, 'question' | 'answer'>[];
}

/**
 * Offers an intro written elsewhere as a draft. What an author has accepted, or
 * what is already on its way, stays as it is.
 */
export function importDraft(
  { chapterRepository, lessonRepository, draftRepository }: ImportDraftDeps,
  { chapterId, title, intro, cards }: ImportedIntro,
): 'imported' | 'unknown-chapter' | 'kept-existing' {
  if (!chapterRepository.getById(chapterId)) return 'unknown-chapter';
  if (
    lessonRepository.getByChapterId(chapterId) ||
    draftRepository.getByChapterId(chapterId)
  ) {
    return 'kept-existing';
  }
  draftRepository.save({
    chapterId,
    dueAt: null,
    isRequested: false,
    attempts: 0,
    text: { title, sentences: [{ text: intro }] },
    sourceText: sourceTextOf(cards),
    error: null,
  });
  return 'imported';
}
