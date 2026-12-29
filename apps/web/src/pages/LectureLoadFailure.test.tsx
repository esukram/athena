import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onlineManager } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { createTrpcTestWrapper } from '../test/trpcTestLink';
import { EditLecture } from './LectureEdit';
import { LectureLearn } from './LectureLearn';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));
// The header only contributes the app chrome (search, theme context) here.
vi.mock('../components/AppHeader', () => ({ AppHeader: () => null }));

const lecture = { id: 'l1', title: 'Physics', description: '', order: 0 };
const chapter = { id: 'c1', lectureId: 'l1', order: 0, association: 'Motion' };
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

describe.each([
  {
    page: 'lecture page',
    element: <EditLecture />,
    noChapters: 'lectureEdit.noChaptersYet',
    chaptersFailed: 'lectureEdit.chaptersLoadFailed',
  },
  {
    page: 'Learn',
    element: <LectureLearn />,
    noChapters: 'lectureTrain.noChaptersYet',
    chaptersFailed: 'lectureEdit.loadFailed',
  },
])('$page', ({ element, noChapters, chaptersFailed }) => {
  const renderPage = () => {
    const getLecture = vi.fn((): typeof lecture | null => lecture);
    const getChapters = vi.fn(() => [chapter]);
    const { Wrapper, queryClient } = createTrpcTestWrapper({
      lectures: { getLecture, getLectures: () => [] },
      chapters: { getChapters, getDistinctAssociations: () => [] },
      questions: {
        getFirstQuestionsByLecture: () => ({ c1: firstQuestion }),
        getQuestions: () => [firstQuestion],
      },
      speech: { isConfigured: () => false },
      explorer: { getStatus: () => 'off' },
    });
    const show = () =>
      render(
        <MemoryRouter initialEntries={['/l1']}>
          <Routes>
            <Route path="/:id" element={element} />
          </Routes>
        </MemoryRouter>,
        { wrapper: Wrapper },
      );
    return { getLecture, getChapters, queryClient, show };
  };
  const findChapter = () => screen.findAllByText('What is force?');
  const retry = () =>
    userEvent.click(screen.getByRole('button', { name: 'common.retry' }));

  it('offers a retry if the lecture fails to load', async () => {
    const { getLecture, show } = renderPage();
    getLecture.mockImplementationOnce(fail);
    show();

    await screen.findByText('lectureEdit.loadFailed');
    expect(screen.queryByText('lectureEdit.lectureNotFound')).toBeNull();
    await retry();
    await findChapter();
  });

  it('offers a retry if the chapters fail to load', async () => {
    const { getChapters, show } = renderPage();
    getChapters.mockImplementationOnce(fail);
    show();

    await screen.findByText(chaptersFailed);
    expect(screen.queryByText(noChapters)).toBeNull();
    await retry();
    await findChapter();
  });

  it('says that a lecture does not exist', async () => {
    const { getLecture, show } = renderPage();
    getLecture.mockReturnValue(null);
    show();

    await screen.findByText('lectureEdit.lectureNotFound');
  });

  it('keeps the content if a refetch fails', async () => {
    const { getLecture, getChapters, queryClient, show } = renderPage();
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
    renderPage().show();

    expect(screen.getByText('common.loading')).toBeInTheDocument();
  });
});
