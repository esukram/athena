import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { getQueryKey } from '@trpc/react-query';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';

import type { AppRouter, Chapter, Question } from '@athena/api';

import { discardUnsavedChapters } from '../test/discardUnsavedChapters';
import { createTrpcTestWrapper, deferred } from '../test/trpcTestLink';
import { trpc } from '../utils/trpc';
import {
  SLOW_AFTER_MS,
  useChapterEditor,
  useUnsavedChapter,
} from './useChapterEditor';

type In = inferRouterInputs<AppRouter>;
type Out = inferRouterOutputs<AppRouter>;
type NewChapter = Out['chapters']['createChapter'];

const existingChapter: Chapter = {
  id: 'c1',
  lectureId: 'l1',
  association: 'Tag',
  order: 0,
};

/**
 * An in-memory backend for Lecture l1. Chapter c1 holds q1 and q2; c2 holds
 * q3. Every write is a spy whose next answer a test can hold or fail.
 */
function createBackend() {
  let lastId = 0;
  const chapters: Chapter[] = [
    { ...existingChapter },
    { id: 'c2', lectureId: 'l1', association: '', order: 1 },
  ];
  const questions: Question[] = [
    { id: 'q1', chapterId: 'c1', question: 'One', answer: 'A1', order: 0 },
    { id: 'q2', chapterId: 'c1', question: 'Two', answer: 'A2', order: 1 },
    { id: 'q3', chapterId: 'c2', question: 'Three', answer: '', order: 0 },
  ].map((q) => ({ ...q, isAnnotated: false }));

  /** Null once it is deleted. */
  let lecture: Out['lectures']['getLecture'] = {
    id: 'l1',
    title: 'Lecture',
    description: '',
    order: 0,
  };

  return {
    /** With its Chapters and their Questions, like the server. */
    deleteLecture: () => {
      lecture = null;
      chapters.length = 0;
      questions.length = 0;
    },
    lectures: {
      getLecture: vi.fn(() => lecture),
    },
    chapters: {
      getChapters: vi.fn(() => chapters),
      getChapter: vi.fn(
        ({ id }: In['chapters']['getChapter']) =>
          chapters.find((c) => c.id === id) ?? null,
      ),
      /** With its Questions, like the server. */
      deleteChapter: vi.fn(({ id }: In['chapters']['deleteChapter']) => {
        for (let i = questions.length - 1; i >= 0; i--) {
          if (questions[i].chapterId === id) questions.splice(i, 1);
        }
        const index = chapters.findIndex((c) => c.id === id);
        if (index !== -1) chapters.splice(index, 1);
        return index !== -1;
      }),
      createChapter: vi.fn(
        (
          input: In['chapters']['createChapter'],
        ): NewChapter | Promise<NewChapter> => {
          const { questions: first = [], ...rest } = input;
          const id = rest.id ?? `new-c${++lastId}`;
          // A repeated id returns what is stored, like the server.
          let chapter = chapters.find((c) => c.id === id);
          if (!chapter) {
            if (!lecture) {
              throw TRPCClientError.from({
                error: {
                  code: -32004,
                  message: 'Lecture not found: l1',
                  data: { code: 'NOT_FOUND' },
                },
              });
            }
            chapter = { association: '', ...rest, id, order: chapters.length };
            chapters.push(chapter);
            for (const q of first) {
              questions.push({
                id: `new-q${++lastId}`,
                answer: '',
                isAnnotated: false,
                ...q,
                chapterId: id,
              });
            }
          }
          return {
            ...chapter,
            questions: questions.filter((q) => q.chapterId === id),
          };
        },
      ),
      updateChapter: vi.fn(
        ({
          id,
          replaces,
          ...data
        }: In['chapters']['updateChapter']): Out['chapters']['updateChapter'] => {
          const chapter = chapters.find((c) => c.id === id);
          if (!chapter || replaces?.includes(chapter.association) === false) {
            return chapter;
          }
          return Object.assign(chapter, data);
        },
      ),
    },
    questions: {
      getQuestions: vi.fn(
        ({
          chapterId,
        }: In['questions']['getQuestions']): Question[] | Promise<Question[]> =>
          questions
            .filter((q) => q.chapterId === chapterId)
            .sort((a, b) => a.order - b.order),
      ),
      createQuestion: vi.fn(
        (
          input: In['questions']['createQuestion'],
        ): Question | Promise<Question> => {
          if (!chapters.some((c) => c.id === input.chapterId)) {
            throw new Error('FOREIGN KEY constraint failed');
          }
          const others = questions.filter(
            (q) => q.chapterId === input.chapterId,
          );
          const isTaken = others.some((q) => q.order === input.order);
          const question = {
            id: `new-q${++lastId}`,
            answer: '',
            isAnnotated: false,
            ...input,
            order: isTaken
              ? Math.max(...others.map((q) => q.order)) + 1
              : input.order,
          };
          questions.push(question);
          return question;
        },
      ),
      updateQuestion: vi.fn(
        ({
          id,
          replaces,
          ...data
        }: In['questions']['updateQuestion']):
          | Out['questions']['updateQuestion']
          | Promise<Out['questions']['updateQuestion']> => {
          const question = questions.find((q) => q.id === id);
          if (!question) return undefined;
          const isKnown = replaces?.some(
            (known) =>
              known.question === question.question &&
              known.answer === question.answer,
          );
          if (isKnown === false) return question;
          Object.assign(question, data);
          return question;
        },
      ),
      deleteQuestion: vi.fn(
        ({
          id,
          replaces,
        }: In['questions']['deleteQuestion']):
          | Out['questions']['deleteQuestion']
          | Promise<Out['questions']['deleteQuestion']> => {
          const index = questions.findIndex((q) => q.id === id);
          if (index === -1) return undefined;
          const { question, answer } = questions[index];
          const isKnown = replaces?.some(
            (known) => known.question === question && known.answer === answer,
          );
          if (isKnown === false) return questions[index];
          questions.splice(index, 1);
          return undefined;
        },
      ),
    },
  };
}

function renderEditor(backend = createBackend()) {
  const onAutoSaved = vi.fn();
  const { Wrapper, queryClient } = createTrpcTestWrapper(backend);
  const { result, rerender, unmount } = renderHook(
    ({ chapterId }: { chapterId?: string }) =>
      useChapterEditor({ lectureId: 'l1', chapterId, onAutoSaved }),
    { wrapper: Wrapper, initialProps: {} },
  );
  /** The open editor; fails the test if it is closed. */
  const edit = () => {
    const open = result.current.edit;
    if (!open) throw new Error('editor is not open');
    return open;
  };
  const questionTexts = () => edit().draft.questions.map((q) => q.question);
  return {
    result,
    /** Shows another Chapter on the page. */
    showChapter: (chapterId: string) => rerender({ chapterId }),
    unmount,
    edit,
    questionTexts,
    backend,
    onAutoSaved,
    queryClient,
  };
}

/** Holds the next update of a Question. Then it is stored. */
const holdUpdate = ({ questions }: ReturnType<typeof createBackend>) => {
  const held = deferred<void>();
  const store = questions.updateQuestion.getMockImplementation()!;
  questions.updateQuestion.mockImplementationOnce((input) =>
    held.promise.then(() => store(input)),
  );
  return held;
};

const never = () => new Promise<never>(() => {});

/** Lets the running write become slow. */
const waitUntilSlow = () =>
  act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));

