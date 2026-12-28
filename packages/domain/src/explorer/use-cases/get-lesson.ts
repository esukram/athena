import type { QuestionRepository } from '../../curriculum/ports.js';
import type {
  ExplorerLessonRepository,
  IllustrationRepository,
} from '../ports.js';
import { sourceTextOf } from '../source-text.js';
import type { ExplorerLessonView } from '../types.js';
import { viewPicture } from './pictures.js';

export interface GetLessonDeps {
  lessonRepository: ExplorerLessonRepository;
  questionRepository: QuestionRepository;
  illustrationRepository: IllustrationRepository;
}

export function getLesson(
  {
    lessonRepository,
    questionRepository,
    illustrationRepository,
  }: GetLessonDeps,
  { chapterId }: { chapterId: string },
): ExplorerLessonView | null {
  const lesson = lessonRepository.getByChapterId(chapterId);
  if (!lesson) return null;
  const current = sourceTextOf(questionRepository.getByChapterId(chapterId));
  return {
    title: lesson.title,
    intro: lesson.intro,
    isStale: lesson.sourceText !== current,
    // It shows the topic, not the words of the cards, so it outlives a change.
    picture: viewPicture(illustrationRepository, lesson.illustrationId),
  };
}
