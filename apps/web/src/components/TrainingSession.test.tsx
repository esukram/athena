import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useLayoutEffect } from 'react';

import { act, fireEvent, render, screen } from '@testing-library/react';

import type { Question } from '@athena/api';

import { LectureTrain } from '../pages/LectureTrain';
import { createTrpcTestWrapper } from '../test/trpcTestLink';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));

vi.mock('./AppHeader', () => ({ AppHeader: () => null }));

const question = (id: string, order: number): Question => ({
  id,
  chapterId: 'c1',
  question: `Text ${id}`,
  answer: `Answer ${id}`,
  order,
  isAnnotated: false,
});

const questions = [question('q1', 0), question('q2', 1)];

const handlers = {
  lectures: {
    getLecture: () => ({
      id: 'l1',
      title: 'Pathology',
      description: '',
      order: 0,
    }),
  },
  chapters: {
    getChapters: () => [
      { id: 'c1', lectureId: 'l1', association: '', order: 0 },
    ],
  },
  questions: {
    getQuestions: () => questions,
    getFirstQuestionsByLecture: () => ({ c1: questions[0] }),
    getAnnotatedQuestionsByLecture: () => [],
    getQuestionCountsByLecture: () => questions.length,
    getQuestionCountsPerChapter: () => ({ c1: questions.length }),
  },
};

/**
 * Calls `onRender` when React has rendered the card of a navigation but not yet
 * put it on the page, and `onCommit` when it is there but the passive effects did
 * not run yet. In the browser, timers and key presses can hit these moments.
 */
const NavigationProbe = ({
  onRender,
  onCommit,
}: {
  onRender: () => void;
  onCommit: () => void;
}) => {
  const { key } = useLocation();
  onRender();
  useLayoutEffect(() => {
    onCommit();
  }, [key, onCommit]);
  return null;
};

describe('TrainingSession', () => {
  beforeEach(() => {
    // jsdom has no layout, so it does not implement scrolling.
    Element.prototype.scrollIntoView = vi.fn();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const renderFirstCard = async () => {
    const onRender = vi.fn();
    const onCommit = vi.fn();
    const { Wrapper } = createTrpcTestWrapper(handlers);
    render(
      <Wrapper>
        <MemoryRouter initialEntries={['/train/l1/c1']}>
          <Routes>
            <Route
              path="/train/:id/:chapterId?/:questionId?"
              element={<LectureTrain />}
            />
          </Routes>
          <NavigationProbe onRender={onRender} onCommit={onCommit} />
        </MemoryRouter>
      </Wrapper>,
    );
    await act(() => vi.runAllTimersAsync());
    expect(screen.getByText('Text q1')).toBeInTheDocument();
    return { onRender, onCommit };
  };

  it.each(['onRender', 'onCommit'] as const)(
    'opens a card on its question side when the last one flips in %s',
    async (moment) => {
      // React warns about the update in `onRender`; a timer makes it unnoticed.
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const probe = await renderFirstCard();
      fireEvent.click(screen.getByText('lectureTrain.flipCard'));

      probe[moment].mockImplementationOnce(() => vi.advanceTimersByTime(200));
      fireEvent.keyDown(window, { key: 'ArrowRight' });
      act(() => vi.runAllTimers());

      expect(screen.getByText('Text q2')).toBeInTheDocument();
      expect(screen.getByText('lectureTrain.sideQuestion')).toBeInTheDocument();
    },
  );

  it('flips a card with Space as soon as it shows', async () => {
    const { onCommit } = await renderFirstCard();

    onCommit.mockImplementationOnce(() =>
      fireEvent.keyDown(window, { code: 'Space' }),
    );
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    act(() => vi.runAllTimers());

    expect(screen.getByText('Answer q2')).toBeInTheDocument();
  });
});
