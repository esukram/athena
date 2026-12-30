import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReactElement } from 'react';

import { onlineManager } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getQueryKey } from '@trpc/react-query';

import { createTrpcTestWrapper } from '../test/trpcTestLink';
import { trpc } from '../utils/trpc';
import { EditLecture } from './LectureEdit';
import { LectureExplore } from './LectureExplore';
import { LectureLearn } from './LectureLearn';
import { LectureTrain } from './LectureTrain';
import { Overview } from './Overview';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));

const lecture = { id: 'l1', title: 'Physics', description: '', order: 0 };
const chapters = ['c1', 'c2'].map((id, order) => ({
  id,
  lectureId: 'l1',
  order,
  association: '',
}));
const firstQuestion = {
  id: 'q1',
  chapterId: 'c1',
  question: 'What is force?',
  answer: '',
  order: 0,
  isAnnotated: false,
};

const fail = () => {
  throw new Error('offline');
};

beforeEach(() => {
  // jsdom does not have it.
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
});
afterEach(() => onlineManager.setOnline(true));

const renderPage = (path: string, element: ReactElement) => {
  const getLecture = vi.fn((): typeof lecture | null => lecture);
  const getChapters = vi.fn(() => chapters);
  const getFirstQuestionsByLecture = vi.fn(() => ({ c1: firstQuestion }));
  const getQuestions = vi.fn(({ chapterId }: { chapterId: string }) =>
    chapterId === 'c1' ? [firstQuestion] : [],
  );
  const { Wrapper, queryClient } = createTrpcTestWrapper({
    lectures: { getLecture, getLectures: () => [] },
    chapters: { getChapters, getDistinctAssociations: () => [] },
    questions: {
      getFirstQuestionsByLecture,
      getQuestions,
      getAnnotatedQuestionsByLecture: () => [],
      getQuestionCountsByLecture: () => 1,
      getQuestionCountsPerChapter: () => ({ c1: 1, c2: 0 }),
    },
    speech: { isConfigured: () => false },
    explorer: {
      getStatus: () => 'ready',
      getLesson: () => null,
      getLessonTitles: () => ({}),
      getQuestionPictures: () => ({ pictures: {}, pauseReason: null }),
      getReviewList: () => ({ chapterIds: [], nextDueAt: null }),
    },
  });
  // Known from the overview, also when the learner is offline by now.
  queryClient.setQueryData(
    getQueryKey(trpc.explorer.getStatus, undefined, 'query'),
    'ready',
  );
  const router = createMemoryRouter(
    [{ path: `${path}/:id/:chapterId?/:questionId?`, element }],
    { initialEntries: [`${path}/l1`] },
  );
  const show = () =>
    render(<RouterProvider router={router} />, { wrapper: Wrapper });
  return {
    getLecture,
    getChapters,
    getFirstQuestionsByLecture,
    getQuestions,
    queryClient,
    router,
    show,
  };
};
const findChapter = () => screen.findAllByText('What is force?');
const retry = () =>
  userEvent.click(screen.getByRole('button', { name: 'common.retry' }));

describe.each([
  {
    page: 'lecture page',
    path: '/edit',
    element: <EditLecture />,
    lectureFailed: 'lectureEdit.loadFailed',
    noChapters: 'lectureEdit.noChaptersYet',
    chaptersFailed: 'lectureEdit.chaptersLoadFailed',
  },
  {
    page: 'Learn',
    path: '/learn',
    element: <LectureLearn />,
    lectureFailed: 'lectureEdit.loadFailed',
    noChapters: 'lectureTrain.noChaptersYet',
    chaptersFailed: 'lectureEdit.loadFailed',
  },
  {
    page: 'Training',
    path: '/train',
    element: <LectureTrain />,
    lectureFailed: 'lectureEdit.loadFailed',
    noChapters: 'lectureTrain.noChaptersYet',
    chaptersFailed: 'lectureTrain.loadFailed',
  },
  {
    page: 'Explorer',
    path: '/explore',
    element: <LectureExplore />,
    lectureFailed: 'explorer.loadFailed',
    noChapters: 'lectureTrain.noChaptersYet',
    chaptersFailed: 'explorer.loadFailed',
  },
])('$page', ({ path, element, lectureFailed, noChapters, chaptersFailed }) => {
  it('offers a retry if the lecture fails to load', async () => {
    const { getLecture, show } = renderPage(path, element);
    getLecture.mockImplementationOnce(fail);
    show();

    await screen.findByText(lectureFailed);
    expect(screen.queryByText('lectureEdit.lectureNotFound')).toBeNull();
    await retry();
    await findChapter();
  });

  it('offers a retry if the chapters fail to load', async () => {
    const { getChapters, show } = renderPage(path, element);
    getChapters.mockImplementationOnce(fail);
    show();

    await screen.findByText(chaptersFailed);
    expect(screen.queryByText(noChapters)).toBeNull();
    await retry();
    await findChapter();
  });

  it('says that a lecture does not exist', async () => {
    const { getLecture, show } = renderPage(path, element);
    getLecture.mockReturnValue(null);
    show();

    await screen.findByText('lectureEdit.lectureNotFound');
  });

  it('keeps the content if a refetch fails', async () => {
    const { getLecture, getChapters, queryClient, show } = renderPage(
      path,
      element,
    );
    show();
    await findChapter();

    getLecture.mockImplementation(fail);
    getChapters.mockImplementation(fail);
    await act(() => queryClient.invalidateQueries());

    await waitFor(() => expect(getChapters).toHaveBeenCalledTimes(2));
    await findChapter();
    expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull();
  });

  it('does not call a lecture missing while its request waits offline', () => {
    onlineManager.setOnline(false);
    renderPage(path, element).show();

    expect(screen.getByText('common.loading')).toBeInTheDocument();
  });
});

