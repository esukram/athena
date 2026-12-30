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

// A key press can reach the new card before passive effects run.
const NavigationProbe = ({ onCommit }: { onCommit: () => void }) => {
  const { key } = useLocation();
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
  });

  const renderFirstCard = async () => {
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
          <NavigationProbe onCommit={onCommit} />
        </MemoryRouter>
      </Wrapper>,
    );
    await act(() => vi.runAllTimersAsync());
    expect(screen.getByText('Text q1')).toBeInTheDocument();
    return { onCommit };
  };

  it('opens the next card on its question even during a flip', async () => {
    await renderFirstCard();
    fireEvent.click(screen.getByText('lectureTrain.flipCard'));
    fireEvent.keyDown(window, { key: 'ArrowRight' });

    expect(screen.getByText('Text q2')).toBeInTheDocument();
    expect(screen.queryByText('Answer q2')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { code: 'Space' });
    expect(screen.getByText('Answer q2')).toBeInTheDocument();
  });

  it('flips a card with Space as soon as it shows', async () => {
    const { onCommit } = await renderFirstCard();

    onCommit.mockImplementationOnce(() =>
      fireEvent.keyDown(window, { code: 'Space' }),
    );
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('Answer q2')).toBeInTheDocument();
  });
});
