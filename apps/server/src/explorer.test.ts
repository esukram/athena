import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type AppContext, appRouter } from '@athena/api';
import {
  type ExplorerStatus,
  GenerationError,
  type LessonDrafter,
  type Question,
  scheduleDraft,
  sourceTextOf,
} from '@athena/domain';

import {
  createExplorerLessonRepository,
  createGenerationBudget,
  createLessonDraftRepository,
} from './explorer-repositories.js';
import { createExplorerWorker } from './explorer-worker.js';
import { runMigrations } from './migration.js';
import {
  createChapterRepository,
  createLectureRepository,
  createQuestionRepository,
} from './repositories.js';
import { createUnitOfWork } from './unit-of-work.js';

let status: ExplorerStatus;
let worker: ReturnType<typeof createExplorerWorker>;
let api: ReturnType<typeof appRouter.createCaller>;
let chapterId: string;
let lectureId: string;
let first: Question;
const draft = vi.fn<LessonDrafter['draft']>();
const recheck = vi.fn(async () => {});

const lesson = { title: 'Embolie', intro: 'Etwas verstopft ein Gefäß.' };
const cards = async () =>
  sourceTextOf(await api.questions.getQuestions({ chapterId }));

beforeEach(async () => {
  const db = new Database(':memory:');
  runMigrations(db);
  status = 'ready';
  draft.mockReset();
  recheck.mockReset();
  const deps = {
    chapterRepository: createChapterRepository(db),
    questionRepository: createQuestionRepository(db),
    lessonRepository: createExplorerLessonRepository(db),
    draftRepository: createLessonDraftRepository(db),
    unitOfWork: createUnitOfWork(db),
  };
  const explorerAccess = { status: () => status, recheck };
  worker = createExplorerWorker(
    explorerAccess,
    { warn: vi.fn(), error: vi.fn() },
    { ...deps, drafter: { draft }, budget: createGenerationBudget(db) },
    new AbortController().signal,
  );
  api = appRouter.createCaller({
    ...deps,
    explorerAccess,
    contentListener: {
      contentChanged: (id) =>
        scheduleDraft(
          { ...deps, explorerAccess },
          { chapterId: id, now: Date.now() },
        ),
    },
    explorerWorker: worker,
    lectureRepository: createLectureRepository(db),
  } as Partial<AppContext> as AppContext);

  lectureId = (
    await api.lectures.createLecture({ title: 'L', description: 'D' })
  ).id;
  chapterId = (await api.chapters.createChapter({ lectureId, order: 0 })).id;
  const add = (question: string, order: number) =>
    api.questions.createQuestion({ chapterId, question, answer: 'a', order });
  first = await add('Was?', 0);
  await add('Wie?', 1);
  // Adding the cards has scheduled a draft; the tests start without one.
  await api.explorer.discardDraft({ chapterId });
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

describe('Explorer drafts', () => {
  const text = {
    title: 'Embolie',
    sentences: [
      { text: 'Steht auf der Karte.', quote: 'Was?' },
      { text: 'Frei erfunden.', quote: 'Steht nirgends' },
    ],
  };
  const getDraft = () => api.explorer.getDraft({ chapterId });
  const settled = async () => {
    await vi.waitFor(async () =>
      expect((await getDraft()).draft?.state).not.toBe('waiting'),
    );
    return (await getDraft()).draft;
  };

  it('writes a requested draft and shows which quotes are real', async () => {
    draft.mockResolvedValue(text);
    await api.explorer.requestDraft({ chapterId });

    expect(await settled()).toEqual({
      state: 'ready',
      isStale: false,
      error: null,
      text: {
        title: 'Embolie',
        sentences: [
          { text: 'Steht auf der Karte.', quote: 'Was?' },
          { text: 'Frei erfunden.', quote: null },
        ],
      },
    });
    // A passage that has gone from the cards no longer counts as found.
    status = 'off'; // Otherwise the change would schedule a new draft.
    await api.questions.updateQuestion({ id: first.id, question: 'Wer?' });
    status = 'ready';
    expect((await getDraft()).draft).toMatchObject({
      isStale: true,
      text: { sentences: [{ quote: null }, { quote: null }] },
    });
    expect(await api.explorer.listDrafts({ lectureId })).toEqual([
      { chapterId, state: 'ready' },
    ]);
    // Learners see nothing of it until it is accepted, which settles it.
    expect(await api.explorer.getLesson({ chapterId })).toBeNull();
    await api.explorer.saveLesson({
      chapterId,
      ...lesson,
      sourceText: await cards(),
    });
    expect((await getDraft()).draft).toBeNull();
  });

  it('refuses to draft from cards without answers', async () => {
    for (const { id } of await api.questions.getQuestions({ chapterId })) {
      await api.questions.updateQuestion({ id, answer: ' ' });
    }
    await expect(
      api.explorer.requestDraft({ chapterId }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('drops an answer that comes after the draft was discarded', async () => {
    const { promise, resolve } = Promise.withResolvers<typeof text>();
    draft.mockReturnValue(promise);
    await api.explorer.requestDraft({ chapterId });
    await vi.waitFor(() => expect(draft).toHaveBeenCalled());

    await api.explorer.discardDraft({ chapterId });
    resolve(text);
    await new Promise(setImmediate);

    expect((await getDraft()).draft).toBeNull();
  });

  it('gives up at once when the provider refuses', async () => {
    draft.mockRejectedValue(new GenerationError('refused'));
    await api.explorer.requestDraft({ chapterId });
    expect(await settled()).toMatchObject({
      state: 'failed',
      error: 'refused',
    });
    expect(draft).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting, and does not hammer, while the provider is unavailable', async () => {
    draft.mockRejectedValue(new GenerationError('unavailable'));
    await api.explorer.requestDraft({ chapterId });
    await vi.waitFor(() => expect(recheck).toHaveBeenCalledTimes(1));
    await new Promise(setImmediate);

    await api.explorer.requestDraft({ chapterId });
    await new Promise(setImmediate);

    expect(draft).toHaveBeenCalledTimes(1);
    expect(await getDraft()).toMatchObject({
      draft: { state: 'waiting' },
      pauseReason: 'provider',
    });
  });

  it('stops at the daily limit', async () => {
    draft.mockResolvedValue(text);
    for (let i = 0; i < 50; i++) {
      await api.explorer.requestDraft({ chapterId });
      await settled();
    }
    await api.explorer.requestDraft({ chapterId });
    await vi.waitFor(async () =>
      expect((await getDraft()).pauseReason).toBe('daily-limit'),
    );
    expect(draft).toHaveBeenCalledTimes(50);
    expect((await getDraft()).draft?.state).toBe('waiting');
  });
});

describe('Automatic drafts', () => {
  const MINUTE = 60_000;
  const text = { title: 'T', sentences: [{ text: 'S', quote: 'Was?' }] };
  const state = async () =>
    (await api.explorer.getDraft({ chapterId })).draft?.state;
  const pass = async (minutes: number) => {
    await vi.advanceTimersByTimeAsync(minutes * MINUTE);
    worker.wake();
    await vi.advanceTimersByTimeAsync(1);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    draft.mockResolvedValue(text);
  });
  afterEach(() => vi.useRealTimers());

  it('writes one draft ten minutes after the last change', async () => {
    await api.questions.updateQuestion({ id: first.id, answer: 'b' });
    await pass(9);
    await api.questions.createQuestion({
      chapterId,
      question: 'Neu?',
      answer: 'c',
      order: 2,
    });
    await pass(9);
    expect(await state()).toBe('scheduled');
    expect(draft).not.toHaveBeenCalled();

    await pass(1);
    expect(await state()).toBe('ready');
    expect(draft).toHaveBeenCalledTimes(1);

    await api.questions.deleteQuestion({ id: first.id });
    expect(await state()).toBe('scheduled');
  });

  it('tries again after a minute, which is not a new schedule', async () => {
    draft.mockRejectedValueOnce(new GenerationError('failed'));
    await api.explorer.requestDraft({ chapterId });
    await pass(0);
    expect(await state()).toBe('waiting');
    await pass(1);
    expect(await state()).toBe('ready');
  });

  it('is not set off by annotating, sorting, moving or saving the same', async () => {
    await api.questions.updateQuestion({ id: first.id, isAnnotated: true });
    await api.questions.updateQuestion({
      id: first.id,
      question: 'Was?',
      answer: 'a ',
      order: 3,
    });
    await api.chapters.updateChapter({ id: chapterId, association: 'Tag' });
    expect(await state()).toBeUndefined();
  });

  it('costs nothing when the cards are back to what was accepted', async () => {
    await api.explorer.saveLesson({
      chapterId,
      ...lesson,
      sourceText: await cards(),
    });
    await api.explorer.requestDraft({ chapterId });
    await pass(0);
    expect(draft).toHaveBeenCalledTimes(1);

    await api.questions.updateQuestion({ id: first.id, answer: 'b' });
    await api.questions.updateQuestion({ id: first.id, answer: 'a' });
    await pass(10);
    expect(await state()).toBeUndefined();
    expect(draft).toHaveBeenCalledTimes(1);
  });

  it('records nothing, and drops what was pending, without a valid key', async () => {
    await api.questions.updateQuestion({ id: first.id, answer: 'b' });
    status = 'off';
    await api.questions.updateQuestion({ id: first.id, answer: 'c' });
    status = 'ready';
    expect(await state()).toBeUndefined();
  });
});