describe.each([
  {
    page: 'lecture page',
    path: '/edit',
    element: <EditLecture />,
    failed: 'lectureEdit.chaptersLoadFailed',
  },
  {
    page: 'Learn',
    path: '/learn',
    element: <LectureLearn />,
    failed: 'lectureEdit.loadFailed',
  },
  {
    page: 'Training',
    path: '/train',
    element: <LectureTrain />,
    failed: 'lectureTrain.chapterTitlesLoadFailed',
  },
])('$page', ({ path, element, failed }) => {
  it('does not call chapters untitled if their titles fail to load', async () => {
    const { getFirstQuestionsByLecture, show } = renderPage(path, element);
    getFirstQuestionsByLecture.mockImplementationOnce(fail);
    show();

    await screen.findByText(failed);
    expect(screen.queryByText(/common\.untitled/)).toBeNull();
    await retry();
    await findChapter();
    // The second chapter has no question, which is known only now.
    await screen.findByText(/common\.untitled/);
    expect(screen.queryByText(failed)).toBeNull();
  });
});

describe.each([
  {
    page: 'Learn',
    path: '/learn',
    element: <LectureLearn />,
    failed: 'lectureEdit.loadFailed',
  },
  {
    page: 'Explorer',
    path: '/explore',
    element: <LectureExplore />,
    failed: 'explorer.loadFailed',
  },
])('$page', ({ path, element, failed }) => {
  it('ignores the arrow keys until the page shows a chapter', async () => {
    const { getLecture, router, show } = renderPage(path, element);
    getLecture.mockImplementationOnce(fail);
    show();

    await screen.findByText(failed);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(router.state.location.pathname).toBe(`${path}/l1`);

    await retry();
    await findChapter();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(router.state.location.pathname).toBe(`${path}/l1/c2`);
  });
});

describe('Learn', () => {
  it('does not call a chapter empty if its questions fail to load', async () => {
    const { getQuestions, show } = renderPage('/learn', <LectureLearn />);
    getQuestions.mockImplementationOnce(fail);
    show();

    await screen.findByText('explorer.loadFailed');
    expect(screen.queryByText('lectureTrain.noContentYet')).toBeNull();
    await retry();
    await screen.findByText('lectureTrain.noAnswerYet');
  });
});

