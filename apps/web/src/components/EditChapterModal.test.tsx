import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type ReactElement, useState } from 'react';

import {
  type RenderOptions,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { inferRouterInputs } from '@trpc/server';

import type { AppRouter } from '@athena/api';

import { type ChapterEdit, useChapterEditor } from '../hooks/useChapterEditor';
import { discardUnsavedChapters } from '../test/discardUnsavedChapters';
import { createTrpcTestWrapper, deferred } from '../test/trpcTestLink';
import { EditChapterModal } from './EditChapterModal';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const fakeEdit = (overrides: Partial<ChapterEdit>): ChapterEdit => ({
  draft: { tag: '', questions: [] },
  isDirty: false,
  canSave: true,
  missingTextKey: undefined,
  newer: { questions: new Map() },
  deleted: null,
  isSaving: false,
  isSlow: false,
  isAutoSaving: false,
  saveFailed: false,
  isChangedSinceSave: false,
  isRestored: false,
  setTag: vi.fn(),
  keepChapter: vi.fn(),
  resolveTag: vi.fn(),
  resolveQuestion: vi.fn(),
  updateQuestion: vi.fn(),
  addQuestion: vi.fn(),
  deleteQuestion: vi.fn(),
  save: vi.fn(),
  close: vi.fn(),
  ...overrides,
});

/** Renders at `/editor`, with `/` as the page before it. */
const renderInRouter = (element: ReactElement, options?: RenderOptions) => {
  const router = createMemoryRouter(
    [
      { path: '/', element: null },
      { path: '/editor', element },
    ],
    { initialEntries: ['/', '/editor'] },
  );
  render(<RouterProvider router={router} />, options);
  return router;
};

type NewChapterInput =
  inferRouterInputs<AppRouter>['chapters']['createChapter'];

/** A server that stores a new Chapter once `created` is resolved. */
const holdCreateChapter = () => {
  const created = deferred<void>();
  const createChapter = vi.fn(
    async ({ questions = [], ...input }: NewChapterInput) => {
      await created.promise;
      const chapter = {
        id: 'chapter-1',
        association: '',
        order: 0,
        ...input,
      };
      return {
        ...chapter,
        questions: questions.map((q, i) => ({
          id: `question-${i}`,
          answer: '',
          isAnnotated: false,
          ...q,
          chapterId: chapter.id,
        })),
      };
    },
  );
  return { created, createChapter };
};

/** Opens a new Chapter with the Question `First`; its creation is held. */
const openNewWithHeldCreate = () => {
  const { created, createChapter } = holdCreateChapter();
  const { Wrapper } = createTrpcTestWrapper({ chapters: { createChapter } });
  function Editor() {
    const { edit, openNew } = useChapterEditor({ lectureId: 'lecture-1' });
    return (
      <>
        <button onClick={() => openNew('First')}>Open</button>
        {edit && <EditChapterModal edit={edit} />}
      </>
    );
  }
  renderInRouter(<Editor />, { wrapper: Wrapper });
  fireEvent.click(screen.getByText('Open'));
  return created;
};

// jsdom does not implement scrollIntoView.
Element.prototype.scrollIntoView = vi.fn();

describe('EditChapterModal', () => {
  afterEach(() => vi.unstubAllGlobals());
  afterEach(discardUnsavedChapters);

  it('keeps the question row and focus when auto-save assigns its id', async () => {
    const { created, createChapter } = holdCreateChapter();
    const onAutoSaved = vi.fn();
    const { Wrapper } = createTrpcTestWrapper({ chapters: { createChapter } });
    function Editor() {
      const { edit, openNew } = useChapterEditor({
        lectureId: 'lecture-1',
        onAutoSaved,
      });
      return (
        <>
          <button onClick={() => openNew('What is 2 + 2?')}>Open</button>
          {edit && <EditChapterModal edit={edit} />}
        </>
      );
    }
    renderInRouter(<Editor />, { wrapper: Wrapper });
    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByText('editChapterModal.addQuestion'));
    await waitFor(() => expect(createChapter).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText('What is 2 + 2?'));
    const input = screen.getByDisplayValue('What is 2 + 2?');
    input.focus();

    await act(async () => created.resolve());
    await waitFor(() => expect(onAutoSaved).toHaveBeenCalledTimes(1));

    expect(screen.getByDisplayValue('What is 2 + 2?')).toBe(input);
    expect(input).toHaveFocus();
  });

  it('connects the labels to their fields', async () => {
    const user = userEvent.setup();
    const edit = fakeEdit({
      draft: {
        tag: '',
        questions: [{ key: 'a', question: 'First', answer: '', order: 0 }],
      },
    });
    renderInRouter(<EditChapterModal edit={edit} />);

    for (const name of [
      'editChapterModal.association',
      'editChapterModal.question',
      'editChapterModal.answerMarkdown',
    ]) {
      await user.click(screen.getByText(name));
      expect(screen.getByRole('textbox', { name })).toHaveFocus();
    }

    await user.click(screen.getByText('editChapterModal.preview'));
    expect(
      screen.getByText('editChapterModal.answerMarkdown'),
    ).not.toHaveAttribute('for');
  });

  it('closes the suggestions only when the focus leaves within the page', async () => {
    const user = userEvent.setup();
    const edit = fakeEdit({});
    function Editor() {
      const [associations, setAssociations] = useState<string[]>([]);
      return (
        <>
          <button onClick={() => setAssociations(['Biology'])}>Load</button>
          <EditChapterModal edit={edit} existingAssociations={associations} />
        </>
      );
    }
    renderInRouter(<Editor />);
    const association = screen.getByRole('textbox');

    await user.click(association);
    await user.click(screen.getByText('editChapterModal.questions'));
    // Loaded after the focus left. Not a user click, which would move it.
    fireEvent.click(screen.getByText('Load'));
    expect(screen.queryByText('Biology')).not.toBeInTheDocument();

    await user.click(association);
    expect(screen.getByText('Biology')).toBeInTheDocument();
    // Like a change to another window: the element stays the active one.
    fireEvent.blur(association);
    expect(association).toHaveFocus();
    expect(screen.getByText('Biology')).toBeInTheDocument();

    // Back from the other window, a closed list stays closed.
    await user.keyboard('{Escape}');
    fireEvent.blur(association);
    fireEvent.focus(association);
    expect(screen.queryByText('Biology')).not.toBeInTheDocument();
  });

  it.each([
    { change: 'removed', reloaded: ['Biology'], selected: [] },
    {
      change: 'moved',
      reloaded: ['Astronomy', 'Biology', 'Chemistry'],
      selected: [['Chemistry']],
    },
  ])(
    'selects only the highlighted association after a reload has $change it',
    async ({ reloaded, selected }) => {
      const user = userEvent.setup();
      const edit = fakeEdit({});
      function Editor() {
        const [associations, setAssociations] = useState([
          'Biology',
          'Chemistry',
        ]);
        return (
          <>
            <button onClick={() => setAssociations(reloaded)}>Reload</button>
            <EditChapterModal edit={edit} existingAssociations={associations} />
          </>
        );
      }
      renderInRouter(<Editor />);

      await user.click(screen.getByRole('textbox'));
      await user.keyboard('{ArrowDown}{ArrowDown}');
      // Not a user click, which would move the focus.
      fireEvent.click(screen.getByText('Reload'));
      await user.keyboard('{Enter}');
      expect(vi.mocked(edit.setTag).mock.calls).toEqual(selected);
    },
  );

  it('adds a paragraph to the answer with Enter, but not while an IME composes', () => {
    const edit = fakeEdit({
      draft: {
        tag: '',
        questions: [{ key: 'a', question: 'First', answer: 'Text', order: 0 }],
      },
    });
    renderInRouter(<EditChapterModal edit={edit} />);
    const answer = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'editChapterModal.answerMarkdown',
    });
    answer.setSelectionRange(4, 4);

    // Not prevented, so that the IME can confirm the text.
    expect(fireEvent.keyDown(answer, { key: 'Enter', isComposing: true })).toBe(
      true,
    );
    // Safari, after the end of the composition.
    expect(fireEvent.keyDown(answer, { key: 'Enter', keyCode: 229 })).toBe(
      true,
    );
    expect(edit.updateQuestion).not.toHaveBeenCalled();

    fireEvent.keyDown(answer, { key: 'Enter', keyCode: 13 });
    expect(edit.updateQuestion).toHaveBeenCalledExactlyOnceWith('a', {
      answer: 'Text\n\n',
    });
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'leaves the keys of an IME alone (%o)',
    (imeKey) => {
      const confirm = vi.fn(() => true);
      vi.stubGlobal('confirm', confirm);
      const edit = fakeEdit({ isDirty: true });
      renderInRouter(
        <EditChapterModal edit={edit} existingAssociations={['Biology']} />,
      );
      const association = screen.getByRole('textbox');
      fireEvent.click(association);

      // Not prevented, so that the IME can use the key.
      expect(
        fireEvent.keyDown(association, { key: 'ArrowDown', ...imeKey }),
      ).toBe(true);
      fireEvent.keyDown(association, { key: 'ArrowDown' });
      fireEvent.keyDown(association, { key: 'Enter', ...imeKey });
      expect(edit.setTag).not.toHaveBeenCalled();
      fireEvent.keyDown(association, { key: 'Escape', ...imeKey });
      expect(screen.getByText('Biology')).toBeInTheDocument();

      fireEvent.keyDown(association, { key: 'Enter' });
      expect(edit.setTag).toHaveBeenCalledExactlyOnceWith('Biology');

      // The list is closed, so these keys are for the whole editor.
      fireEvent.keyDown(association, { key: 'Escape', ...imeKey });
      fireEvent.keyDown(association, {
        key: 'Enter',
        ctrlKey: true,
        ...imeKey,
      });
      expect(confirm).not.toHaveBeenCalled();
      expect(edit.close).not.toHaveBeenCalled();
      expect(edit.save).not.toHaveBeenCalled();
    },
  );

  it('expands and deletes a question with the keyboard', async () => {
    const user = userEvent.setup();
    const question = { answer: '', order: 0 };
    const edit = fakeEdit({
      draft: {
        tag: '',
        questions: [
          { ...question, key: 'a', question: 'First' },
          { ...question, key: 'b', question: 'Second' },
        ],
      },
    });
    renderInRouter(<EditChapterModal edit={edit} />);

    const expand = screen.getByRole('button', { name: /Second/ });
    expect(expand.nextElementSibling).toHaveAccessibleName(
      'editChapterModal.deleteQuestionNumber',
    );
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expand.focus();
    await user.keyboard('{Enter}');
    expect(expand).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByDisplayValue('Second')).toBeInTheDocument();

    await user.tab();
    await user.keyboard('{Enter}');
    expect(edit.deleteQuestion).toHaveBeenCalledExactlyOnceWith('b');
    // Deleting must not toggle the question as well.
    expect(screen.getByDisplayValue('Second')).toBeInTheDocument();
  });

  it.each([
    { deleted: 'Second', focused: /Third/ },
    { deleted: 'Third', focused: /Second/ },
  ])(
    'moves the focus to a neighbour after deleting $deleted with the keyboard',
    async ({ deleted, focused }) => {
      const user = userEvent.setup();
      const chapter = {
        id: 'chapter-1',
        lectureId: 'lecture-1',
        association: '',
        order: 0,
      };
      const { Wrapper } = createTrpcTestWrapper({
        chapters: { getChapters: () => [chapter] },
        questions: {
          getQuestions: () =>
            ['First', 'Second', 'Third'].map((question, order) => ({
              id: question,
              chapterId: chapter.id,
              question,
              answer: '',
              order,
              isAnnotated: false,
            })),
        },
      });
      function Editor() {
        const { edit, openExisting } = useChapterEditor({
          lectureId: 'lecture-1',
        });
        return (
          <>
            <button onClick={() => openExisting(chapter)}>Open</button>
            {edit && <EditChapterModal edit={edit} />}
          </>
        );
      }
      renderInRouter(<Editor />, { wrapper: Wrapper });
      fireEvent.click(screen.getByText('Open'));

      const expand = await screen.findByRole('button', {
        name: new RegExp(deleted),
      });
      expand.focus();
      await user.tab();
      // Held down, so that the key repeats on the neighbour.
      await user.keyboard('{Enter>4/}');

      expect(expand).not.toBeInTheDocument();
      const neighbour = screen.getByRole('button', { name: focused });
      expect(neighbour).toHaveFocus();
      expect(neighbour).toHaveAttribute('aria-expanded', 'false');
    },
  );

  it.each([
    { running: { isSaving: true }, text: 'confirmLeaveWhileSaving' },
    { running: { isAutoSaving: true }, text: 'confirmLeaveWhileAutoSaving' },
  ])('asks with $text when the page is left', async ({ running, text }) => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    // Not dirty: the edit was undone while its save runs.
    const edit = fakeEdit({ isDirty: false, ...running });
    const router = renderInRouter(<EditChapterModal edit={edit} />);

    await act(() => router.navigate(-1));
    expect(confirm).toHaveBeenCalledExactlyOnceWith(`editChapterModal.${text}`);
    expect(router.state.location.pathname).toBe('/editor');
    expect(edit.close).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await act(() => router.navigate(-1));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    // Learn stays mounted for another Lecture, so the editor has to close.
    expect(edit.close).toHaveBeenCalledOnce();
  });

  describe.each([
    {
      way: 'the Cancel button',
      cancel: () => fireEvent.click(screen.getByText('common.cancel')),
    },
    {
      way: 'Escape',
      cancel: () => fireEvent.keyDown(document, { key: 'Escape' }),
    },
  ])('closing with $way', ({ cancel }) => {
    it('asks before it discards unsaved changes', () => {
      const confirm = vi.fn(() => false);
      vi.stubGlobal('confirm', confirm);
      const edit = fakeEdit({ isDirty: true });
      renderInRouter(<EditChapterModal edit={edit} />);

      cancel();
      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        'editChapterModal.confirmDiscardChanges',
      );
      expect(edit.close).not.toHaveBeenCalled();

      confirm.mockReturnValue(true);
      cancel();
      expect(edit.close).toHaveBeenCalledOnce();
    });

    it('closes immediately without changes', () => {
      const confirm = vi.fn();
      vi.stubGlobal('confirm', confirm);
      const edit = fakeEdit({ isDirty: false });
      renderInRouter(<EditChapterModal edit={edit} />);

      cancel();
      expect(confirm).not.toHaveBeenCalled();
      expect(edit.close).toHaveBeenCalledOnce();
    });

    it('asks before it leaves a save that takes too long', () => {
      const confirm = vi.fn(() => false);
      vi.stubGlobal('confirm', confirm);
      const edit = fakeEdit({ isSaving: true, isSlow: true });
      renderInRouter(<EditChapterModal edit={edit} />);
      expect(screen.getByRole('alert')).toHaveTextContent(
        'editChapterModal.saveSlow',
      );

      cancel();
      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        'editChapterModal.confirmLeaveWhileSaving',
      );
      expect(edit.close).not.toHaveBeenCalled();

      fireEvent.click(screen.getByText('common.retry'));
      expect(edit.save).toHaveBeenCalledOnce();

      confirm.mockReturnValue(true);
      cancel();
      expect(edit.close).toHaveBeenCalledOnce();
    });

    it('waits for a running save and shows that it failed', async () => {
      const confirm = vi.fn(() => true);
      vi.stubGlobal('confirm', confirm);
      const created = openNewWithHeldCreate();
      fireEvent.change(screen.getByDisplayValue('First'), {
        target: { value: 'Changed' },
      });
      fireEvent.click(screen.getByText('common.save'));

      cancel();
      expect(confirm).not.toHaveBeenCalled();
      expect(screen.getByText('common.saving')).toBeInTheDocument();
      expect(screen.getByText('common.cancel')).toHaveAttribute(
        'aria-disabled',
        'true',
      );

      await act(async () => created.reject(new Error('offline')));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'editChapterModal.saveFailed',
      );

      cancel();
      expect(confirm).toHaveBeenCalledOnce();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('waits for a running auto-save, then closes without a question', async () => {
      const confirm = vi.fn(() => true);
      vi.stubGlobal('confirm', confirm);
      const created = openNewWithHeldCreate();
      fireEvent.click(screen.getByText('editChapterModal.addQuestion'));

      cancel();
      expect(confirm).not.toHaveBeenCalled();
      expect(screen.getByText('common.cancel')).toHaveAttribute(
        'aria-disabled',
        'true',
      );

      await act(async () => created.resolve());
      await waitFor(() =>
        expect(screen.getByText('common.cancel')).toHaveAttribute(
          'aria-disabled',
          'false',
        ),
      );
      cancel();
      expect(confirm).not.toHaveBeenCalled();
      expect(screen.queryByText('common.cancel')).not.toBeInTheDocument();
    });
  });
});
