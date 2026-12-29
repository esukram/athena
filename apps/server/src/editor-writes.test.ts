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
  await api.chapters.createChapter({ id: chapterId, lectureId });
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
    const chapter = { id, lectureId };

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
        questions: [newQuestion(duplicate, 0), newQuestion(duplicate, 1)],
      }),
    ).rejects.toThrow();
    expect(await api.chapters.getChapters({ lectureId })).toEqual([]);
  });
});

describe('the position of a new chapter', () => {
  it('is the next free one, and a retry keeps it (#573)', async () => {
    const first = { id: randomUUID(), lectureId };
    const second = { id: randomUUID(), lectureId };
    await api.chapters.createChapter(first);
    await api.chapters.createChapter(second);

    expect(await api.chapters.createChapter(first)).toMatchObject({ order: 0 });
    expect(await api.chapters.getChapters({ lectureId })).toMatchObject([
      { ...first, order: 0 },
      { ...second, order: 1 },
    ]);
  });
});

describe('an update that names the texts it replaces (#555)', () => {
  it('keeps a newer question and returns it', async () => {
    const { chapterId, question } = await createCards();
    const { id, answer } = question;
    const newer = { question: 'Old', answer: 'Newer' };
    await api.questions.updateQuestion({ id, ...newer });
    contentChanged.mockReset();

    const known = [{ question: 'Old', answer }];
    const mine = { id, question: 'Mine', answer };
    expect(
      await api.questions.updateQuestion({ ...mine, replaces: known }),
    ).toMatchObject(newer);
    expect(await api.questions.getQuestions({ chapterId })).toMatchObject([
      newer,
    ]);
    expect(contentChanged).not.toHaveBeenCalled();

    expect(
      await api.questions.updateQuestion({
        ...mine,
        replaces: [...known, newer],
      }),
    ).toMatchObject(mine);
  });

  it('keeps a newer association and returns it', async () => {
    const { chapterId: id } = await createCards();
    await api.chapters.updateChapter({ id, association: 'Newer' });

    const mine = { id, association: 'Mine' };
    expect(
      await api.chapters.updateChapter({ ...mine, replaces: [''] }),
    ).toMatchObject({ association: 'Newer' });
    expect(
      await api.chapters.updateChapter({ ...mine, replaces: ['', 'Newer'] }),
    ).toMatchObject(mine);
  });
});

describe('a delete that names the texts it replaces (#579)', () => {
  it('keeps a newer question and returns it', async () => {
    const { chapterId, question } = await createCards();
    const { id, answer } = question;
    const known = [{ question: 'Old', answer }];
    const newer = { question: 'Old', answer: 'Newer' };
    await api.questions.updateQuestion({ id, ...newer });
    contentChanged.mockReset();

    expect(
      await api.questions.deleteQuestion({ id, replaces: known }),
    ).toMatchObject(newer);
    expect(await api.questions.getQuestions({ chapterId })).toHaveLength(1);
    expect(contentChanged).not.toHaveBeenCalled();

    expect(
      await api.questions.deleteQuestion({ id, replaces: [newer] }),
    ).toBeUndefined();
    expect(await api.questions.getQuestions({ chapterId })).toEqual([]);
    expect(contentChanged).toHaveBeenCalledExactlyOnceWith(chapterId);
  });
});

describe('the position of a new question (#580)', () => {
  it('is the next free one if it is taken, and a retry keeps it', async () => {
    const { chapterId, question } = await createCards();
    const add = (order: number, id = randomUUID()) =>
      api.questions.createQuestion({ id, chapterId, question: 'New', order });

    expect(await add(2)).toMatchObject({ order: 2 });
    const second = await add(2);
    expect(second).toMatchObject({ order: 3 });
    expect(await add(2, second.id)).toMatchObject({ order: 3 });
    // The question before it may have got its text later.
    expect(await add(1)).toMatchObject({ order: 1 });
    expect(
      (await api.questions.getQuestions({ chapterId })).map((q) => q.order),
    ).toEqual([question.order, 1, 2, 3]);
  });
});

describe('a chapter deleted in another tab (#589)', () => {
  it('is reported as missing, and can be created again with its ids', async () => {
    const { chapterId: id, question } = await createCards();
    expect(await api.chapters.getChapter({ id })).toMatchObject({ id });
    await api.chapters.deleteChapter({ id });

    expect(await api.chapters.getChapter({ id })).toBeNull();
    expect(
      await api.chapters.updateChapter({ id, association: 'Mine' }),
    ).toBeUndefined();
    const { chapterId, ...first } = question;
    expect(
      await api.chapters.createChapter({ id, lectureId, questions: [first] }),
    ).toMatchObject({ id, questions: [{ ...first, chapterId }] });
  });
});

describe('a lecture deleted in another tab (#602)', () => {
  it('is reported as missing when one of its chapters is created', async () => {
    const { chapterId: id } = await createCards();
    await api.lectures.deleteLecture({ id: lectureId });

    await expect(
      api.chapters.createChapter({ id, lectureId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('a retried create', () => {
  it('returns what is stored, without a copy or a change', async () => {
    const { chapterId, question } = await createCards();
    contentChanged.mockReset();

    const chapter = await api.chapters.createChapter({
      id: chapterId,
      lectureId,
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
