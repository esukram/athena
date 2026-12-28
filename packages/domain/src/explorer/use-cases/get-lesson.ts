import type { QuestionRepository } from '../../curriculum/ports.js';
import type { ExplorerLessonRepository } from '../ports.js';
import { sourceTextOf } from '../source-text.js';
import type { ExplorerLessonView } from '../types.js';

export interface GetLessonDeps {
  lessonRepository: ExplorerLessonRepository;
  questionRepository: QuestionRepository;
}

export function getLesson(
  { lessonRepository, questionRepository }: GetLessonDeps,
  { chapterId }: { chapterId: string },
): ExplorerLessonView | null {
  const lesson = lessonRepository.getByChapterId(chapterId);
  if (!lesson) return null;
  const current = sourceTextOf(questionRepository.getByChapterId(chapterId));
  return {
    title: lesson.title,
    intro: lesson.intro,
    isStale: lesson.sourceText !== current,
  };
}
