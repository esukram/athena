import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type AppContext, appRouter } from '@athena/api';

import { runMigrations } from './migration.js';
import {
  createChapterRepository,
  createLectureRepository,
  createQuestionRepository,
} from './repositories.js';
import { createUnitOfWork } from './unit-of-work.js';

const contentChanged = vi.fn();
let api: ReturnType<typeof appRouter.createCaller>;
let lectureId: string;

beforeEach(async () => {
  const db = new Database(':memory:');
  runMigrations(db);
  contentChanged.mockReset();
  api = appRouter.createCaller({
    lectureRepository: createLectureRepository(db),
    chapterRepository: createChapterRepository(db),
    questionRepository: createQuestionRepository(db),
    unitOfWork: createUnitOfWork(db),
    contentListener: { contentChanged },
  } as Partial<AppContext> as AppContext);
  lectureId = (
    await api.lectures.createLecture({ title: 'L', description: 'D' })
  ).id;
});

/** A Chapter with one Question, written with ids from the client. */
async function createCards() {
  const chapterId = randomUUID();
  const id = randomUUID();
  await api.chapters.createChapter({ id: chapterId, lectureId, order: 0 });
  const question = { id, chapterId, question: 'Old', answer: 'a', order: 0 };
  await api.questions.createQuestion(question);
  return { chapterId, question };
}

describe('a new chapter with its first questions', () => {
  const newQuestion = (id: string, order: number) => ({
    id,
    question: `Q${order}`,
    order,
  });

  it('is stored in one write, and a retry returns it unchanged', async () => {
    const id = randomUUID();
    const questions = [
      newQuestion(randomUUID(), 0),
      newQuestion(randomUUID(), 1),
    ];
    const chapter = { id, lectureId, order: 0 };

    const created = await api.chapters.createChapter({ ...chapter, questions });
    expect(created).toMatchObject({ ...chapter, questions });
    expect(contentChanged).toHaveBeenCalledExactlyOnceWith(id);

    const retried = await api.chapters.createChapter({
      ...chapter,
      questions: [newQuestion(randomUUID(), 2)],
    });
    expect(retried).toMatchObject({ ...chapter, questions });
    expect(await api.questions.getQuestions({ chapterId: id })).toHaveLength(2);
    expect(contentChanged).toHaveBeenCalledOnce();
  });

  it('is not stored at all if one of the questions fails', async () => {
    const duplicate = randomUUID();
    await expect(
      api.chapters.createChapter({
        lectureId,
        order: 0,
        questions: [newQuestion(duplicate, 0), newQuestion(duplicate, 1)],
      }),
    ).rejects.toThrow();
    expect(await api.chapters.getChapters({ lectureId })).toEqual([]);
  });
});

describe('a retried create', () => {
  it('returns what is stored, without a copy or a change', async () => {
    const { chapterId, question } = await createCards();
    contentChanged.mockReset();

    const chapter = await api.chapters.createChapter({
      id: chapterId,
      lectureId,
      order: 0,
      association: 'New',
    });
    expect(chapter).toMatchObject({ id: chapterId, association: '' });
    expect(await api.chapters.getChapters({ lectureId })).toHaveLength(1);

    const stored = await api.questions.createQuestion({
      ...question,
      question: 'New',
    });
    expect(stored).toMatchObject(question);
    expect(await api.questions.getQuestions({ chapterId })).toHaveLength(1);
    expect(contentChanged).not.toHaveBeenCalled();
  });
});

describe('a write that arrives after a newer attempt', () => {
  const writer = randomUUID();
  const late = { writeOrder: { writer, attempt: 0 } };
  const retry = { writeOrder: { writer, attempt: 1 } };
  const conflict = expect.objectContaining({ code: 'CONFLICT' });

  it('does not overwrite newer text or bring back a deleted question', async () => {
    const { chapterId, question } = await createCards();
    const { id } = question;

    await api.questions.updateQuestion({ id, question: 'New', ...retry });
    await expect(
      api.questions.updateQuestion({ id, question: 'Late', ...late }),
    ).rejects.toEqual(conflict);
    expect(await api.questions.getQuestions({ chapterId })).toMatchObject([
      { id, question: 'New' },
    ]);

    await api.questions.deleteQuestion({ id, ...retry });
    await expect(
      api.questions.createQuestion({ ...question, ...late }),
    ).rejects.toEqual(conflict);
    expect(await api.questions.getQuestions({ chapterId })).toEqual([]);

    // Other writers are not affected.
    await api.chapters.updateChapter({
      id: chapterId,
      association: 'Tag',
      writeOrder: { writer: randomUUID(), attempt: 0 },
    });
  });
});