/** Lets queued writes and their re-renders run. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

describe('useChapterEditor', () => {
  afterEach(discardUnsavedChapters);

  describe('a new Chapter', () => {
    it('is auto-saved when a Question is added, and save creates only the rest', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      act(() => result.current.openNew('First'));

      act(() => void edit().addQuestion());
      await waitFor(() => expect(onAutoSaved).toHaveBeenCalledTimes(1));
      expect(backend.chapters.createChapter).toHaveBeenCalledWith(
        expect.objectContaining({
          lectureId: 'l1',
          association: '',
          questions: [expect.objectContaining({ question: 'First' })],
        }),
      );

      const second = edit().draft.questions[1].key;
      act(() => edit().updateQuestion(second, { question: 'Second' }));
      await act(() => edit().save());

      expect(result.current.edit).toBeNull();
      expect(backend.chapters.createChapter).toHaveBeenCalledTimes(1);
      expect(
        backend.questions.createQuestion.mock.calls.map(([q]) => q.question),
      ).toEqual(['Second']);
      expect(backend.questions.updateQuestion).not.toHaveBeenCalled();
    });

    it('creates nothing twice when save overlaps an auto-save still creating the Chapter', async () => {
      const { edit, result, backend } = renderEditor();
      const chapterCreated = deferred<void>();
      const store = backend.chapters.createChapter.getMockImplementation()!;
      backend.chapters.createChapter.mockImplementationOnce((input) =>
        chapterCreated.promise.then(() => store(input)),
      );
      act(() => result.current.openNew('First'));

      act(() => void edit().addQuestion());
      await waitFor(() =>
        expect(backend.chapters.createChapter).toHaveBeenCalled(),
      );
      const [first, second] = edit().draft.questions;
      act(() => edit().updateQuestion(first.key, { answer: 'Answer' }));
      act(() => edit().updateQuestion(second.key, { question: 'Second' }));
      let saved!: Promise<void>;
      act(() => {
        saved = edit().save();
      });
      expect(edit().isSaving).toBe(true);

      chapterCreated.resolve();
      await act(() => saved);

      expect(result.current.edit).toBeNull();
      expect(backend.chapters.createChapter).toHaveBeenCalledTimes(1);
      const { id } = backend.chapters.createChapter.mock.calls[0][0];
      expect(backend.questions.createQuestion).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          chapterId: id,
          question: 'Second',
          order: 1,
        }),
      );
      expect(backend.questions.updateQuestion).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          id: first.key,
          question: 'First',
          answer: 'Answer',
        }),
      );
    });

    it('stays open when a Question is cleared while its create is in flight', async () => {
      const { edit, result, backend } = renderEditor();
      const chapterCreated = deferred<void>();
      const store = backend.chapters.createChapter.getMockImplementation()!;
      backend.chapters.createChapter.mockImplementationOnce((input) =>
        chapterCreated.promise.then(() => store(input)),
      );
      act(() => result.current.openNew('First'));
      act(() => void edit().addQuestion());
      await waitFor(() =>
        expect(backend.chapters.createChapter).toHaveBeenCalled(),
      );

      const [first, second] = edit().draft.questions;
      act(() => edit().updateQuestion(second.key, { question: 'Second' }));
      act(() => edit().updateQuestion(first.key, { question: '' }));
      let saved!: Promise<void>;
      act(() => {
        saved = edit().save();
      });
      chapterCreated.resolve();
      await act(() => saved);

      expect(edit()).toMatchObject({
        isSaving: false,
        saveFailed: false,
        missingTextKey: first.key,
      });
      expect(backend.questions.createQuestion).not.toHaveBeenCalled();
    });

    it('stays open after a failed save and retries only what is missing', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      act(() => result.current.openNew('First'));
      act(() => void edit().addQuestion());
      await waitFor(() => expect(onAutoSaved).toHaveBeenCalled());
      const second = edit().draft.questions[1].key;
      act(() => edit().updateQuestion(second, { question: 'Second' }));

      backend.questions.createQuestion.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      await act(() => edit().save());
      expect(edit()).toMatchObject({ isSaving: false, saveFailed: true });
      expect(edit().draft.questions).toHaveLength(2);

      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(backend.chapters.createChapter).toHaveBeenCalledTimes(1);
      expect(
        backend.questions.createQuestion.mock.calls.map(([q]) => q.question),
      ).toEqual(['Second', 'Second']);
    });

    it('creates the Chapter with its Question in one request, also after a failure (#503)', async () => {
      const { edit, result, backend } = renderEditor();
      backend.chapters.createChapter.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      act(() => result.current.openNew('First'));

      await act(() => edit().save());
      expect(edit()).toMatchObject({ saveFailed: true, isDirty: true });

      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      const { calls } = backend.chapters.createChapter.mock;
      const { id } = calls[0][0];
      const questions = [{ question: 'First' }];
      expect(calls).toMatchObject([[{ id, questions }], [{ id, questions }]]);
      expect(backend.questions.createQuestion).not.toHaveBeenCalled();
    });

    it('loads the list again if the user gives up after a failure', async () => {
      const { edit, result, backend, queryClient } = renderEditor();
      const chaptersKey = getQueryKey(
        trpc.chapters.getChapters,
        { lectureId: 'l1' },
        'query',
      );
      queryClient.setQueryData(chaptersKey, []);
      const isInvalidated = () =>
        queryClient.getQueryState(chaptersKey)?.isInvalidated;
      backend.chapters.createChapter.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      act(() => result.current.openNew('First'));
      await act(() => edit().save());
      // Not while the editor is open: the page could drop it.
      expect(isInvalidated()).toBe(false);
      // The server may have stored it, and only the answer was lost.
      act(() => edit().close());
      expect(isInvalidated()).toBe(true);
    });

    it('saves a Tag changed after the Chapter was created', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      act(() => result.current.openNew('First'));
      act(() => edit().setTag('Old'));
      act(() => void edit().addQuestion());
      await waitFor(() => expect(onAutoSaved).toHaveBeenCalled());
      expect(backend.chapters.createChapter).toHaveBeenCalledWith(
        expect.objectContaining({ association: 'Old' }),
      );

      act(() => edit().setTag('New'));
      await act(() => edit().save());

      expect(backend.chapters.updateChapter).toHaveBeenCalledTimes(1);
      expect(backend.chapters.updateChapter).toHaveBeenCalledWith(
        expect.objectContaining({
          id: backend.chapters.createChapter.mock.calls[0][0].id,
          association: 'New',
        }),
      );
    });

    it('keeps a Question row identity when auto-save persists it (#297)', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      act(() => result.current.openNew('First'));
      const keyBefore = edit().draft.questions[0].key;

      act(() => void edit().addQuestion());
      await waitFor(() => expect(onAutoSaved).toHaveBeenCalled());

      expect(edit().draft.questions[0].key).toBe(keyBefore);
      act(() => edit().updateQuestion(keyBefore, { question: 'Renamed' }));
      await act(() => edit().save());
      expect(backend.questions.updateQuestion).toHaveBeenCalledWith(
        expect.objectContaining({ id: keyBefore, question: 'Renamed' }),
      );
      expect(backend.questions.createQuestion).not.toHaveBeenCalled();
    });

    it('deletes a Question on save that was removed while its create was in flight', async () => {
      const { edit, result, backend, questionTexts } = renderEditor();
      const chapterCreated = deferred<void>();
      const store = backend.chapters.createChapter.getMockImplementation()!;
      backend.chapters.createChapter.mockImplementationOnce((input) =>
        chapterCreated.promise.then(() => store(input)),
      );
      act(() => result.current.openNew('First'));
      act(() => void edit().addQuestion());
      await waitFor(() =>
        expect(backend.chapters.createChapter).toHaveBeenCalled(),
      );

      const [first, second] = edit().draft.questions;
      act(() => edit().updateQuestion(second.key, { question: 'Second' }));
      act(() => edit().deleteQuestion(first.key));
      expect(questionTexts()).toEqual(['Second']);

      chapterCreated.resolve();
      await settle();
      expect(backend.questions.deleteQuestion).not.toHaveBeenCalled();
      expect(edit().isDirty).toBe(true);

      await act(() => edit().save());
      expect(backend.questions.deleteQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          id: first.key,
        }),
      );
    });

    it('is dirty until an auto-save', async () => {
      const { edit, result, onAutoSaved } = renderEditor();
      act(() => result.current.openNew('First'));
      expect(edit().isDirty).toBe(true);

      act(() => void edit().addQuestion());
      await waitFor(() => expect(onAutoSaved).toHaveBeenCalled());
      expect(edit().isDirty).toBe(false);
    });
  });

  describe('an existing Chapter', () => {
    it('opens with its Questions once they have loaded', async () => {
      const { result, questionTexts, edit } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      expect(result.current.edit).toBeNull();

      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(questionTexts()).toEqual(['One', 'Two']);
      expect(edit()).toMatchObject({ isDirty: false, canSave: true });
      expect(edit().draft.tag).toBe('Tag');
    });

    it('opens and updates the page behind it, also if the browser wrongly reports to be offline', async () => {
      const { result, questionTexts, queryClient } = renderEditor();
      const key = getQueryKey(
        trpc.questions.getQuestions,
        { chapterId: 'c1' },
        'query',
      );
      queryClient.setQueryData(key, []);
      onlineManager.setOnline(false);
      try {
        act(() => result.current.openExisting(existingChapter));
        await waitFor(() => expect(result.current.edit).not.toBeNull());
      } finally {
        onlineManager.setOnline(true);
      }
      expect(questionTexts()).toEqual(['One', 'Two']);
      expect(queryClient.getQueryData(key)).toHaveLength(2);
    });

    it('opens no draft when loading the Questions fails, and can try again', async () => {
      const backend = createBackend();
      backend.questions.getQuestions.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      const { result, questionTexts } = renderEditor(backend);
      act(() => result.current.openExisting(existingChapter));

      await waitFor(() => expect(result.current.hasLoadFailed).toBe(true));
      expect(result.current.edit).toBeNull();

      act(() => result.current.openExisting(existingChapter));
      expect(result.current.hasLoadFailed).toBe(false);
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(questionTexts()).toEqual(['One', 'Two']);
    });

    it('writes nothing when a Question is added without changes', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());

      act(() => void edit().addQuestion());
      await settle();

      expect(onAutoSaved).not.toHaveBeenCalled();
      expect(backend.questions.updateQuestion).not.toHaveBeenCalled();
      expect(backend.questions.createQuestion).not.toHaveBeenCalled();
    });

    it('saves only the Questions that changed', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());

      const second = edit().draft.questions[1].key;
      act(() => edit().updateQuestion(second, { question: ' Two! ' }));
      await act(() => edit().save());

      expect(backend.chapters.createChapter).not.toHaveBeenCalled();
      expect(backend.chapters.updateChapter).not.toHaveBeenCalled();
      expect(backend.questions.updateQuestion).toHaveBeenCalledTimes(1);
      expect(backend.questions.updateQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'q2',
          question: 'Two!',
          answer: 'A2',
        }),
      );
    });

    it('does not save while a saved Question has no text, but skips a new blank one', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      const second = edit().draft.questions[1].key;
      act(() => void edit().addQuestion());
      expect(edit()).toMatchObject({
        canSave: true,
        missingTextKey: undefined,
      });

      act(() =>
        edit().updateQuestion(second, { question: ' ', answer: 'New' }),
      );
      expect(edit()).toMatchObject({ canSave: false, missingTextKey: second });
      await act(() => edit().save());
      expect(result.current.edit).not.toBeNull();
      expect(backend.questions.updateQuestion).not.toHaveBeenCalled();

      act(() => edit().updateQuestion(second, { question: 'Two' }));
      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(backend.questions.updateQuestion).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          id: 'q2',
          question: 'Two',
          answer: 'New',
        }),
      );
      expect(backend.questions.createQuestion).not.toHaveBeenCalled();
    });

    it('keeps the answer of a new Question without text', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      const first = edit().draft.questions[0].key;

      act(() => void edit().addQuestion());
      const added = edit().draft.questions[2].key;
      expect(edit()).toMatchObject({ isDirty: false, canSave: true });
      act(() => edit().updateQuestion(added, { answer: 'Answer' }));

      // An auto-save skips the Question, but must not count it as saved.
      act(() => edit().updateQuestion(first, { question: 'One!' }));
      act(() => void edit().addQuestion());
      await waitFor(() =>
        expect(backend.questions.updateQuestion).toHaveBeenCalled(),
      );
      await settle();
      expect(onAutoSaved).not.toHaveBeenCalled();
      expect(edit()).toMatchObject({
        isDirty: true,
        canSave: false,
        missingTextKey: added,
      });
      await act(() => edit().save());
      expect(result.current.edit).not.toBeNull();

      act(() => edit().updateQuestion(added, { question: 'New' }));
      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(backend.questions.createQuestion).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          chapterId: 'c1',
          question: 'New',
          answer: 'Answer',
          order: 2,
        }),
      );
    });

    it('is dirty after an auto-save when its edit was undone in the meantime', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      const updated = deferred<void>();
      const persist = backend.questions.updateQuestion.getMockImplementation()!;
      backend.questions.updateQuestion.mockImplementationOnce((input) =>
        updated.promise.then(() => persist(input)),
      );
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      const first = edit().draft.questions[0].key;
      act(() => edit().updateQuestion(first, { answer: 'Changed' }));
      act(() => void edit().addQuestion());
      await waitFor(() =>
        expect(backend.questions.updateQuestion).toHaveBeenCalled(),
      );

      act(() => edit().updateQuestion(first, { answer: 'A1' }));
      expect(edit().isAutoSaving).toBe(true);

      updated.resolve();
      await waitFor(() => expect(onAutoSaved).toHaveBeenCalled());
      expect(edit()).toMatchObject({ isAutoSaving: false, isDirty: true });
    });

    it('drops the cached question counts after a write', async () => {
      const { edit, result, queryClient } = renderEditor();
      const countsKey = getQueryKey(
        trpc.questions.getQuestionCountsPerChapter,
        { lectureId: 'l1' },
        'query',
      );
      queryClient.setQueryData(countsKey, { c1: 0 });
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());

      act(() =>
        edit().updateQuestion(edit().draft.questions[0].key, { answer: 'A' }),
      );
      await act(() => edit().save());

      expect(queryClient.getQueryData(countsKey)).toBeUndefined();
    });

    it('keeps a removed Question when the editor is closed without saving', async () => {
      const { edit, result, backend, questionTexts } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());

      act(() => edit().deleteQuestion(edit().draft.questions[0].key));
      expect(questionTexts()).toEqual(['Two']);
      expect(edit().isDirty).toBe(true);
      act(() => edit().close());
      act(() => result.current.openExisting(existingChapter));

      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(questionTexts()).toEqual(['One', 'Two']);
      expect(backend.questions.deleteQuestion).not.toHaveBeenCalled();
    });

    it('deletes a removed Question on save, not on auto-save', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());

      act(() => edit().deleteQuestion(edit().draft.questions[1].key));
      act(() => edit().setTag('New tag'));
      act(() => void edit().addQuestion());
      // q2 still holds order 1 on the server.
      expect(edit().draft.questions[1].order).toBe(2);
      await waitFor(() => expect(onAutoSaved).toHaveBeenCalled());
      expect(backend.questions.deleteQuestion).not.toHaveBeenCalled();
      expect(edit().isDirty).toBe(true);

      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(backend.questions.deleteQuestion.mock.calls).toMatchObject([
        [{ id: 'q2' }],
      ]);
    });

    it('deletes the only Question with content on save', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting({ ...existingChapter, id: 'c2' }));
      await waitFor(() => expect(result.current.edit).not.toBeNull());

      act(() => void edit().addQuestion());
      act(() => edit().deleteQuestion(edit().draft.questions[0].key));
      expect(edit().canSave).toBe(true);
      await act(() => edit().save());

      expect(result.current.edit).toBeNull();
      expect(backend.questions.deleteQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'q3',
        }),
      );
    });

    it('deletes nothing when another write of the save fails', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      backend.questions.updateQuestion.mockImplementationOnce(() => {
        throw new Error('offline');
      });

      const [first, second] = edit().draft.questions;
      act(() => edit().deleteQuestion(first.key));
      act(() => edit().updateQuestion(second.key, { answer: 'New' }));
      await act(() => edit().save());
      expect(edit().saveFailed).toBe(true);
      expect(backend.questions.deleteQuestion).not.toHaveBeenCalled();

      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(backend.questions.deleteQuestion).toHaveBeenCalledTimes(1);
    });

    it('stays open when a delete fails, and save retries it', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      backend.questions.deleteQuestion.mockImplementationOnce(() => {
        throw new Error('offline');
      });

      act(() => edit().deleteQuestion(edit().draft.questions[0].key));
      await act(() => edit().save());
      expect(edit()).toMatchObject({ isSaving: false, saveFailed: true });

      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(backend.questions.deleteQuestion).toHaveBeenCalledTimes(2);
    });
  });

  describe('an existing Chapter without Questions (#520)', () => {
    it('saves a changed Tag, but no new Chapter without a Question', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openNew(''));
      act(() => edit().setTag('New'));
      expect(edit().canSave).toBe(false);

      backend.questions.getQuestions.mockReturnValueOnce([]);
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(edit().draft.tag).toBe('Tag'));
      act(() => edit().setTag('New'));
      expect(edit().canSave).toBe(true);
      await act(() => edit().save());

      expect(result.current.edit).toBeNull();
      expect(backend.chapters.updateChapter).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: 'c1', association: 'New' }),
      );
      expect(backend.questions.createQuestion).not.toHaveBeenCalled();
    });
  });

  describe('newer text from another tab or device (#555)', () => {
    /** Another tab saves after this one has opened the Chapter. */
    const openAndChangeElsewhere = async () => {
      const editor = renderEditor();
      const { result, backend } = editor;
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      backend.questions.updateQuestion({ id: 'q1', answer: 'Newer' });
      backend.chapters.updateChapter({ id: 'c1', association: 'Newer' });
      const stored = () => ({
        tag: backend.chapters.getChapters()[0].association,
        answer: (
          backend.questions.getQuestions({ chapterId: 'c1' }) as Question[]
        )[0].answer,
      });
      return { ...editor, stored };
    };

    it.each([
      { keep: 'mine', expected: 'Mine' },
      { keep: 'newer', expected: 'Newer' },
    ] as const)(
      'stays until the user has chosen to keep $keep',
      async ({ keep, expected }) => {
        const { edit, result, backend, stored } =
          await openAndChangeElsewhere();
        act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
        act(() => edit().setTag('Mine'));
        act(() => edit().deleteQuestion('q2'));
        await act(() => edit().save());

        expect(stored()).toEqual({ tag: 'Newer', answer: 'Newer' });
        expect(backend.questions.deleteQuestion).not.toHaveBeenCalled();
        expect(edit()).toMatchObject({ canSave: false, saveFailed: false });
        expect(edit().newer.tag).toBe('Newer');
        expect(edit().newer.questions.get('q1')).toMatchObject({
          question: 'One',
          answer: 'Newer',
        });

        act(() => edit().resolveTag(keep));
        expect(edit().canSave).toBe(false);
        act(() => edit().resolveQuestion('q1', keep));
        expect(edit().canSave).toBe(true);
        await act(() => edit().save());
        expect(result.current.edit).toBeNull();
        expect(stored()).toEqual({ tag: expected, answer: expected });
        expect(backend.questions.deleteQuestion).toHaveBeenCalledOnce();
      },
    );

    it('is not replaced by a save that waits for the auto-save that finds it', async () => {
      const { edit, stored, onAutoSaved } = await openAndChangeElsewhere();
      act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
      act(() => void edit().addQuestion());
      await act(() => edit().save());
      act(() => void edit().addQuestion());
      await settle();

      expect(stored().answer).toBe('Newer');
      expect(edit().newer.questions.has('q1')).toBe(true);
      expect(onAutoSaved).not.toHaveBeenCalled();
    });

    it('stays if it is the same as in a failed attempt to create the Chapter', async () => {
      const { edit, result, backend } = renderEditor();
      backend.chapters.createChapter.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      act(() => result.current.openNew('First'));
      await act(() => edit().save());
      const [{ key: id }] = edit().draft.questions;
      const change = async (text: string) => {
        act(() => edit().setTag(text));
        act(() => edit().updateQuestion(id, { answer: text }));
        act(() => void edit().addQuestion());
        await settle();
      };
      await change('Stored');

      const [{ id: chapterId }] = backend.chapters.createChapter.mock
        .calls[0] as [{ id: string }];
      backend.chapters.updateChapter({ id: chapterId, association: '' });
      backend.questions.updateQuestion({ id, answer: '' });
      await change('Mine');

      expect(edit().newer.tag).toBe('');
      expect(edit().newer.questions.get(id)).toMatchObject({ answer: '' });
    });

    it('is not confused with an own write whose answer got lost', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      const store = backend.questions.updateQuestion.getMockImplementation()!;
      backend.questions.updateQuestion.mockImplementationOnce((input) => {
        void store(input);
        throw new Error('connection lost');
      });
      act(() => edit().updateQuestion('q1', { answer: 'First try' }));
      await act(() => edit().save());
      expect(edit().saveFailed).toBe(true);

      act(() => edit().updateQuestion('q1', { answer: 'Second try' }));
      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
    });
  });

  describe('a Question deleted in one tab and changed in another (#579)', () => {
    const openExisting = async () => {
      const editor = renderEditor();
      const { result, backend } = editor;
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      const stored = () =>
        (backend.questions.getQuestions({ chapterId: 'c1' }) as Question[]).map(
          (q) => `${q.question}: ${q.answer}`,
        );
      return { ...editor, stored };
    };

    it.each([
      { keep: 'mine', expected: ['One: Mine', 'Two: A2'] },
      { keep: 'newer', expected: ['Two: A2'] },
    ] as const)(
      'asks before a text is lost that was deleted elsewhere, and keeps $keep',
      async ({ keep, expected }) => {
        const { edit, result, backend, stored } = await openExisting();
        backend.questions.deleteQuestion({ id: 'q1' });
        act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
        await act(() => edit().save());

        expect(edit()).toMatchObject({
          canSave: false,
          isDirty: true,
          saveFailed: false,
        });
        expect(edit().newer.questions.get('q1')?.conflict).toBe('deleted');
        expect(edit().draft.questions[0].answer).toBe('Mine');

        act(() => edit().resolveQuestion('q1', keep));
        await act(() => edit().save());
        expect(result.current.edit).toBeNull();
        expect(stored()).toEqual(expected);
      },
    );

    it.each([
      { keep: 'mine', expected: ['Two: A2'] },
      { keep: 'newer', expected: ['One: Newer', 'Two: A2'] },
    ] as const)(
      'brings a deleted Question back that was changed elsewhere, and keeps $keep',
      async ({ keep, expected }) => {
        const { edit, result, backend, questionTexts, stored } =
          await openExisting();
        backend.questions.updateQuestion({ id: 'q1', answer: 'Newer' });
        act(() => edit().deleteQuestion('q1'));
        await act(() => edit().save());

        expect(stored()).toEqual(['One: Newer', 'Two: A2']);
        expect(questionTexts()).toEqual(['One', 'Two']);
        expect(edit()).toMatchObject({
          canSave: false,
          isDirty: true,
          saveFailed: false,
        });
        expect(edit().newer.questions.get('q1')).toEqual({
          question: 'One',
          answer: 'Newer',
          conflict: 'changedButDeletedHere',
        });

        act(() => edit().resolveQuestion('q1', keep));
        await act(() => edit().save());
        expect(result.current.edit).toBeNull();
        expect(stored()).toEqual(expected);
      },
    );

    it.each([
      'before its update finds the newer text',
      'before the editor shows the newer text',
    ])('brings a Question back that was removed %s', async (time) => {
      const { edit, result, backend, stored } = await openExisting();
      backend.questions.updateQuestion({ id: 'q1', answer: 'Newer' });
      const first = holdUpdate(backend);
      const second = holdUpdate(backend);
      act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
      act(() => edit().updateQuestion('q2', { answer: 'Mine' }));
      act(() => void edit().addQuestion());
      await settle();
      // The editor shows the result of an auto-save once all of it is written.
      if (time.startsWith('before the editor')) {
        first.resolve();
        await settle();
      }
      act(() => edit().deleteQuestion('q1'));
      first.resolve();
      await act(async () => second.resolve());
      await act(() => edit().save());

      expect(stored()).toEqual(['One: Newer', 'Two: Mine']);
      expect(edit().newer.questions.get('q1')?.conflict).toBe(
        'changedButDeletedHere',
      );
      // The user has seen the text now, so the delete button is enough.
      act(() => edit().deleteQuestion('q1'));
      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(stored()).toEqual(['Two: Mine']);
    });

    it('shows a blank Question after the only one is given up', async () => {
      const { edit, result, backend, questionTexts, stored } =
        await openExisting();
      act(() => edit().deleteQuestion('q2'));
      backend.questions.deleteQuestion({ id: 'q1' });
      act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
      await act(() => edit().save());
      act(() => edit().resolveQuestion('q1', 'newer'));

      expect(questionTexts()).toEqual(['']);
      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(stored()).toEqual([]);
    });
  });

  describe('a Chapter deleted in another tab (#589)', () => {
    const openAndDeleteElsewhere = async () => {
      const editor = renderEditor();
      const { result, backend } = editor;
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      backend.chapters.deleteChapter({ id: 'c1' });
      const stored = () => ({
        tag: backend.chapters.getChapter({ id: 'c1' })?.association,
        questions: (
          backend.questions.getQuestions({ chapterId: 'c1' }) as Question[]
        ).map((q) => `${q.question}: ${q.answer}`),
      });
      return { ...editor, stored };
    };
    type Editor = Awaited<ReturnType<typeof openAndDeleteElsewhere>>;

    it.each([
      {
        change: 'the Tag',
        apply: ({ edit }: Editor) => edit().setTag('Mine'),
        expected: { tag: 'Mine', questions: ['One: A1', 'Two: A2'] },
      },
      {
        change: 'an answer',
        apply: ({ edit }: Editor) =>
          edit().updateQuestion('q1', { answer: 'Mine' }),
        expected: { tag: 'Tag', questions: ['One: Mine', 'Two: A2'] },
      },
      {
        change: 'a removed Question',
        apply: ({ edit }: Editor) => edit().deleteQuestion('q2'),
        expected: { tag: 'Tag', questions: ['One: A1'] },
      },
      {
        change: 'nothing new since the last auto-save',
        apply: () => {},
        expected: { tag: 'Tag', questions: ['One: A1', 'Two: A2'] },
      },
    ])(
      'is reported when $change is saved, and can be kept',
      async ({ apply, expected }) => {
        const editor = await openAndDeleteElsewhere();
        const { edit, result, stored } = editor;
        act(() => apply(editor));
        await act(() => edit().save());

        expect(edit()).toMatchObject({
          deleted: 'chapter',
          canSave: false,
          isDirty: true,
          isSaving: false,
          saveFailed: false,
          newer: { tag: undefined, questions: new Map() },
        });

        act(() => edit().keepChapter());
        expect(edit()).toMatchObject({
          deleted: null,
          canSave: true,
        });
        await act(() => edit().save());
        expect(result.current.edit).toBeNull();
        expect(stored()).toEqual(expected);
      },
    );

    it('is reported when an auto-save cannot store a new Question', async () => {
      const { edit, backend, onAutoSaved } = await openAndDeleteElsewhere();
      let added: string | undefined;
      act(() => {
        added = edit().addQuestion();
      });
      act(() => edit().updateQuestion(added!, { question: 'Three' }));
      act(() => void edit().addQuestion());
      await settle();
      expect(edit()).toMatchObject({
        deleted: 'chapter',
        saveFailed: false,
      });
      expect(onAutoSaved).not.toHaveBeenCalled();

      // Nothing is created before the user has chosen.
      act(() => void edit().addQuestion());
      await settle();
      expect(backend.chapters.createChapter).not.toHaveBeenCalled();
      expect(backend.questions.createQuestion).toHaveBeenCalledOnce();
    });

    it('is not reported if a write fails for another reason', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      const fail = () => {
        throw new Error('offline');
      };
      backend.questions.updateQuestion.mockImplementationOnce(fail);
      backend.chapters.getChapter.mockImplementationOnce(fail);
      act(() => edit().updateQuestion('q1', { answer: 'New' }));
      await act(() => edit().save());
      expect(edit()).toMatchObject({
        deleted: null,
        saveFailed: true,
        canSave: true,
      });
    });

    it('keeps the editor open while it is not known', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      backend.chapters.getChapter.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      act(() => edit().deleteQuestion('q2'));
      await act(() => edit().save());
      expect(edit()).toMatchObject({ saveFailed: true, canSave: true });
      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
    });

    it('is reported by the next try if it was not known at first', async () => {
      const { edit, backend } = await openAndDeleteElsewhere();
      backend.chapters.getChapter.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
      await act(() => edit().save());
      expect(edit()).toMatchObject({ saveFailed: true, canSave: true });
      await act(() => edit().save());
      expect(edit()).toMatchObject({
        saveFailed: false,
        deleted: 'chapter',
      });
    });

    it('gives the draft back if the user has left before it is found', async () => {
      const unsaved = renderHook(() => useUnsavedChapter()).result;
      const { edit, result, backend } = await openAndDeleteElsewhere();
      const updated = holdUpdate(backend);
      act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
      act(() => void edit().addQuestion());
      await settle();
      act(() => edit().close());
      await act(async () => updated.resolve());
      await settle();
      expect(unsaved.current).toMatchObject({ chapterId: 'c1', title: 'One' });

      act(() => result.current.openUnsaved('c1'));
      expect(edit()).toMatchObject({ deleted: 'chapter' });
      expect(edit().draft.questions[0].answer).toBe('Mine');
      // The user gives it up.
      act(() => edit().close());
      expect(unsaved.current).toBeNull();
    });
  });

  describe('an open editor that the page removes (#599)', () => {
    const openEditor = async () => {
      const unsaved = renderHook(() => useUnsavedChapter()).result;
      const editor = renderEditor();
      act(() => editor.result.current.openExisting(existingChapter));
      await waitFor(() => expect(editor.result.current.edit).not.toBeNull());
      return { ...editor, unsaved };
    };

    it('leaves its unsaved draft, which can be saved on another page', async () => {
      const { edit, unmount, unsaved, backend } = await openEditor();
      act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
      backend.chapters.deleteChapter({ id: 'c1' });
      act(() => unmount());
      expect(unsaved.current).toMatchObject({ chapterId: 'c1', title: 'One' });

      const next = renderEditor(backend);
      act(() => next.result.current.openUnsaved('c1'));
      expect(unsaved.current).toBeNull();
      expect(next.edit()).toMatchObject({ isRestored: true, isDirty: true });
      await act(() => next.edit().save());
      act(() => next.edit().keepChapter());
      await act(() => next.edit().save());
      expect(next.result.current.edit).toBeNull();
      expect(backend.questions.getQuestions({ chapterId: 'c1' })).toMatchObject(
        [{ answer: 'Mine' }, { answer: 'A2' }],
      );
    });

    it('leaves its draft also after the message about the deleted Chapter', async () => {
      const { edit, unmount, unsaved, backend } = await openEditor();
      act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
      backend.chapters.deleteChapter({ id: 'c1' });
      await act(() => edit().save());
      expect(edit()).toMatchObject({ deleted: 'chapter' });
      act(() => unmount());
      expect(unsaved.current).toMatchObject({ chapterId: 'c1' });
    });

    it('offers its draft at once while a save runs, until all is saved', async () => {
      const { edit, unmount, unsaved, backend } = await openEditor();
      const updated = holdUpdate(backend);
      act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
      act(() => void edit().save());
      await settle();
      act(() => unmount());
      expect(unsaved.current).toMatchObject({ chapterId: 'c1' });

      await act(async () => updated.resolve());
      await settle();
      expect(unsaved.current).toBeNull();
    });

    it('leaves nothing if nothing is unsaved, or the user has closed it', async () => {
      const unchanged = await openEditor();
      act(() => unchanged.unmount());
      expect(unchanged.unsaved.current).toBeNull();

      const closed = await openEditor();
      act(() => closed.edit().updateQuestion('q1', { answer: 'Mine' }));
      act(() => closed.edit().close());
      act(() => closed.unmount());
      expect(closed.unsaved.current).toBeNull();
    });
  });

  describe('a Lecture deleted in another tab (#602)', () => {
    const lectureDeleted = {
      deleted: 'lecture',
      canSave: false,
      isDirty: true,
      isSaving: false,
      saveFailed: false,
    };

    it('is reported when a new Chapter is saved, and nothing is sent again', async () => {
      const { edit, result, backend, questionTexts } = renderEditor();
      act(() => result.current.openNew('First'));
      backend.deleteLecture();
      await act(() => edit().save());
      expect(edit()).toMatchObject(lectureDeleted);
      expect(questionTexts()).toEqual(['First']);

      act(() => void edit().addQuestion());
      await settle();
      await act(() => edit().save());
      expect(edit()).toMatchObject(lectureDeleted);
      expect(backend.chapters.createChapter).toHaveBeenCalledOnce();
    });

    it('is reported by the first save of an existing Chapter', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      backend.deleteLecture();
      act(() => edit().updateQuestion('q1', { answer: 'Mine' }));
      await act(() => edit().save());
      expect(edit()).toMatchObject(lectureDeleted);
      expect(edit().draft.questions[0].answer).toBe('Mine');
    });

    it('is reported when it is deleted after the user has chosen to keep the Chapter', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      backend.chapters.deleteChapter({ id: 'c1' });
      act(() => edit().setTag('Mine'));
      await act(() => edit().save());
      act(() => edit().keepChapter());
      backend.deleteLecture();
      await act(() => edit().save());
      expect(edit()).toMatchObject(lectureDeleted);
    });
  });

  describe('Questions added in two tabs (#580)', () => {
    it('come after those of the other tab, in their own sequence', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      // The other tab leaves a gap, which the second Question must not fill.
      for (const order of [2, 4]) {
        backend.questions.createQuestion({
          chapterId: 'c1',
          question: `Other ${order}`,
          order,
        });
      }
      act(() => void edit().addQuestion());
      act(() => void edit().addQuestion());
      const [first, second] = edit().draft.questions.slice(2);
      act(() => edit().updateQuestion(first.key, { question: 'Mine 1' }));
      act(() => edit().updateQuestion(second.key, { question: 'Mine 2' }));
      await act(() => edit().save());

      expect(result.current.edit).toBeNull();
      const stored = backend.questions.getQuestions({
        chapterId: 'c1',
      }) as Question[];
      expect(stored.map((q) => [q.question, q.order])).toEqual([
        ['One', 0],
        ['Two', 1],
        ['Other 2', 2],
        ['Other 4', 4],
        ['Mine 1', 5],
        ['Mine 2', 6],
      ]);
      // The new position is no change that has to be written.
      expect(backend.questions.updateQuestion).not.toHaveBeenCalled();
    });

    it('keep their sequence after failed writes', async () => {
      const { edit, result, backend } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      for (const order of [2, 4]) {
        backend.questions.createQuestion({
          chapterId: 'c1',
          question: 'Other',
          order,
        });
      }
      act(() => void edit().addQuestion());
      act(() => void edit().addQuestion());
      await settle();
      const [first, second] = edit().draft.questions.slice(2);
      act(() => edit().updateQuestion(first.key, { question: 'Mine 1' }));
      act(() => edit().updateQuestion(second.key, { question: 'Mine 2' }));

      const fail = () => {
        throw new Error('offline');
      };
      const store = backend.questions.createQuestion.getMockImplementation()!;
      backend.questions.createQuestion
        .mockImplementationOnce(store)
        .mockImplementationOnce(fail);
      await act(() => edit().save());
      act(() => edit().updateQuestion(first.key, { answer: 'New' }));
      backend.questions.updateQuestion.mockImplementationOnce(fail);
      backend.questions.createQuestion.mockImplementationOnce(fail);
      await act(() => edit().save());
      await act(() => edit().save());

      expect(result.current.edit).toBeNull();
      const stored = backend.questions.getQuestions({
        chapterId: 'c1',
      }) as Question[];
      expect(stored.slice(-2).map((q) => q.question)).toEqual([
        'Mine 1',
        'Mine 2',
      ]);
    });
  });

  describe('the message about a failed save', () => {
    const openWithFailingUpdate = async () => {
      const editor = renderEditor();
      const { edit, result, backend } = editor;
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      backend.questions.updateQuestion.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      act(() => edit().updateQuestion('q1', { answer: 'New' }));
      return editor;
    };

    it.each(['save', 'addQuestion'] as const)(
      'appears when %s fails, and disappears after a successful auto-save',
      async (write) => {
        const { edit, backend } = await openWithFailingUpdate();
        act(() => void edit()[write]());
        await settle();
        expect(edit().saveFailed).toBe(true);

        const updated = holdUpdate(backend);
        // Neither a removal that waits for a save nor typing during the
        // auto-save must keep the message.
        act(() => edit().deleteQuestion('q2'));
        let added: string | undefined;
        act(() => {
          added = edit().addQuestion();
        });
        await settle();
        act(() => edit().updateQuestion(added!, { question: 'Typed' }));
        await act(async () => updated.resolve());
        await settle();
        expect(edit()).toMatchObject({ saveFailed: false, isDirty: true });
      },
    );

    it('stays after an auto-save that skips the Question whose write failed', async () => {
      const { edit } = await openWithFailingUpdate();
      act(() => void edit().addQuestion());
      await settle();
      act(() => edit().updateQuestion('q1', { question: '' }));
      act(() => void edit().addQuestion());
      await settle();
      act(() => edit().updateQuestion('q1', { question: 'One' }));
      expect(edit().saveFailed).toBe(true);
    });

    it('stays after an auto-save if a Question could not be deleted', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      backend.questions.deleteQuestion.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      act(() => edit().deleteQuestion('q2'));
      await act(() => edit().save());
      act(() => edit().updateQuestion('q1', { answer: 'New' }));
      act(() => void edit().addQuestion());
      await settle();
      expect(edit().saveFailed).toBe(true);
      expect(onAutoSaved).not.toHaveBeenCalled();
    });

    it('appears if a Question without text blocks the save after a failed auto-save', async () => {
      const { edit, result, backend } = renderEditor();
      const updated = holdUpdate(backend);
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      act(() => edit().updateQuestion('q1', { answer: 'New' }));
      act(() => void edit().addQuestion());
      await settle();
      act(() => void edit().save());
      act(() => edit().updateQuestion('q1', { question: '' }));
      await act(async () => updated.reject(new Error('offline')));
      await settle();
      expect(edit()).toMatchObject({ isSaving: false, saveFailed: true });
    });

    it('does not appear while a save waits for the auto-save that fails', async () => {
      const { edit, result, backend } = await openWithFailingUpdate();
      act(() => void edit().addQuestion());
      const retried = deferred<Question>();
      backend.questions.updateQuestion.mockImplementationOnce(
        () => retried.promise,
      );
      act(() => void edit().save());
      await settle();
      expect(backend.questions.updateQuestion).toHaveBeenCalledTimes(2);
      expect(edit()).toMatchObject({ isSaving: true, saveFailed: false });

      await act(async () =>
        retried.resolve({
          id: 'q1',
          chapterId: 'c1',
          question: 'One',
          answer: 'New',
          order: 0,
          isAnnotated: false,
        }),
      );
      await waitFor(() => expect(result.current.edit).toBeNull());
    });
  });

  describe('closing and reopening', () => {
    it('waits for the previous opening to finish writing before reloading the same Chapter', async () => {
      const { edit, result, backend } = renderEditor();
      const updated = deferred<void>();
      const persist = backend.questions.updateQuestion.getMockImplementation()!;
      backend.questions.updateQuestion.mockImplementationOnce((input) =>
        updated.promise.then(() => persist(input)),
      );
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      act(() => edit().setTag('Saved tag'));
      act(() =>
        edit().updateQuestion(edit().draft.questions[0].key, {
          answer: 'Saved after close',
        }),
      );
      act(() => void edit().addQuestion());
      await waitFor(() =>
        expect(backend.questions.updateQuestion).toHaveBeenCalledTimes(1),
      );
      act(() => edit().close());
      act(() => result.current.openExisting(existingChapter));
      await settle();
      expect(result.current.edit).toBeNull();
      expect(backend.questions.getQuestions).toHaveBeenCalledTimes(1);

      await act(async () => updated.resolve());
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(edit().draft.questions[0].answer).toBe('Saved after close');
      expect(edit().draft.tag).toBe('Saved tag');
      await act(() => edit().save());
      expect(backend.questions.updateQuestion).toHaveBeenCalledTimes(1);
    });

    it('ignores a late load for a Chapter that is no longer open', async () => {
      const backend = createBackend();
      const c1Loaded = deferred<Question[]>();
      backend.questions.getQuestions.mockImplementationOnce(
        () => c1Loaded.promise,
      );
      const { result, questionTexts, queryClient } = renderEditor(backend);

      act(() => result.current.openExisting(existingChapter));
      await waitFor(() =>
        expect(backend.questions.getQuestions).toHaveBeenCalled(),
      );
      act(() =>
        result.current.openExisting({
          id: 'c2',
          lectureId: 'l1',
          association: '',
          order: 1,
        }),
      );
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(questionTexts()).toEqual(['Three']);

      c1Loaded.resolve([]);
      await settle();
      expect(questionTexts()).toEqual(['Three']);
      // Its answer may be older than what the page has loaded since.
      const c1Key = getQueryKey(
        trpc.questions.getQuestions,
        { chapterId: 'c1' },
        'query',
      );
      expect(queryClient.getQueryData(c1Key)).toBeUndefined();
    });

    it('lets a write in flight finish after close without reopening the editor', async () => {
      const { edit, result, backend, onAutoSaved, questionTexts } =
        renderEditor();
      const chapterCreated = deferred<void>();
      const store = backend.chapters.createChapter.getMockImplementation()!;
      backend.chapters.createChapter.mockImplementationOnce((input) =>
        chapterCreated.promise.then(() => store(input)),
      );
      act(() => result.current.openNew('First'));
      act(() => void edit().addQuestion());
      act(() => edit().close());

      act(() => result.current.openNew('Another'));
      chapterCreated.resolve();
      await settle();

      expect(onAutoSaved).not.toHaveBeenCalled();
      expect(questionTexts()).toEqual(['Another']);
      expect(edit().isDirty).toBe(true);
    });
  });

  describe('a write that never ends', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('becomes slow, and a retry creates nothing twice', async () => {
      const { edit, result, backend } = renderEditor();
      const store = backend.chapters.createChapter.getMockImplementation()!;
      backend.chapters.createChapter.mockImplementationOnce((input) => {
        void store(input);
        return never();
      });
      act(() => result.current.openNew('First'));
      act(() => void edit().save());
      await settle();
      expect(edit()).toMatchObject({ isSaving: true, isSlow: false });

      await waitUntilSlow();
      expect(edit()).toMatchObject({ isSaving: true, isSlow: true });
      const { key } = edit().draft.questions[0];
      // Another tab adds a Question, which this editor must not delete.
      backend.questions.createQuestion.getMockImplementation()!({
        chapterId: backend.chapters.createChapter.mock.calls[0][0].id!,
        question: 'Other',
        order: 1,
      });
      act(() => edit().updateQuestion(key, { answer: 'Newer' }));
      await act(() => edit().save());

      expect(result.current.edit).toBeNull();
      const creates = backend.chapters.createChapter.mock.calls;
      const { id } = creates[0][0];
      expect(creates).toMatchObject([
        [{ id, questions: [{ id: key }], writeOrder: { attempt: 0 } }],
        [{ id, questions: [{ id: key }], writeOrder: { attempt: 1 } }],
      ]);
      expect(backend.questions.createQuestion).not.toHaveBeenCalled();
      expect(backend.questions.deleteQuestion).not.toHaveBeenCalled();
      // The server kept the text of the first attempt.
      expect(backend.questions.updateQuestion).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: key, answer: 'Newer' }),
      );
    });

    it('is no longer slow once it ends after all', async () => {
      const { edit, result, backend, onAutoSaved } = renderEditor();
      const updated = holdUpdate(backend);
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      const [first] = edit().draft.questions;
      act(() => edit().updateQuestion(first.key, { answer: 'New' }));
      act(() => void edit().addQuestion());
      await waitUntilSlow();
      expect(edit()).toMatchObject({ isSaving: false, isSlow: true });

      await act(async () => updated.resolve());
      await waitFor(() => expect(onAutoSaved).toHaveBeenCalledOnce());
      expect(edit()).toMatchObject({ isDirty: false, isSlow: false });
    });

    it('becomes slow when several writes together take too long', async () => {
      const { edit, result, backend } = renderEditor();
      const first = holdUpdate(backend);
      const second = holdUpdate(backend);
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      act(() => edit().updateQuestion('q1', { answer: 'New' }));
      act(() => void edit().addQuestion());
      await settle();
      act(() => edit().updateQuestion('q1', { answer: 'Newer' }));
      act(() => void edit().addQuestion());

      await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS / 2));
      await act(async () => first.resolve());
      expect(edit()).toMatchObject({ isAutoSaving: true, isSlow: false });
      await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS / 2));
      expect(backend.questions.updateQuestion).toHaveBeenCalledTimes(2);
      expect(edit()).toMatchObject({ isAutoSaving: true, isSlow: true });

      await act(async () => second.resolve());
      expect(edit()).toMatchObject({ isAutoSaving: false, isSlow: false });
    });

    it('drops the writes that wait for it, and writes an undone edit again', async () => {
      const { edit, result, backend } = renderEditor();
      backend.questions.updateQuestion.mockImplementationOnce(never);
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      const [first] = edit().draft.questions;
      act(() => edit().updateQuestion(first.key, { answer: 'Changed' }));
      act(() => void edit().addQuestion());
      act(() => void edit().addQuestion());
      act(() => void edit().save());
      await waitUntilSlow();

      act(() => edit().updateQuestion(first.key, { answer: 'A1' }));
      expect(edit().isDirty).toBe(true);
      backend.questions.updateQuestion.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      await act(() => edit().save());
      // The dropped auto-saves must not keep the editor from closing.
      expect(edit()).toMatchObject({ saveFailed: true, isAutoSaving: false });
      await act(() => edit().save());

      expect(result.current.edit).toBeNull();
      const { calls } = backend.questions.updateQuestion.mock;
      const { writer, attempt } = calls[0][0].writeOrder!;
      expect(calls).toMatchObject([
        [{ answer: 'Changed', writeOrder: { writer, attempt } }],
        [{ answer: 'A1', writeOrder: { writer, attempt: attempt + 1 } }],
        [{ answer: 'A1', writeOrder: { writer, attempt: attempt + 2 } }],
      ]);
    });

    it('finds out on a retry that the server holds a Question it never confirmed', async () => {
      const { edit, result, backend } = renderEditor();
      const store = backend.chapters.createChapter.getMockImplementation()!;
      backend.chapters.createChapter.mockImplementationOnce((input) => {
        void store(input);
        return never();
      });
      act(() => result.current.openNew('First'));
      act(() => void edit().addQuestion());
      await waitUntilSlow();

      const [first, second] = edit().draft.questions;
      act(() => edit().updateQuestion(second.key, { question: 'Second' }));
      act(() => edit().updateQuestion(first.key, { question: '' }));
      await act(() => edit().save());
      expect(edit().missingTextKey).toBe(first.key);

      act(() => edit().deleteQuestion(first.key));
      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(backend.questions.deleteQuestion).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: first.key }),
      );
    });

    it('cannot save an unconfirmed Chapter without a Question', async () => {
      const { edit, result, backend } = renderEditor();
      backend.chapters.createChapter.mockImplementationOnce(never);
      act(() => result.current.openNew('First'));
      act(() => void edit().addQuestion());
      await waitUntilSlow();

      act(() => edit().deleteQuestion(edit().draft.questions[0].key));
      expect(edit()).toMatchObject({ isDirty: true, canSave: false });
    });

    it('retries a Question of an existing Chapter that the server has stored', async () => {
      const { edit, result, backend } = renderEditor();
      const store = backend.questions.createQuestion.getMockImplementation()!;
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      let key!: string;
      act(() => {
        key = edit().addQuestion()!;
      });
      act(() => edit().updateQuestion(key, { question: 'Three' }));
      let stored!: Question | Promise<Question>;
      backend.questions.createQuestion
        .mockImplementationOnce((input) => {
          stored = store(input);
          return never();
        })
        .mockImplementationOnce(() => stored);
      act(() => void edit().save());
      await waitUntilSlow();

      act(() => edit().updateQuestion(key, { answer: 'Newer' }));
      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(backend.questions.createQuestion).toHaveBeenCalledTimes(2);
      // The server kept the text of the first attempt.
      expect(backend.questions.updateQuestion).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: key, answer: 'Newer' }),
      );
    });

    it('gives the draft back when the Chapter is opened again on another page', async () => {
      const { edit, result, backend, unmount } = renderEditor();
      backend.questions.updateQuestion.mockImplementationOnce(never);
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      const [first] = edit().draft.questions;
      act(() => edit().updateQuestion(first.key, { answer: 'Unsaved' }));
      act(() => void edit().save());
      await settle();
      act(() => edit().close());
      unmount();

      const next = renderEditor(backend);
      act(() => next.result.current.openExisting(existingChapter));
      expect(next.result.current).toMatchObject({
        edit: null,
        isReopening: true,
      });
      await waitUntilSlow();
      expect(next.result.current.isReopening).toBe(false);
      expect(next.edit()).toMatchObject({ isSaving: true, isSlow: true });
      expect(next.edit().draft.questions[0].answer).toBe('Unsaved');

      // Also at once, now that it is known to be slow.
      act(() => next.edit().close());
      act(() => next.result.current.openExisting(existingChapter));
      expect(next.edit().isSlow).toBe(true);

      // The abandoned opening must not load what the retry is about to change.
      backend.questions.getQuestions.mockClear();
      backend.questions.updateQuestion.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      await act(() => next.edit().save());
      expect(next.edit().saveFailed).toBe(true);
      expect(backend.questions.getQuestions).not.toHaveBeenCalled();

      // The first write can still arrive, also after another opening has saved.
      act(() => next.edit().close());
      act(() => next.result.current.openExisting(existingChapter));
      await waitFor(() => expect(next.result.current.edit).not.toBeNull());
      act(() => next.edit().updateQuestion('q1', { answer: 'Final' }));
      await act(() => next.edit().save());
      expect(next.result.current.edit).toBeNull();
      const { calls } = backend.questions.updateQuestion.mock;
      const { writer, attempt } = calls[0][0].writeOrder!;
      expect(calls).toMatchObject([
        [{ answer: 'Unsaved', writeOrder: { writer, attempt } }],
        [{ answer: 'Unsaved', writeOrder: { writer, attempt: attempt + 1 } }],
        [{ answer: 'Final', writeOrder: { writer, attempt: attempt + 2 } }],
      ]);
    });

    it('stays open with what was typed while it ran', async () => {
      const { edit, result, backend } = renderEditor();
      const updated = deferred<void>();
      const store = backend.questions.updateQuestion.getMockImplementation()!;
      backend.questions.updateQuestion.mockImplementationOnce((input) =>
        updated.promise.then(() => store(input)),
      );
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      act(() => edit().updateQuestion('q1', { answer: 'New' }));
      act(() => void edit().save());
      await waitUntilSlow();
      act(() => edit().updateQuestion('q1', { answer: 'Newer' }));
      act(() => edit().deleteQuestion('q2'));

      await act(async () => updated.resolve());
      await waitFor(() => expect(edit().isSaving).toBe(false));
      expect(edit()).toMatchObject({
        isSlow: false,
        isDirty: true,
        isChangedSinceSave: true,
      });

      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(backend.questions.updateQuestion).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'q1', answer: 'Newer' }),
      );
      expect(backend.questions.deleteQuestion).toHaveBeenCalledOnce();
    });

    it.each([
      { write: 'a slow save', saveFailed: true, stored: 'A1' },
      { write: 'a slow save', saveFailed: false, stored: 'Older' },
      { write: 'an auto-save', saveFailed: true, stored: 'A1' },
    ])(
      'gives the draft back once after the user has left $write (fails: $saveFailed)',
      async ({ write, saveFailed, stored }) => {
        const { edit, result, backend } = renderEditor();
        const updated = deferred<void>();
        const store = backend.questions.updateQuestion.getMockImplementation()!;
        backend.questions.updateQuestion.mockImplementationOnce((input) =>
          updated.promise.then(() => store(input)),
        );
        act(() => result.current.openExisting(existingChapter));
        await waitFor(() => expect(result.current.edit).not.toBeNull());
        act(() => edit().updateQuestion('q1', { answer: 'Older' }));
        if (write === 'an auto-save') {
          act(() => void edit().addQuestion());
          await settle();
          expect(edit()).toMatchObject({ isAutoSaving: true, isSlow: false });
        } else {
          act(() => void edit().save());
          await waitUntilSlow();
        }
        act(() => edit().updateQuestion('q1', { answer: 'Unsaved' }));
        act(() => edit().close());
        await act(async () =>
          saveFailed ? updated.reject(new Error('timeout')) : updated.resolve(),
        );
        await settle();

        act(() => result.current.openExisting(existingChapter));
        await waitFor(() => expect(result.current.edit).not.toBeNull());
        expect(edit()).toMatchObject({
          isSaving: false,
          saveFailed,
          isRestored: true,
        });
        expect(edit().draft.questions[0].answer).toBe('Unsaved');

        // This time, the user discards the draft.
        act(() => edit().close());
        act(() => result.current.openExisting(existingChapter));
        await waitFor(() => expect(result.current.edit).not.toBeNull());
        expect(edit().draft.questions[0].answer).toBe(stored);
        expect(edit().isRestored).toBe(false);
      },
    );

    it('gives nothing back if the next auto-save writes what the first could not', async () => {
      const { edit, result, backend } = renderEditor();
      const updated = holdUpdate(backend);
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      act(() => edit().updateQuestion('q1', { answer: 'New' }));
      act(() => void edit().addQuestion());
      act(() => void edit().addQuestion());
      act(() => edit().close());
      await act(async () => updated.reject(new Error('timeout')));
      await settle();

      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(edit()).toMatchObject({ saveFailed: false, isDirty: false });
      expect(edit().draft.questions[0].answer).toBe('New');
    });

    it('does not block another Chapter', async () => {
      const { edit, result, backend, questionTexts } = renderEditor();
      backend.chapters.createChapter.mockImplementationOnce(never);
      act(() => result.current.openNew('First'));
      act(() => void edit().save());
      await settle();
      act(() => edit().close());

      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(questionTexts()).toEqual(['One', 'Two']);
    });
  });

  describe('opening', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('says that a load takes long, and fails if it never ends (#540)', async () => {
      const { result, backend } = renderEditor();
      backend.questions.getQuestions.mockImplementationOnce(never);
      act(() => result.current.openExisting(existingChapter));
      await settle();
      expect(result.current.isLoading).toBe(false);
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(result.current.isLoading).toBe(true);

      await waitUntilSlow();
      expect(result.current).toMatchObject({
        isLoading: false,
        hasLoadFailed: true,
        edit: null,
      });
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(result.current.hasLoadFailed).toBe(false);
    });

    it('uses the supplied Tag if only the load of the Chapters never ends', async () => {
      const { edit, result, backend } = renderEditor();
      backend.chapters.getChapters.mockImplementationOnce(never as never);
      act(() => result.current.openExisting(existingChapter));
      await waitUntilSlow();
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(edit().draft.tag).toBe('Tag');

      // The next opening does not wait for that request again.
      act(() => edit().close());
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(backend.chapters.getChapters).toHaveBeenCalledTimes(2);
    });

    /** Opens c1 again while its last changes are still being saved. */
    const reopenDuringSave = async (
      editor: ReturnType<typeof renderEditor>,
    ) => {
      const { edit, result, backend } = editor;
      const updated = holdUpdate(backend);
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      act(() => edit().updateQuestion('q1', { answer: 'New' }));
      act(() => void edit().addQuestion());
      await settle();
      act(() => edit().close());
      act(() => result.current.openExisting(existingChapter));
      expect(result.current.isReopening).toBe(true);
      return updated;
    };

    it('no longer says that changes are being saved once they are (#540)', async () => {
      const editor = renderEditor();
      const { result, backend } = editor;
      const updated = await reopenDuringSave(editor);
      const loaded = deferred<Question[]>();
      backend.questions.getQuestions.mockReturnValueOnce(loaded.promise);
      await act(async () => updated.resolve());
      await settle();
      expect(result.current).toMatchObject({ isReopening: false, edit: null });
      await act(async () => loaded.resolve([]));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
    });

    it('is cancelled by another Chapter on the page while it loads (#522)', async () => {
      const { result, backend, showChapter } = renderEditor();
      const loaded = deferred<Question[]>();
      backend.questions.getQuestions.mockReturnValueOnce(loaded.promise);
      showChapter('c1');
      act(() => result.current.openExisting(existingChapter));
      await settle();
      showChapter('c2');
      await act(async () => loaded.resolve([]));
      await settle();
      expect(result.current.edit).toBeNull();
    });

    it('is cancelled while it waits for a save, and leaves its unsaved draft (#522)', async () => {
      const editor = renderEditor();
      const { edit, result, showChapter } = editor;
      showChapter('c1');
      const updated = await reopenDuringSave(editor);
      showChapter('c2');
      expect(result.current.isReopening).toBe(false);
      await act(async () => updated.reject(new Error('offline')));
      await settle();
      expect(result.current.edit).toBeNull();

      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      expect(edit().draft.questions[0].answer).toBe('New');
    });

    it('is cancelled when the page is left, and leaves its unsaved draft', async () => {
      const editor = renderEditor();
      const updated = await reopenDuringSave(editor);
      editor.unmount();
      await act(async () => updated.reject(new Error('offline')));
      await settle();

      const next = renderEditor(editor.backend);
      act(() => next.result.current.openExisting(existingChapter));
      await waitFor(() => expect(next.result.current.edit).not.toBeNull());
      expect(next.edit().draft.questions[0].answer).toBe('New');
    });

    it('keeps an open editor when the page shows another Chapter', async () => {
      const { edit, result, showChapter } = renderEditor();
      showChapter('c1');
      act(() => result.current.openExisting(existingChapter));
      await waitFor(() => expect(result.current.edit).not.toBeNull());
      showChapter('c2');
      expect(edit().draft.tag).toBe('Tag');
    });
  });

  describe('a new Chapter whose first save fails after the user has left (#542)', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /** Leaves the page while the first save of a new Chapter runs. */
    const leaveDuringSave = async () => {
      const unsaved = renderHook(() => useUnsavedChapter()).result;
      const { edit, result, backend, unmount } = renderEditor();
      const created = deferred<NewChapter>();
      backend.chapters.createChapter.mockReturnValueOnce(created.promise);
      act(() => result.current.openNew('First'));
      act(() => void edit().addQuestion());
      await settle();
      act(() => edit().close());
      unmount();
      expect(unsaved.current).toBeNull();
      return { unsaved, created, backend };
    };

    it('can be opened again on another page and saved', async () => {
      const { unsaved, created, backend } = await leaveDuringSave();
      await act(async () => created.reject(new Error('offline')));
      await settle();
      expect(unsaved.current).toMatchObject({
        lectureId: 'l1',
        title: 'First',
      });

      const { edit, result, questionTexts } = renderEditor(backend);
      act(() => result.current.openUnsaved(unsaved.current!.chapterId));
      expect(unsaved.current).toBeNull();
      expect(edit()).toMatchObject({ isRestored: true, saveFailed: true });
      expect(questionTexts()).toEqual(['First', '']);
      await act(() => edit().save());
      expect(result.current.edit).toBeNull();
      expect(unsaved.current).toBeNull();
      expect(backend.chapters.createChapter).toHaveBeenCalledTimes(2);
    });

    it('is reported while the save is slow, but not once it has succeeded', async () => {
      const { unsaved, created, backend } = await leaveDuringSave();
      await waitUntilSlow();
      expect(unsaved.current).toMatchObject({ title: 'First' });

      const [input] = backend.chapters.createChapter.mock.calls[0];
      const store = backend.chapters.createChapter.getMockImplementation()!;
      await act(async () => created.resolve(await store(input)));
      await settle();
      expect(unsaved.current).toBeNull();
    });

    it('is no longer reported once the Chapter exists, also if the next save still runs', async () => {
      const unsaved = renderHook(() => useUnsavedChapter()).result;
      const { edit, result, backend } = renderEditor();
      const created = deferred<void>();
      const store = backend.chapters.createChapter.getMockImplementation()!;
      backend.chapters.createChapter.mockImplementationOnce((input) =>
        created.promise.then(() => store(input)),
      );
      backend.questions.createQuestion.mockImplementation(never);
      act(() => result.current.openNew('First'));
      let second: string;
      act(() => {
        second = edit().addQuestion()!;
      });
      await settle();
      act(() => edit().updateQuestion(second, { question: 'Second' }));
      act(() => void edit().addQuestion());
      act(() => edit().close());
      await waitUntilSlow();
      expect(unsaved.current).not.toBeNull();

      await act(async () => created.resolve());
      await waitFor(() =>
        expect(backend.questions.createQuestion).toHaveBeenCalled(),
      );
      expect(unsaved.current).toBeNull();
    });

    it('is gone after the user has discarded it, also if its save is slow', async () => {
      const { unsaved, backend } = await leaveDuringSave();
      await waitUntilSlow();
      const { chapterId, discard } = unsaved.current!;
      act(() => discard());
      await settle();
      expect(unsaved.current).toBeNull();
      const { result } = renderEditor(backend);
      act(() => result.current.openUnsaved(chapterId));
      expect(result.current.edit).toBeNull();
    });
  });
});
