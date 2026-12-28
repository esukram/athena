import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';

import { type AppContext, appRouter } from '@athena/api';
import {
  type ExplorerStatus,
  type Question,
  sourceTextOf,
} from '@athena/domain';

import { createExplorerLessonRepository } from './explorer-repositories.js';
import { runMigrations } from './migration.js';
import {
  createChapterRepository,
  createLectureRepository,
  createQuestionRepository,
} from './repositories.js';
import { createUnitOfWork } from './unit-of-work.js';

let status: ExplorerStatus;
let api: ReturnType<typeof appRouter.createCaller>;
let chapterId: string;
let lectureId: string;
let first: Question;

const lesson = { title: 'Embolie', intro: 'Etwas verstopft ein Gefäß.' };
const cards = async () =>
  sourceTextOf(await api.questions.getQuestions({ chapterId }));

beforeEach(async () => {
  const db = new Database(':memory:');
  runMigrations(db);
  status = 'ready';
  api = appRouter.createCaller({
    lectureRepository: createLectureRepository(db),
    chapterRepository: createChapterRepository(db),
    questionRepository: createQuestionRepository(db),
    lessonRepository: createExplorerLessonRepository(db),
    unitOfWork: createUnitOfWork(db),
    explorerAccess: { status: () => status },
  } as Partial<AppContext> as AppContext);

  lectureId = (
    await api.lectures.createLecture({ title: 'L', description: 'D' })
  ).id;
  chapterId = (await api.chapters.createChapter({ lectureId, order: 0 })).id;
  const add = (question: string, order: number) =>
    api.questions.createQuestion({ chapterId, question, answer: 'a', order });
  first = await add('Was?', 0);
  await add('Wie?', 1);
});

describe('Explorer lessons', () => {
  it('saves a lesson and names the chapter after it', async () => {
    expect(await api.explorer.getLesson({ chapterId })).toBeNull();

    await api.explorer.saveLesson({
      chapterId,
      ...lesson,
      sourceText: await cards(),
    });

    expect(await api.explorer.getLesson({ chapterId })).toEqual({
      ...lesson,
      isStale: false,
    });
    expect(await api.explorer.getLessonTitles({ lectureId })).toEqual({
      [chapterId]: 'Embolie',
    });
  });

  it('is stale only while the content of the cards differs', async () => {
    await api.explorer.saveLesson({
      chapterId,
      ...lesson,
      sourceText: await cards(),
    });
    const isStale = async () =>
      (await api.explorer.getLesson({ chapterId }))?.isStale;

    await api.questions.updateQuestion({
      id: first.id,
      isAnnotated: true,
      order: 5,
    });
    expect(await isStale()).toBe(false);

    await api.questions.updateQuestion({ id: first.id, answer: 'neu' });
    expect(await isStale()).toBe(true);

    await api.questions.updateQuestion({ id: first.id, answer: 'a' });
    expect(await isStale()).toBe(false);
  });

  it('refuses to save when the cards changed after the author saw them', async () => {
    const sourceText = await cards();
    await api.questions.updateQuestion({ id: first.id, answer: 'neu' });

    await expect(
      api.explorer.saveLesson({ chapterId, ...lesson, sourceText }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await api.explorer.getLesson({ chapterId })).toBeNull();
  });

  it('goes away with its chapter', async () => {
    await api.explorer.saveLesson({
      chapterId,
      ...lesson,
      sourceText: await cards(),
    });
    await api.chapters.deleteChapter({ id: chapterId });
    expect(await api.explorer.getLesson({ chapterId })).toBeNull();
  });

  it('answers nothing but its status without a valid key', async () => {
    status = 'off';
    await expect(api.explorer.getLesson({ chapterId })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(await api.explorer.getStatus()).toBe('off');
  });
});
