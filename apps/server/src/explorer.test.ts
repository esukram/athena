import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type AppContext, appRouter } from '@athena/api';
import {
  type ExplorerStatus,
  GenerationError,
  type Illustrator,
  type LessonDrafter,
  type Question,
  importDraft,
  scheduleDraft,
  sourceTextOf,
} from '@athena/domain';

import {
  createExplorerLessonRepository,
  createGenerationBudget,
  createIllustrationRepository,
  createLessonDraftRepository,
  createPictureProposalRepository,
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
let importIntro: (intro: string) => ReturnType<typeof importDraft>;
let lectureId: string;
let first: Question;
const draft = vi.fn<LessonDrafter['draft']>();
const recheck = vi.fn(async () => {});
const illustrator = {
  plan: vi.fn<Illustrator['plan']>(),
  paint: vi.fn<Illustrator['paint']>(),
  label: vi.fn<Illustrator['label']>(),
};
const files = new Map<string, Uint8Array>();

const lesson = { title: 'Embolie', intro: 'Etwas verstopft ein Gefäß.' };
const cards = async () =>
  sourceTextOf(await api.questions.getQuestions({ chapterId }));

beforeEach(async () => {
  const db = new Database(':memory:');
  runMigrations(db);
  status = 'ready';
  draft.mockReset();
  Object.values(illustrator).forEach((mock) => mock.mockReset());
  files.clear();
  recheck.mockReset();
  const deps = {
    chapterRepository: createChapterRepository(db),
    questionRepository: createQuestionRepository(db),
    lessonRepository: createExplorerLessonRepository(db),
    draftRepository: createLessonDraftRepository(db),
    illustrationRepository: createIllustrationRepository(db),
    proposalRepository: createPictureProposalRepository(db),
    pictureFiles: {
      save: async (id: string, image: Uint8Array) => void files.set(id, image),
      delete: async (id: string) => void files.delete(id),
    },
    unitOfWork: createUnitOfWork(db),
  };
  importIntro = (intro) =>
    importDraft(deps, {
      chapterId,
      title: 'Import',
      intro,
      cards: [
        { question: 'Was?', answer: 'a' },
        { question: 'Wie?', answer: 'a' },
      ],
    });
  const explorerAccess = { status: () => status, recheck };
  worker = createExplorerWorker(
    explorerAccess,
    { warn: vi.fn(), error: vi.fn() },
    {
      ...deps,
      drafter: { draft },
      illustrator,
      budget: createGenerationBudget(db, { text: 50, picture: 20 }),
    },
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
  chapterId = (await api.chapters.createChapter({ lectureId })).id;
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
      picture: null,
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
      { text: 'Ohne Beleg.', quote: '' },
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
          { text: 'Ohne Beleg.', quote: null },
        ],
      },
    });
    // A passage that has gone from the cards no longer counts as found.
    status = 'off'; // Otherwise the change would schedule a new draft.
    await api.questions.updateQuestion({ id: first.id, question: 'Wer?' });
    status = 'ready';
    expect((await getDraft()).draft).toMatchObject({
      isStale: true,
      text: { sentences: [{ quote: null }, { quote: null }, { quote: null }] },
    });
    expect(await api.explorer.getReviewList({ lectureId })).toEqual({
      chapterIds: [chapterId],
      nextDueAt: null,
    });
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

  it('does not hold up a picture while texts have to wait', async () => {
    draft.mockRejectedValue(new GenerationError('unavailable'));
    illustrator.plan.mockRejectedValue(new GenerationError('refused'));
    await api.explorer.requestDraft({ chapterId });
    await vi.waitFor(() => expect(recheck).toHaveBeenCalled());
    await new Promise(setImmediate);

    const sourceText = await cards();
    await api.explorer.saveLesson({ chapterId, ...lesson, sourceText });

    await vi.waitFor(() => expect(illustrator.plan).toHaveBeenCalled());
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

describe('Imported intros', () => {
  it('become drafts without sources, and never replace anything', async () => {
    expect(importIntro('Alt')).toBe('imported');
    expect((await api.explorer.getDraft({ chapterId })).draft).toEqual({
      state: 'ready',
      isStale: false,
      error: null,
      text: { title: 'Import', sentences: [{ text: 'Alt' }] },
    });
    expect(importIntro('Neu')).toBe('kept-existing');

    // A changed card marks it as outdated, but must not take it away.
    await api.questions.updateQuestion({ id: first.id, answer: 'neu' });
    expect((await api.explorer.getDraft({ chapterId })).draft).toMatchObject({
      state: 'ready',
      isStale: true,
      text: { sentences: [{ text: 'Alt' }] },
    });

    await api.explorer.saveLesson({
      chapterId,
      ...lesson,
      sourceText: await cards(),
    });
    expect(importIntro('Neu')).toBe('kept-existing');
    expect((await api.explorer.getDraft({ chapterId })).draft).toBeNull();

    await api.chapters.deleteChapter({ id: chapterId });
    expect(importIntro('Neu')).toBe('unknown-chapter');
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

describe('Explorer pictures', () => {
  const plan = { prompt: 'One artery', alt: 'Eine Arterie' };
  const labels = [{ x: 10, y: 20, name: 'Wand', text: 'Die Gefäßwand.' }];
  const image = new Uint8Array([1, 2, 3]);
  const getPicture = (id = chapterId) =>
    api.explorer.getPicture({ chapterId: id });
  const accept = async (id = chapterId) =>
    api.explorer.saveLesson({
      chapterId: id,
      ...lesson,
      sourceText: sourceTextOf(
        await api.questions.getQuestions({ chapterId: id }),
      ),
    });
  const settled = async (id = chapterId) => {
    await vi.waitFor(async () => {
      const { proposal } = await getPicture(id);
      expect(proposal && proposal.state !== 'waiting').toBe(true);
    });
    return getPicture(id);
  };
  const shown = async (id = chapterId) =>
    (await api.explorer.getLesson({ chapterId: id }))?.picture;

  beforeEach(() => {
    illustrator.plan.mockResolvedValue(plan);
    illustrator.paint.mockResolvedValue(image);
    illustrator.label.mockResolvedValue(labels);
  });

  it('paints one after the text is accepted, and shows it once accepted', async () => {
    await accept();
    const { proposal } = await settled();
    const picture = { id: expect.any(String), alt: 'Eine Arterie', labels };
    expect(proposal).toEqual({
      state: 'ready',
      isNewWanted: false,
      isBulk: false,
      picture,
      error: null,
    });
    expect([...files]).toEqual([[proposal?.picture?.id, image]]);
    expect(illustrator.label.mock.lastCall?.slice(1)).toEqual([
      image,
      plan.alt,
    ]);
    expect(await shown()).toBeNull();
    expect(
      (await api.explorer.getReviewList({ lectureId })).chapterIds,
    ).toEqual([chapterId]);

    await api.explorer.savePicture({
      chapterId,
      illustrationId: proposal!.picture!.id,
      alt: 'Korrigiert',
      labels: [],
    });
    expect(await shown()).toEqual({
      ...picture,
      alt: 'Korrigiert',
      labels: [],
    });

    // Accepting the text again must not buy another one.
    await accept();
    await new Promise(setImmediate);
    expect((await getPicture()).proposal).toBeNull();
    expect(illustrator.paint).toHaveBeenCalledTimes(1);
  });

  it('proposes an accepted picture for another chapter, but shows it only there', async () => {
    await accept();
    const first = (await settled()).proposal!.picture!;
    await api.explorer.savePicture({
      chapterId,
      illustrationId: first.id,
      alt: first.alt,
      labels,
    });

    const second = (await api.chapters.createChapter({ lectureId })).id;
    await api.questions.createQuestion({
      chapterId: second,
      question: 'Q',
      answer: 'A',
      order: 0,
    });
    illustrator.plan.mockResolvedValue({ reuseId: first.id });
    await accept(second);

    expect(await settled(second)).toMatchObject({
      proposal: { state: 'ready', picture: { id: first.id } },
      placeCount: 1,
    });
    expect(illustrator.plan.mock.lastCall?.[1]).toMatchObject([
      { id: first.id },
    ]);
    expect(illustrator.paint).toHaveBeenCalledTimes(1);
    expect(await shown(second)).toBeNull();

    // Turning the proposal down leaves the first chapter alone.
    await api.explorer.discardPicture({ chapterId: second });
    expect(files.has(first.id)).toBe(true);
    expect(await shown()).toMatchObject({ id: first.id });
  });

  it('paints one for a single question, apart from the one of the chapter', async () => {
    const place = { chapterId, questionId: first.id };
    const pictures = async () =>
      (await api.explorer.getQuestionPictures({ chapterId })).pictures;
    await accept();
    const ofChapter = (await settled()).proposal!.picture!;

    await api.explorer.requestPicture({ ...place, isNewWanted: false });
    await vi.waitFor(async () =>
      expect((await pictures())[first.id]?.proposal?.state).toBe('ready'),
    );
    // Asking again, such as from another tab, must not pay again.
    await api.explorer.requestPicture({ ...place, isNewWanted: false });
    expect((await pictures())[first.id].proposal?.state).toBe('ready');
    expect(illustrator.plan.mock.lastCall?.[0]).toMatchObject([
      { id: first.id },
    ]);
    const proposed = (await pictures())[first.id].proposal!.picture!;
    await api.explorer.savePicture({
      ...place,
      illustrationId: proposed.id,
      alt: proposed.alt,
      labels,
    });
    expect(await pictures()).toEqual({
      [first.id]: { current: proposed, proposal: null, placeCount: 1 },
    });
    // The chapter still has its own proposal and shows nothing yet.
    expect((await getPicture()).proposal?.picture?.id).toBe(ofChapter.id);
    expect(await shown()).toBeNull();

    // Removing the intro leaves it alone, deleting the question does not.
    await api.explorer.deleteLesson({ chapterId });
    expect(Object.keys(await pictures())).toEqual([first.id]);
    await api.questions.deleteQuestion({ id: first.id });
    expect(await pictures()).toEqual({});
  });

  it('makes all missing pictures beyond the daily limit, once confirmed', async () => {
    const [, second] = await api.questions.getQuestions({ chapterId });
    const pictures = async () =>
      (await api.explorer.getQuestionPictures({ chapterId })).pictures;
    const stateOf = async (id: string) => (await pictures())[id]?.proposal;
    const settle = (id: string) =>
      vi.waitFor(async () =>
        expect((await stateOf(id))?.state).not.toBe('waiting'),
      );
    const place = { chapterId, questionId: first.id };
    for (let i = 0; i < 20; i++) {
      await api.explorer.requestPicture({ ...place, isNewWanted: true });
      await settle(first.id);
    }
    await api.explorer.requestPicture({ ...place, isNewWanted: true });
    await vi.waitFor(async () =>
      expect(
        (await api.explorer.getQuestionPictures({ chapterId })).pauseReason,
      ).toBe('daily-limit'),
    );

    const third = await api.questions.createQuestion({
      chapterId,
      question: 'Überblick',
      answer: 'a',
      order: 2,
    });
    let pauseReason: string | null = null;
    illustrator.plan
      .mockResolvedValueOnce(plan)
      .mockImplementationOnce(async () => {
        pauseReason = worker.pauseReason('picture');
        return null;
      });
    const missing = {
      chapterId,
      questionIds: [first.id, second.id, third.id],
    };
    await api.explorer.requestMissingPictures(missing);
    await settle(third.id);

    // The first one is not missing: it still waits for tomorrow, and says so.
    expect(pauseReason).toBe('daily-limit');
    expect(await stateOf(first.id)).toMatchObject({
      state: 'waiting',
      isBulk: false,
    });
    expect((await stateOf(second.id))?.state).toBe('ready');
    expect((await stateOf(third.id))?.error).toBe('unsuitable');
    // Neither the finished nor the needless one is asked for again.
    await api.explorer.requestMissingPictures(missing);
    expect(await stateOf(second.id)).toMatchObject({ state: 'ready' });
    expect(await stateOf(third.id)).toMatchObject({ error: 'unsuitable' });
    expect(illustrator.paint).toHaveBeenCalledTimes(21);
  });

  it('takes a limit of 0 at its word', () => {
    const db = new Database(':memory:');
    runMigrations(db);
    const budget = createGenerationBudget(db, { text: 1, picture: 0 });
    expect(budget.take('picture')).toBe(false);
    expect(budget.take('text')).toBe(true);
  });

  it('refuses a picture for a question of another chapter', async () => {
    const other = (await api.chapters.createChapter({ lectureId })).id;
    await expect(
      api.explorer.requestPicture({
        chapterId: other,
        questionId: first.id,
        isNewWanted: false,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('deletes a picture that is turned down', async () => {
    await accept();
    await settled();
    await api.explorer.discardPicture({ chapterId });
    expect(files.size).toBe(0);
    expect(await getPicture()).toMatchObject({ current: null, proposal: null });

    // The author has decided: accepting the text again asks for no other one.
    await accept();
    await new Promise(setImmediate);
    expect((await getPicture()).proposal).toBeNull();
    expect(illustrator.paint).toHaveBeenCalledTimes(1);
  });

  it('keeps nothing of a picture that was dropped while being painted', async () => {
    const { promise, resolve } = Promise.withResolvers<Uint8Array>();
    illustrator.paint.mockReturnValue(promise);
    await accept();
    await vi.waitFor(() => expect(illustrator.paint).toHaveBeenCalled());
    await api.explorer.discardPicture({ chapterId });
    resolve(image);
    await new Promise(setImmediate);
    expect(files.size).toBe(0);
    expect((await getPicture()).proposal).toBeNull();
  });

  it('keeps a picture whose labels failed', async () => {
    illustrator.label.mockRejectedValue(new GenerationError('failed'));
    await accept();
    expect((await settled()).proposal).toMatchObject({
      state: 'ready',
      picture: { labels: [] },
    });
  });

  it('never repeats a failed picture by itself, only on request', async () => {
    illustrator.paint.mockRejectedValueOnce(new GenerationError('refused'));
    await accept();
    expect((await settled()).proposal).toEqual({
      state: 'failed',
      isNewWanted: false,
      isBulk: false,
      picture: null,
      error: 'refused',
    });
    worker.wake();
    await new Promise(setImmediate);
    expect(illustrator.paint).toHaveBeenCalledTimes(1);

    await api.explorer.requestPicture({ chapterId, isNewWanted: false });
    expect((await settled()).proposal?.state).toBe('ready');
  });

  it('plans around what the safety filter refused, also after another failure', async () => {
    const blockedPrompts = () =>
      illustrator.plan.mock.calls.map((args) => args[3]);
    illustrator.paint
      .mockRejectedValueOnce(new GenerationError('refused'))
      .mockRejectedValueOnce(new GenerationError('failed'));
    await accept();
    await settled();
    illustrator.plan.mockResolvedValue({ ...plan, prompt: 'A cut block' });

    await api.explorer.requestPicture({ chapterId, isNewWanted: false });
    expect((await settled()).proposal?.error).toBe('failed');
    await api.explorer.requestPicture({ chapterId, isNewWanted: false });
    expect((await settled()).proposal?.state).toBe('ready');

    expect(blockedPrompts()).toEqual([null, plan.prompt, plan.prompt]);
  });

  it('reports a picture that was being painted when the server stopped', async () => {
    illustrator.paint.mockReturnValue(new Promise(() => {}));
    await accept();
    await vi.waitFor(() => expect(illustrator.paint).toHaveBeenCalled());
    worker.start(); // What a restarted server does first.
    expect((await getPicture()).proposal).toMatchObject({
      state: 'failed',
      error: 'interrupted',
    });
  });

  it('deletes an unaccepted picture whose chapter is gone after a restart', async () => {
    await accept();
    await settled();
    await api.chapters.deleteChapter({ id: chapterId });
    expect(files.size).toBe(1);
    worker.start();
    await vi.waitFor(() => expect(files.size).toBe(0));
  });
});