describe('lecture page, if the reload after a change fails', () => {
  const renderEditor = async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const ids = ['c1', 'c2', 'c3', 'c4'];
    const getChapters = vi.fn(() =>
      ids.map((id, order) => ({ id, lectureId: 'l1', order, association: '' })),
    );
    const reorderChapter = vi.fn(() => chapters[0]);
    const { Wrapper, queryClient } = createTrpcTestWrapper({
      lectures: {
        getLecture: () => lecture,
        getLectures: () => [
          { ...lecture, id: 'l2', chapterCount: 0, questionCount: 0 },
        ],
      },
      chapters: {
        getChapters,
        getDistinctAssociations: () => [],
        deleteChapter: () => true,
        moveChapter: () => chapters[0],
        reorderChapter,
      },
      questions: { getFirstQuestionsByLecture: () => ({}) },
    });
    const router = createMemoryRouter(
      [{ path: '/edit/:id', element: <EditLecture /> }],
      { initialEntries: ['/edit/l1'] },
    );
    render(<RouterProvider router={router} />, { wrapper: Wrapper });
    await waitFor(() => expect(shownIds()).toEqual(ids));
    getChapters.mockImplementation(fail);

    /** Resolves once the change is saved and the reload has failed. */
    const settled = async (reloads = 1) => {
      await waitFor(() =>
        expect(getChapters).toHaveBeenCalledTimes(1 + reloads),
      );
      await waitFor(() => {
        expect(queryClient.isMutating()).toBe(0);
        expect(queryClient.isFetching()).toBe(0);
      });
    };
    return { reorderChapter, settled };
  };
  const shownIds = () =>
    [...document.querySelectorAll<HTMLElement>('[data-chapter-id]')].map(
      (row) => row.dataset.chapterId,
    );
  const buttonOf = (chapterId: string, name: string) =>
    within(
      document.querySelector<HTMLElement>(`[data-chapter-id="${chapterId}"]`)!,
    ).getByRole('button', { name });

  it('removes a deleted chapter, and the next reorder has the right target', async () => {
    const { reorderChapter, settled } = await renderEditor();

    await userEvent.click(buttonOf('c2', 'lectureEdit.deleteChapter'));
    await settled();
    expect(shownIds()).toEqual(['c1', 'c3', 'c4']);
    expect(buttonOf('c3', 'lectureEdit.moveChapterTooltip')).toHaveFocus();

    // The server has renumbered the chapters: c3 is the second one now.
    await userEvent.click(buttonOf('c1', 'lectureEdit.moveDown'));
    await settled(2);
    expect(reorderChapter).toHaveBeenCalledWith({
      chapterId: 'c1',
      lectureId: 'l1',
      newOrder: 1,
    });
    expect(shownIds()).toEqual(['c3', 'c1', 'c4']);
  });

  it('removes a moved chapter', async () => {
    const { settled } = await renderEditor();

    await userEvent.click(buttonOf('c2', 'lectureEdit.moveChapterTooltip'));
    await userEvent.click(screen.getByRole('button', { name: 'Physics' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'lectureEdit.moveToLecture' }),
    );
    await settled();
    expect(shownIds()).toEqual(['c1', 'c3', 'c4']);
  });

  it('shows the new order', async () => {
    const { settled } = await renderEditor();

    await userEvent.click(buttonOf('c3', 'lectureEdit.moveUp'));
    await settled();
    expect(shownIds()).toEqual(['c1', 'c3', 'c2', 'c4']);
    expect(buttonOf('c3', 'lectureEdit.moveUp')).toHaveFocus();
  });
});

describe('Overview', () => {
  const renderOverview = () => {
    const lectures = ['Alpha', 'Beta', 'Gamma'].map((title, order) => ({
      id: title,
      title,
      description: '',
      order,
      chapterCount: 0,
      questionCount: 0,
    }));
    const getLectures = vi.fn(() => lectures);
    const { Wrapper, queryClient } = createTrpcTestWrapper({
      lectures: {
        getLectures,
        deleteLecture: () => true,
        reorderLecture: () => lectures[0],
      },
      explorer: { getStatus: () => 'off' },
    });
    const router = createMemoryRouter([{ path: '/', element: <Overview /> }]);
    render(<RouterProvider router={router} />, { wrapper: Wrapper });
    return { getLectures, queryClient };
  };
  const titles = () =>
    screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
  const grips = () =>
    screen.getAllByRole('button', { name: 'overview.dragHandle' });

  it('offers a retry if the lectures fail to load', async () => {
    const { getLectures } = renderOverview();
    getLectures.mockImplementation(fail);

    await screen.findByText('overview.errorLoading');
    getLectures.mockReset();
    await retry();
    await screen.findByText('Alpha');
  });

  it('keeps the lectures if a refetch fails', async () => {
    const { getLectures, queryClient } = renderOverview();
    await screen.findByText('Alpha');

    getLectures.mockImplementation(fail);
    await act(() => queryClient.invalidateQueries());

    expect(getLectures).toHaveBeenCalledTimes(2);
    expect(titles()).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('removes a deleted lecture and keeps the focus if the reload fails', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { getLectures } = renderOverview();
    await screen.findByText('Alpha');

    getLectures.mockImplementation(fail);
    await userEvent.click(screen.getAllByTestId('lecture-delete-button')[1]);

    await waitFor(() => expect(getLectures).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(titles()).toEqual(['Alpha', 'Gamma']));
    expect(grips()[1]).toHaveFocus();
  });

  it('keeps the new order if the reload after a move fails', async () => {
    const { getLectures, queryClient } = renderOverview();
    await screen.findByText('Alpha');

    getLectures.mockImplementation(fail);
    fireEvent.keyDown(grips()[0], { altKey: true, key: 'ArrowDown' });

    await waitFor(() => expect(getLectures).toHaveBeenCalledTimes(2));
    // Until the move is settled, the page shows its own order.
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(titles()).toEqual(['Beta', 'Alpha', 'Gamma']);
  });

  it('does not show an empty list while its request waits offline', () => {
    onlineManager.setOnline(false);
    renderOverview();

    expect(screen.getByText('common.loading')).toBeInTheDocument();
  });
});
