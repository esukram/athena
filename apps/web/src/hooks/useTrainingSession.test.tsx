import {
  type InitialEntry,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ReactNode } from 'react';

import { act, renderHook, waitFor } from '@testing-library/react';
import { getQueryKey } from '@trpc/react-query';

import type { Chapter, Question } from '@athena/api';
import type { TrainingMode } from '@athena/domain/training';

import { createTrpcTestWrapper, deferred } from '../test/trpcTestLink';
import { trpc } from '../utils/trpc';
import {
  type TrainingSessionStatus,
  useTrainingSession,
} from './useTrainingSession';

const chapter = (id: string, lectureId: string, order: number): Chapter => ({
  id,
  lectureId,
  association: '',
  order,
});

const question = (id: string, chapterId: string, order: number): Question => ({
  id,
  chapterId,
  question: `Text ${id}`,
  answer: '',
  order,
  isAnnotated: false,
});

/**
 * An in-memory backend: Lecture l1 has Chapters c1 (2 Questions), c2 (1) and
 * c3 (2); l2 has c4 (1); l3 has c6 (1), an empty c7 and c8 (1); l4 has no
 * Chapters. Annotating a Question updates the data the Annotated read models
 * derive from.
 */
function createBackend(annotated: string[] = []) {
  const chapters = [
    chapter('c1', 'l1', 0),
    chapter('c2', 'l1', 1),
    chapter('c3', 'l1', 2),
    chapter('c4', 'l2', 0),
    chapter('c6', 'l3', 0),
    chapter('c7', 'l3', 1),
    chapter('c8', 'l3', 2),
  ];
  const questions = [
    question('q1a', 'c1', 0),
    question('q1b', 'c1', 1),
    question('q2a', 'c2', 0),
    question('q3a', 'c3', 0),
    question('q3b', 'c3', 1),
    question('q4a', 'c4', 0),
    question('q6a', 'c6', 0),
    question('q8a', 'c8', 0),
  ].map((q) => ({ ...q, isAnnotated: annotated.includes(q.id) }));

  const chaptersOf = (lectureId: string) =>
    chapters.filter((c) => c.lectureId === lectureId);
  const questionsOf = (chapterId: string) =>
    questions.filter((q) => q.chapterId === chapterId);

  const handlers = {
    chapters: {
      getChapters: vi.fn(
        ({
          lectureId,
        }: {
          lectureId: string;
        }): Chapter[] | Promise<Chapter[]> => chaptersOf(lectureId),
      ),
    },
    questions: {
      getQuestions: vi.fn(
        ({
          chapterId,
        }: {
          chapterId: string;
        }): Question[] | Promise<Question[]> => questionsOf(chapterId),
      ),
      getFirstQuestionsByLecture: ({ lectureId }: { lectureId: string }) =>
        Object.fromEntries(
          chaptersOf(lectureId).map((c) => [c.id, questionsOf(c.id)[0]]),
        ),
      getAnnotatedQuestionsByLecture: vi.fn(
        ({
          lectureId,
        }: {
          lectureId: string;
        }): Question[] | Promise<Question[]> =>
          chaptersOf(lectureId)
            .flatMap((c) => questionsOf(c.id))
            .filter((q) => q.isAnnotated),
      ),
      getQuestionCountsByLecture: ({ lectureId }: { lectureId: string }) =>
        chaptersOf(lectureId).reduce(
          (sum, c) => sum + questionsOf(c.id).length,
          0,
        ),
      getQuestionCountsPerChapter: ({
        lectureId,
      }: {
        lectureId: string;
      }): Record<string, number> | Promise<Record<string, number>> =>
        Object.fromEntries(
          chaptersOf(lectureId).map((c) => [c.id, questionsOf(c.id).length]),
        ),
      updateQuestion: vi.fn(
        (input: {
          id: string;
          isAnnotated?: boolean;
        }): Question | Promise<Question> => {
          const target = questions.find((q) => q.id === input.id)!;
          target.isAnnotated = input.isAnnotated ?? target.isAnnotated;
          return target;
        },
      ),
    },
  };
  return { ...handlers, questionsOf };
}

function renderSession(
  url: InitialEntry,
  {
    backend = createBackend(),
    mode,
    client = createTrpcTestWrapper(backend),
  }: {
    backend?: ReturnType<typeof createBackend>;
    /** By default that of the current path. */
    mode?: TrainingMode;
    /** Pass one to several renders to share the cache between them. */
    client?: ReturnType<typeof createTrpcTestWrapper>;
  } = {},
) {
  const { Wrapper, queryClient } = client;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Wrapper>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="/train/:id/:chapterId?/:questionId?"
            element={children}
          />
          <Route
            path="/train-random/:id/:chapterId?/:questionId?"
            element={children}
          />
        </Routes>
      </MemoryRouter>
    </Wrapper>
  );

  // Every rendered status, so a single-frame flash is visible to a test.
  const statuses: TrainingSessionStatus[] = [];
  const rendered = renderHook(
    () => {
      const params = useParams();
      const location = useLocation();
      const session = useTrainingSession({
        lectureId: params.id!,
        mode:
          mode ??
          (location.pathname.startsWith('/train-random/')
            ? 'randomized'
            : 'regular'),
        chapterId: params.chapterId,
        questionId: params.questionId,
      });
      statuses.push(session.status);
      return {
        session,
        path: location.pathname,
        search: location.search,
        location,
        navigate: useNavigate(),
      };
    },
    { wrapper },
  );
  return { ...rendered, backend, queryClient, statuses };
}

type Rendered = ReturnType<typeof renderSession>['result'];

const chapterIds = (result: Rendered) =>
  result.current.session.chapters.map((c) => c.id);

const waitForQuestion = (result: Rendered, id: string) =>
  waitFor(() => expect(result.current.session.question?.id).toBe(id));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useTrainingSession', () => {
  describe('ordering', () => {
    it('keeps the natural order in regular mode, whatever is Annotated', async () => {
      const { result } = renderSession('/train/l1/c1', {
        backend: createBackend(['q3b']),
      });

      await waitForQuestion(result, 'q1a');
      await waitFor(() =>
        expect(result.current.session.annotatedChapterIds).toEqual(
          new Set(['c3']),
        ),
      );
      expect(chapterIds(result)).toEqual(['c1', 'c2', 'c3']);
    });

    it('shuffles the Chapters by the seed in randomized mode', async () => {
      const { result } = renderSession('/train-random/l1?seed=7', {
        mode: 'randomized',
      });

      await waitFor(() =>
        expect(chapterIds(result)).toEqual(['c2', 'c3', 'c1']),
      );
    });

    it('orders again for another Lecture', async () => {
      const { result } = renderSession('/train/l1');
      await waitFor(() =>
        expect(chapterIds(result)).toEqual(['c1', 'c2', 'c3']),
      );

      act(() => result.current.navigate('/train/l2'));

      await waitFor(() => expect(chapterIds(result)).toEqual(['c4']));
      await waitForQuestion(result, 'q4a');
    });
  });

  describe('shuffle seed', () => {
    const randomized = { mode: 'randomized' } as const;

    it('keeps the order and progress across remounts for the same seed', async () => {
      // A reload is a fresh mount with a fresh cache on the same URL.
      for (let mount = 0; mount < 2; mount++) {
        const { result, unmount } = renderSession(
          '/train-random/l1/c1/q1b?seed=42',
          randomized,
        );
        await waitForQuestion(result, 'q1b');
        expect(chapterIds(result)).toEqual(['c3', 'c1', 'c2']);
        // c3's two Questions, then the second of c1.
        await waitFor(() =>
          expect(result.current.session.progress.position).toBe(4),
        );
        unmount();
      }
    });

    it('orders differently for another seed', async () => {
      const { result } = renderSession('/train-random/l1?seed=42', randomized);
      await waitFor(() =>
        expect(chapterIds(result)).toEqual(['c3', 'c1', 'c2']),
      );

      act(() => result.current.navigate('/train-random/l1?seed=7'));

      await waitFor(() =>
        expect(chapterIds(result)).toEqual(['c2', 'c3', 'c1']),
      );
    });

    it('keeps the order on Back and Forward', async () => {
      const { result } = renderSession('/train-random/l1?seed=42', randomized);
      await waitForQuestion(result, 'q3a');
      act(() => result.current.session.next());
      await waitForQuestion(result, 'q3b');
      act(() => result.current.session.next());
      await waitForQuestion(result, 'q1a');

      act(() => result.current.navigate(-1));
      await waitForQuestion(result, 'q3b');
      expect(result.current.search).toBe('?seed=42');
      expect(chapterIds(result)).toEqual(['c3', 'c1', 'c2']);

      act(() => result.current.navigate(1));
      await waitForQuestion(result, 'q1a');
      expect(chapterIds(result)).toEqual(['c3', 'c1', 'c2']);
    });

    it.each(['', '?seed=abc', '?seed=01', '?seed=4294967296'])(
      'replaces a missing or invalid seed %j with a fresh one in place',
      async (search) => {
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const { result } = renderSession(
          `/train-random/l1/c2${search}`,
          randomized,
        );

        await waitFor(() =>
          expect(result.current.search).toBe('?seed=2147483648'),
        );
        expect(result.current.path).toBe('/train-random/l1/c2');
        await waitForQuestion(result, 'q2a');
        // Replaced, not pushed: this is still the first history entry.
        expect(result.current.session.canGoBack).toBe(false);
      },
    );

    it.each(['0', '4294967295'])(
      'accepts the boundary seed %s',
      async (seed) => {
        const { result } = renderSession(
          `/train-random/l1?seed=${seed}`,
          randomized,
        );

        await waitFor(() =>
          expect(result.current.session.status).toBe('ready'),
        );
        expect(result.current.search).toBe(`?seed=${seed}`);
      },
    );

    it('keeps the seed while resolving the last Question of a previous Chapter', async () => {
      const { result } = renderSession(
        '/train-random/l1/c1/q1a?seed=42',
        randomized,
      );
      await waitForQuestion(result, 'q1a');

      act(() => result.current.session.previous());

      await waitFor(() =>
        expect(result.current.path).toBe('/train-random/l1/c3/q3b'),
      );
      expect(result.current.search).toBe('?seed=42');
    });

    it('keeps the seed when going to the canonical URL', async () => {
      const { result } = renderSession(
        '/train-random/l1/c1/gone?seed=42',
        randomized,
      );
      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );

      act(() => result.current.session.goToCanonical());

      expect(result.current.path).toBe('/train-random/l1/c1');
      expect(result.current.search).toBe('?seed=42');
    });

    it('ignores the seed in regular mode', async () => {
      const { result } = renderSession('/train/l1?seed=42');
      await waitForQuestion(result, 'q1a');
      expect(chapterIds(result)).toEqual(['c1', 'c2', 'c3']);

      act(() => result.current.session.next());

      expect(result.current.path).toBe('/train/l1/c1/q1b');
      expect(result.current.search).toBe('');
    });
  });

  describe('route resolution', () => {
    it('starts at the first Question of the first Chapter', async () => {
      const { result } = renderSession('/train/l1');

      await waitForQuestion(result, 'q1a');
      expect(result.current.session.chapterIndex).toBe(0);
      expect(result.current.session.questionIndex).toBe(0);
      expect(result.current.session.isFirst).toBe(true);
    });

    /** l3 without its first Chapter, so that it begins with the empty c7. */
    const createEmptyFirstBackend = () => {
      const backend = createBackend();
      backend.chapters.getChapters.mockReturnValue([
        chapter('c7', 'l3', 1),
        chapter('c8', 'l3', 2),
      ]);
      return backend;
    };

    it('starts at the first Chapter with Questions', async () => {
      const { result } = renderSession('/train/l3', {
        backend: createEmptyFirstBackend(),
      });

      await waitForQuestion(result, 'q8a');
      expect(result.current.path).toBe('/train/l3/c8');
      expect(result.current.session.chapterIndex).toBe(1);
    });

    it('starts at the first Chapter with Questions in randomized order', async () => {
      const { result } = renderSession('/train-random/l3?seed=0', {
        mode: 'randomized',
      });

      await waitForQuestion(result, 'q8a');
      expect(chapterIds(result)).toEqual(['c7', 'c8', 'c6']);
      expect(result.current.path).toBe('/train-random/l3/c8');
    });

    it('waits for the question counts before it starts', async () => {
      const backend = createEmptyFirstBackend();
      const counts = deferred<Record<string, number>>();
      backend.questions.getQuestionCountsPerChapter = () => counts.promise;
      const { result, statuses } = renderSession('/train/l3', { backend });
      await waitFor(() =>
        expect(result.current.session.annotatedCount).toBe(0),
      );
      await waitFor(() =>
        expect(result.current.session.chapters).toHaveLength(2),
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(result.current.path).toBe('/train/l3');

      counts.resolve({ c7: 0, c8: 1 });

      await waitForQuestion(result, 'q8a');
      expect(new Set(statuses)).toEqual(new Set(['loading', 'ready']));
    });

    it('does not skip a Chapter because of outdated question counts', async () => {
      const backend = createEmptyFirstBackend();
      const client = createTrpcTestWrapper(backend);
      const first = renderSession('/train/l3', { backend, client });
      await waitForQuestion(first.result, 'q8a');
      first.unmount();

      // Meanwhile c7 got a Question, for example on another device.
      const counts = deferred<Record<string, number>>();
      backend.questions.getQuestionCountsPerChapter = () => counts.promise;
      const { result } = renderSession('/train/l3', { backend, client });
      // Everything else is up to date before the counts are.
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      counts.resolve({ c7: 1, c8: 1 });

      await waitFor(() => expect(result.current.path).toBe('/train/l3/c7'));
    });

    it.each([
      [
        'the question counts cannot be loaded',
        () => {
          throw new Error('offline');
        },
      ],
      ['every Chapter is empty', () => ({ c7: 0, c8: 0 })],
    ])('starts at the very first Chapter if %s', async (_, counts) => {
      const backend = createEmptyFirstBackend();
      backend.questions.getQuestionCountsPerChapter = counts;
      const { result } = renderSession('/train/l3', { backend });

      await waitFor(() => expect(result.current.path).toBe('/train/l3/c7'));
      await waitFor(() => expect(result.current.session.status).toBe('empty'));
    });

    it('resolves Chapter and Question ids from the route', async () => {
      const { result } = renderSession('/train/l1/c3/q3b');

      await waitForQuestion(result, 'q3b');
      expect(result.current.session.chapter?.id).toBe('c3');
      expect(result.current.session.chapterIndex).toBe(2);
      expect(result.current.session.questionIndex).toBe(1);
      expect(result.current.session.isLast).toBe(true);
    });
  });

  describe('navigation', () => {
    it('moves to the next Question within a Chapter', async () => {
      const { result } = renderSession('/train/l1/c1/q1a');
      await waitForQuestion(result, 'q1a');

      act(() => result.current.session.next());

      expect(result.current.path).toBe('/train/l1/c1/q1b');
      await waitForQuestion(result, 'q1b');
    });

    it('moves forward across a Chapter boundary', async () => {
      const { result } = renderSession('/train/l1/c1/q1b');
      await waitForQuestion(result, 'q1b');

      act(() => result.current.session.next());

      expect(result.current.path).toBe('/train/l1/c2');
      await waitForQuestion(result, 'q2a');
      expect(result.current.session.chapterIndex).toBe(1);
    });

    it('moves to the previous Question within a Chapter', async () => {
      const { result } = renderSession('/train/l1/c1/q1b');
      await waitForQuestion(result, 'q1b');

      act(() => result.current.session.previous());

      expect(result.current.path).toBe('/train/l1/c1/q1a');
      await waitForQuestion(result, 'q1a');
    });

    it('moves back across a Chapter boundary to its last Question', async () => {
      const { result } = renderSession('/train/l1/c3/q3a');
      await waitForQuestion(result, 'q3a');

      act(() => result.current.session.previous());

      await waitFor(() => expect(result.current.path).toBe('/train/l1/c2/q2a'));
      expect(result.current.session.question?.id).toBe('q2a');

      // The placeholder was replaced, so Back returns to where we came from.
      act(() => result.current.navigate(-1));
      await waitFor(() => expect(result.current.path).toBe('/train/l1/c3/q3a'));
    });

    it('lands on the last Question of a multi-Question Chapter', async () => {
      const { result } = renderSession('/train/l1/c2/q2a');
      await waitForQuestion(result, 'q2a');

      act(() => result.current.session.previous());

      await waitFor(() => expect(result.current.path).toBe('/train/l1/c1/q1b'));
      await waitForQuestion(result, 'q1b');
    });

    it('skips a Chapter without Questions in both directions', async () => {
      const { result } = renderSession('/train/l3/c8');
      await waitForQuestion(result, 'q8a');
      // One Question in c6, none in c7: the counts have arrived.
      await waitFor(() =>
        expect(result.current.session.progress.position).toBe(2),
      );

      act(() => result.current.session.previous());
      await waitFor(() => expect(result.current.path).toBe('/train/l3/c6/q6a'));
      await waitForQuestion(result, 'q6a');

      act(() => result.current.session.gotIt());
      expect(result.current.path).toBe('/train/l3/c8');
    });

    it('selects a Chapter at its start', async () => {
      const { result } = renderSession('/train/l1/c1/q1b');
      await waitForQuestion(result, 'q1b');

      act(() =>
        result.current.session.selectChapter(
          result.current.session.chapters[2],
        ),
      );

      expect(result.current.path).toBe('/train/l1/c3');
      await waitForQuestion(result, 'q3a');
    });

    it('stays under the randomized route and keeps its seed', async () => {
      const { result } = renderSession('/train-random/l1?seed=7', {
        mode: 'randomized',
      });
      await waitForQuestion(result, 'q2a');

      act(() => result.current.session.next());

      expect(result.current.path).toBe('/train-random/l1/c3');
      expect(result.current.search).toBe('?seed=7');
    });

    it('ignores next on the last and previous on the first Question', async () => {
      const { result } = renderSession('/train/l1/c3/q3b');
      await waitForQuestion(result, 'q3b');
      act(() => result.current.session.next());
      expect(result.current.path).toBe('/train/l1/c3/q3b');

      act(() => result.current.navigate('/train/l1/c1/q1a'));
      await waitForQuestion(result, 'q1a');
      act(() => result.current.session.previous());
      expect(result.current.path).toBe('/train/l1/c1/q1a');
    });
  });

  // The card stays until the navigation has rendered, so both clicks reach it.
  it.each([
    { step: 'next', from: 'c1/q1a', to: 'c1/q1b', saves: 0 },
    { step: 'previous', from: 'c1/q1b', to: 'c1/q1a', saves: 0 },
    { step: 'gotIt', from: 'c1/q1a', to: 'c1/q1b', saves: 0 },
    { step: 'reviewAgain', from: 'c1/q1a', to: 'c1/q1b', saves: 1 },
    { step: 'reviewAgain', from: 'review/q1a', to: 'review/q2a', saves: 1 },
    { step: 'mastered', from: 'review/q1a', to: 'review/q2a', saves: 1 },
  ] as const)(
    'takes a double click on $step at $from as one',
    async ({ step, from, to, saves }) => {
      const { result, queryClient } = renderSession(`/train/l1/${from}`, {
        backend: createBackend(['q1a', 'q2a']),
      });
      await waitFor(() => expect(result.current.session.status).toBe('ready'));

      act(() => {
        result.current.session[step]();
        result.current.session[step]();
      });
      expect(result.current.path).toBe(`/train/l1/${to}`);
      expect(queryClient.getMutationCache().getAll()).toHaveLength(saves);

      // One Back is enough, and the card can be left again from there.
      act(() => result.current.navigate(-1));
      expect(result.current.path).toBe(`/train/l1/${from}`);
      act(() => result.current.session[step]());
      expect(result.current.path).toBe(`/train/l1/${to}`);
    },
  );

  describe('jumping to another place', () => {
    const jumps = {
      chapter: ({ session }: Rendered['current']) =>
        session.selectChapter(session.chapters[1]),
      review: ({ session }: Rendered['current']) => session.startReview(),
      origin: ({ session }: Rendered['current']) => session.goToOrigin(),
    };

    it.each([
      { jump: 'chapter', from: 'train/l1/c1/q1b', to: 'train/l1/c2' },
      { jump: 'review', from: 'train/l1/c1/q1b', to: 'train/l1/review' },
      { jump: 'origin', from: 'train/l1/review/q1a', to: 'train/l1/c1/q1a' },
    ] as const)(
      'takes a double click on $jump as one',
      async ({ jump, from, to }) => {
        const { result } = renderSession(`/${from}`, {
          backend: createBackend(['q1a', 'q2a']),
        });
        await waitFor(() =>
          expect(result.current.session.status).toBe('ready'),
        );

        act(() => {
          jumps[jump](result.current);
          jumps[jump](result.current);
        });
        expect(result.current.path).toBe(`/${to}`);

        act(() => result.current.navigate(-1));
        expect(result.current.path).toBe(`/${from}`);
      },
    );

    it('goes to the Chapter that was clicked last', async () => {
      const { result } = renderSession('/train/l1/c1');
      await waitForQuestion(result, 'q1a');
      const { selectChapter, chapters } = result.current.session;

      act(() => {
        selectChapter(chapters[1]);
        selectChapter(chapters[2]);
      });
      expect(result.current.path).toBe('/train/l1/c3');

      act(() => result.current.navigate('/train/l1/c1'));
      // Also back to the one that is still shown.
      act(() => {
        result.current.session.selectChapter(chapters[1]);
        result.current.session.selectChapter(chapters[0]);
      });
      expect(result.current.path).toBe('/train/l1/c1');
    });

    it('keeps the Chapter in the history if the Review is opened right after it', async () => {
      const { result } = renderSession('/train/l1/review', {
        backend: createBackend(['q1a']),
      });
      await waitForQuestion(result, 'q1a');

      act(() => {
        result.current.session.selectChapter(
          result.current.session.chapters[1],
        );
        result.current.session.startReview();
      });
      expect(result.current.path).toBe('/train/l1/review');

      act(() => result.current.navigate(-1));
      expect(result.current.path).toBe('/train/l1/c2');
    });

    it.each(['c2', 'c2/q2a'])(
      'adds no entry for the Chapter that is open at its start (%s)',
      async (open) => {
        const { result } = renderSession('/train/l1/c1/q1a');
        await waitForQuestion(result, 'q1a');
        act(() => result.current.navigate(`/train/l1/${open}`));
        await waitForQuestion(result, 'q2a');
        const { cardKey, selectChapter, chapters } = result.current.session;

        act(() => selectChapter(chapters[1]));
        expect(result.current.path).toBe('/train/l1/c2');
        // Still a new card, so a flipped one shows its question again.
        expect(result.current.session.cardKey).not.toBe(cardKey);

        act(() => result.current.navigate(-1));
        expect(result.current.path).toBe('/train/l1/c1/q1a');
      },
    );
  });

  describe('rating the last Question', () => {
    it.each([
      { mode: 'regular', url: '/train/l1/c3/q3b' },
      // Seed 7 orders the Chapters c2, c3, c1.
      { mode: 'randomized', url: '/train-random/l1/c1/q1b?seed=7' },
    ] as const)(
      'finishes the $mode session, and Back or previous return to the card',
      async ({ mode, url }) => {
        const { result, backend } = renderSession(url, { mode });
        await waitFor(() =>
          expect(result.current.session.status).toBe('ready'),
        );

        // A double click finishes only once, so one Back is enough.
        act(() => {
          result.current.session.gotIt();
          result.current.session.gotIt();
        });
        expect(result.current.session.status).toBe('finished');
        expect(result.current.path + result.current.search).toBe(url);
        expect(backend.questions.updateQuestion).not.toHaveBeenCalled();

        act(() => result.current.navigate(-1));
        expect(result.current.session.status).toBe('ready');

        act(() => result.current.session.reviewAgain());
        expect(result.current.session.status).toBe('finished');
        await waitFor(() =>
          expect(result.current.session.annotatedCount).toBe(1),
        );
        expect(result.current.session.status).toBe('finished');

        expect(result.current.session.isFirst).toBe(false);
        act(() => result.current.session.previous());
        expect(result.current.session.status).toBe('ready');
        expect(result.current.path + result.current.search).toBe(url);
      },
    );

    it('leads to a Review that finishes the session again', async () => {
      const { result } = renderSession('/train/l1/c3/q3b', {
        backend: createBackend(['q1a', 'q2a']),
      });
      await waitForQuestion(result, 'q3b');
      act(() => result.current.session.gotIt());
      await waitFor(() =>
        expect(result.current.session.suggestsReview).toBe(true),
      );

      act(() => result.current.session.startReview());
      await waitForQuestion(result, 'q1a');
      act(() => result.current.session.reviewAgain());
      await waitForQuestion(result, 'q2a');
      act(() => result.current.session.gotIt());
      await waitForQuestion(result, 'q1a');
      expect(result.current.session.isLast).toBe(true);
      act(() => result.current.session.next());
      expect(result.current.session.status).toBe('ready');

      act(() => result.current.session.mastered());
      expect(result.current.session.status).toBe('finished');
      act(() => result.current.session.previous());
      expect(result.current.session.status).toBe('ready');
      expect(result.current.session.question?.id).toBe('q1a');
    });

    it.each([
      { from: '/train/l1/review', randomized: true },
      { from: '/train-random/l1/review?seed=7', randomized: false },
    ])(
      'still finishes the session after the order was switched in that Review ($from)',
      async ({ from, randomized }) => {
        const { result } = renderSession('/train/l1', {
          backend: createBackend(['q1a']),
        });
        await waitForQuestion(result, 'q1a');
        act(() =>
          result.current.navigate(from, { state: { afterTraining: true } }),
        );
        await waitFor(() =>
          expect(result.current.session.status).toBe('ready'),
        );

        act(() => result.current.session.setRandomized(randomized));
        await waitFor(() =>
          expect(result.current.path).toBe(
            `/${randomized ? 'train-random' : 'train'}/l1/review`,
          ),
        );
        await waitForQuestion(result, 'q1a');
        act(() => result.current.session.gotIt());
        expect(result.current.session.status).toBe('finished');
      },
    );

    it('suggests the Review if the flags are unknown, but not while one is saved', async () => {
      const backend = createBackend(['q3b']);
      const { result } = renderSession('/train/l1/c3/q3b', { backend });
      await waitFor(() =>
        expect(result.current.session.suggestsReview).toBe(true),
      );
      const saved = deferred<Question>();
      backend.questions.updateQuestion.mockReturnValueOnce(saved.promise);
      backend.questions.getAnnotatedQuestionsByLecture.mockImplementation(
        () => {
          throw new Error('offline');
        },
      );

      act(() => result.current.session.toggleAnnotated());
      await waitFor(() =>
        expect(result.current.session.suggestsReview).toBe(false),
      );

      saved.resolve(backend.questionsOf('c3')[1]);
      await waitFor(() =>
        expect(result.current.session.suggestsReview).toBe(true),
      );
      expect(result.current.session.annotatedCount).toBeUndefined();

      // The failure is still known while the next flag is saved.
      backend.questions.updateQuestion.mockReturnValueOnce(
        deferred<Question>().promise,
      );
      act(() => result.current.session.toggleAnnotated());
      await waitFor(() =>
        expect(result.current.session.suggestsReview).toBe(false),
      );
    });

    it('finishes before empty Chapters, until they get a Question', async () => {
      const backend = createBackend();
      const counts = vi.fn(() => ({ c6: 1, c7: 0 }));
      backend.questions.getQuestionCountsPerChapter = counts;
      backend.chapters.getChapters.mockReturnValue([
        chapter('c6', 'l3', 0),
        chapter('c7', 'l3', 1),
      ]);
      const { result, queryClient } = renderSession('/train/l3/c6', {
        backend,
      });
      const countsKey = getQueryKey(
        trpc.questions.getQuestionCountsPerChapter,
        { lectureId: 'l3' },
        'query',
      );
      await waitForQuestion(result, 'q6a');
      await waitFor(() =>
        expect(queryClient.getQueryData(countsKey)).toBeDefined(),
      );

      act(() => result.current.session.gotIt());
      expect(result.current.session.status).toBe('finished');

      counts.mockReturnValue({ c6: 1, c7: 1 });
      await act(() => queryClient.invalidateQueries({ queryKey: countsKey }));
      await waitFor(() => expect(result.current.session.status).toBe('ready'));
      act(() => result.current.session.gotIt());
      expect(result.current.path).toBe('/train/l3/c7');
    });
  });

  describe('progress', () => {
    it('counts the Questions of earlier Chapters plus the current one', async () => {
      const { result } = renderSession('/train/l1/c3/q3a');
      await waitForQuestion(result, 'q3a');

      await waitFor(() =>
        expect(result.current.session.progress).toEqual({
          position: 4,
          total: 5,
        }),
      );
    });
  });

  describe('Annotated intents', () => {
    it('toggles Annotated and refreshes the Chapter and Annotated ids', async () => {
      const { result, backend } = renderSession('/train/l1/c1/q1b');
      await waitForQuestion(result, 'q1b');
      const questionLoads = backend.questions.getQuestions.mock.calls.length;

      act(() => result.current.session.toggleAnnotated());

      await waitFor(() =>
        expect(result.current.session.annotatedChapterIds).toEqual(
          new Set(['c1']),
        ),
      );
      expect(result.current.session.question?.isAnnotated).toBe(true);
      expect(backend.questions.updateQuestion).toHaveBeenCalledWith({
        id: 'q1b',
        isAnnotated: true,
      });
      expect(
        backend.questions.getQuestions.mock.calls.slice(questionLoads),
      ).toEqual([[{ chapterId: 'c1' }]]);

      act(() => result.current.session.toggleAnnotated());

      await waitFor(() =>
        expect(result.current.session.annotatedChapterIds).toEqual(new Set()),
      );
      expect(result.current.session.question?.isAnnotated).toBe(false);
    });

    it.each(['c1/q1a', 'review/q1a'])(
      'undoes a flag that is still being saved (%s)',
      async (at) => {
        const backend = createBackend(['q1a']);
        const { result, queryClient } = renderSession(`/train/l1/${at}`, {
          backend,
        });
        await waitForQuestion(result, 'q1a');
        const { updateQuestion, getQuestions, getAnnotatedQuestionsByLecture } =
          backend.questions;
        const save = updateQuestion.getMockImplementation()!;
        const isFlagged = () => result.current.session.question?.isAnnotated;
        await waitFor(() => expect(isFlagged()).toBe(true));

        const saves = [deferred<void>(), deferred<void>()];
        for (const { promise } of saves) {
          updateQuestion.mockImplementationOnce((input) =>
            promise.then(() => save(input)),
          );
        }
        // Until the refetches arrive, only the answer to the write is known.
        const reload = deferred<Question[]>();
        getQuestions.mockReturnValue(reload.promise);
        getAnnotatedQuestionsByLecture.mockReturnValue(reload.promise);

        act(() => result.current.session.toggleAnnotated());
        await waitFor(() => expect(isFlagged()).toBe(false));
        act(() => result.current.session.toggleAnnotated());
        await waitFor(() => expect(isFlagged()).toBe(true));

        // The answer to the first write does not bring its flag back.
        saves[0].resolve();
        await waitFor(() => expect(updateQuestion).toHaveBeenCalledTimes(2));
        expect(isFlagged()).toBe(true);
        saves[1].resolve();
        await waitFor(() => expect(queryClient.isMutating()).toBe(0));
        expect(isFlagged()).toBe(true);

        // Another flag than at the start, so it can only come from the answer.
        act(() => result.current.session.toggleAnnotated());
        await waitFor(() => expect(queryClient.isMutating()).toBe(0));
        expect(isFlagged()).toBe(false);
        expect(updateQuestion.mock.calls.map(([input]) => input)).toEqual([
          { id: 'q1a', isAnnotated: false },
          { id: 'q1a', isAnnotated: true },
          { id: 'q1a', isAnnotated: false },
        ]);
      },
    );

    it('shows a flag saved while its Chapter was still loading', async () => {
      const backend = createBackend(['q1a']);
      const { result } = renderSession('/train/l1/review', { backend });
      await waitForQuestion(result, 'q1a');
      // Answered before the write, but arrives after it.
      const outdated = structuredClone(backend.questionsOf('c1'));
      const load = deferred<Question[]>();
      backend.questions.getQuestions.mockReturnValueOnce(load.promise);
      const saved = deferred<void>();
      const save = backend.questions.updateQuestion.getMockImplementation()!;
      backend.questions.updateQuestion.mockImplementationOnce((input) =>
        saved.promise.then(() => save(input)),
      );

      act(() => result.current.session.toggleAnnotated());
      act(() => result.current.session.goToOrigin());
      expect(result.current.session.status).toBe('loading');
      saved.resolve();
      await waitFor(() =>
        expect(result.current.session.annotatedCount).toBe(0),
      );
      load.resolve(outdated);

      await waitForQuestion(result, 'q1a');
      expect(result.current.session.question?.isAnnotated).toBe(false);
    });

    it('counts a flag for the Lecture it was set in, not for the open one', async () => {
      const { result, backend } = renderSession('/train/l2/c4');
      await waitForQuestion(result, 'q4a');
      await waitFor(() =>
        expect(result.current.session.annotatedCount).toBe(0),
      );
      act(() => result.current.navigate('/train/l1/c1'));
      await waitForQuestion(result, 'q1a');
      const saved = deferred<Question>();
      backend.questions.updateQuestion.mockReturnValueOnce(saved.promise);
      act(() => result.current.session.toggleAnnotated());
      act(() => result.current.navigate('/train/l2/c4'));
      await waitForQuestion(result, 'q4a');
      backend.questions.getAnnotatedQuestionsByLecture.mockReturnValue(
        deferred<Question[]>().promise,
      );

      saved.resolve({ ...backend.questionsOf('c1')[0], isAnnotated: true });
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(result.current.session.annotatedCount).toBe(0);
    });

    it('shows the saved flag again if a change could not be saved', async () => {
      const backend = createBackend();
      const { result } = renderSession('/train/l1/c1/q1a', { backend });
      await waitForQuestion(result, 'q1a');
      const saved = deferred<Question>();
      backend.questions.updateQuestion.mockReturnValueOnce(saved.promise);

      act(() => result.current.session.toggleAnnotated());
      await waitFor(() =>
        expect(result.current.session.question?.isAnnotated).toBe(true),
      );

      saved.reject(new Error('offline'));
      await waitFor(() =>
        expect(result.current.session.question?.isAnnotated).toBe(false),
      );
      expect(result.current.session.saveFailed).toBe(true);

      // Only the answer was lost: the next failure shows what the server has.
      backend.questions.updateQuestion.mockImplementationOnce(() => {
        backend.questionsOf('c1')[0].isAnnotated = true;
        throw new Error('offline');
      });
      act(() => result.current.session.toggleAnnotated());
      await waitFor(() =>
        expect(result.current.session.annotatedCount).toBe(1),
      );
      await waitFor(() =>
        expect(result.current.session.question?.isAnnotated).toBe(true),
      );
    });

    it('"Review again" flags the Question and moves on', async () => {
      const { result, backend, queryClient } =
        renderSession('/train/l1/c1/q1b');
      await waitForQuestion(result, 'q1b');
      const questionsOf = (chapterId: string) =>
        queryClient.getQueryState(
          getQueryKey(trpc.questions.getQuestions, { chapterId }, 'query'),
        );

      act(() => result.current.session.reviewAgain());

      expect(result.current.path).toBe('/train/l1/c2');
      await waitFor(() =>
        expect(backend.questions.updateQuestion).toHaveBeenCalledWith({
          id: 'q1b',
          isAnnotated: true,
        }),
      );
      // The flagged Question's Chapter is refreshed, not the one the learner
      // moved on to.
      await waitFor(() => expect(questionsOf('c1')?.isInvalidated).toBe(true));
      expect(questionsOf('c2')?.isInvalidated).toBe(false);
      await waitFor(() =>
        expect(result.current.session.annotatedChapterIds).toEqual(
          new Set(['c1']),
        ),
      );
    });
  });

  describe('Review', () => {
    it('holds only the Annotated Questions of the Lecture', async () => {
      const { result } = renderSession('/train/l1/review', {
        backend: createBackend(['q3b', 'q1b']),
      });

      await waitForQuestion(result, 'q1b');
      const { session } = result.current;
      expect(session.questions.map((q) => q.id)).toEqual(['q1b', 'q3b']);
      expect(session.chapter?.id).toBe('c1');
      expect(session.isFirst).toBe(true);
      expect(session.progress).toEqual({ position: 1, total: 2 });

      act(() => result.current.session.next());

      expect(result.current.path).toBe('/train/l1/review/q3b');
      await waitForQuestion(result, 'q3b');
      expect(result.current.session.chapter?.id).toBe('c3');
    });

    it('"Mastered" clears the flag, but the round keeps the card', async () => {
      const { result, backend } = renderSession('/train/l1/review', {
        backend: createBackend(['q1a', 'q2a']),
      });
      await waitForQuestion(result, 'q1a');

      act(() => result.current.session.mastered());

      await waitForQuestion(result, 'q2a');
      await waitFor(() =>
        expect(result.current.session.annotatedCount).toBe(1),
      );
      expect(backend.questions.updateQuestion).toHaveBeenCalledExactlyOnceWith({
        id: 'q1a',
        isAnnotated: false,
      });
      act(() => result.current.session.previous());
      await waitForQuestion(result, 'q1a');
      expect(result.current.session.question?.isAnnotated).toBe(false);
    });

    it('opens first, then goes on with the first Chapter', async () => {
      const backend = createBackend(['q1b', 'q2a']);
      const counts = deferred<Record<string, number>>();
      backend.questions.getQuestionCountsPerChapter = () => counts.promise;
      const { result } = renderSession('/train/l1', { backend });
      // Without waiting for the question counts.
      await waitForQuestion(result, 'q1b');
      expect(result.current.path).toBe('/train/l1/review');
      expect(result.current.session.canGoBack).toBe(false);
      counts.resolve({ c1: 2, c2: 1, c3: 2 });

      act(() => result.current.session.mastered());
      await waitForQuestion(result, 'q2a');
      act(() => result.current.session.next());
      await waitForQuestion(result, 'q1a');
      expect(result.current.path).toBe('/train/l1/c1');

      // Another round holds what is still flagged.
      act(() => result.current.session.startReview());
      await waitForQuestion(result, 'q2a');
      expect(result.current.session.questions).toHaveLength(1);
    });

    it('"Review again" brings the card back at the end of the round', async () => {
      const { result } = renderSession('/train/l1/review', {
        backend: createBackend(['q1a', 'q2a']),
      });
      await waitForQuestion(result, 'q1a');

      act(() => result.current.session.reviewAgain());
      await waitForQuestion(result, 'q2a');
      expect(result.current.session.progress).toEqual({
        position: 1,
        total: 2,
      });

      // Back shows the card that was there, not the one that took its place.
      act(() => result.current.navigate(-1));
      await waitForQuestion(result, 'q1a');
      act(() => result.current.navigate(1));
      await waitForQuestion(result, 'q2a');

      act(() => result.current.session.next());
      await waitForQuestion(result, 'q1a');
      expect(result.current.path).toBe('/train/l1/review/q1a');

      // The last card comes back right away, as a new card.
      const { cardKey } = result.current.session;
      act(() => result.current.session.reviewAgain());
      expect(result.current.session.question?.id).toBe('q1a');
      expect(result.current.session.cardKey).not.toBe(cardKey);

      act(() => result.current.session.next());
      expect(result.current.path).toBe('/train/l1/c1');
    });

    it('goes through all other cards again after Back to one that was put back', async () => {
      const { result } = renderSession('/train/l1/review', {
        backend: createBackend(['q1a', 'q1b', 'q2a']),
      });
      await waitForQuestion(result, 'q1a');
      act(() => result.current.session.reviewAgain());
      await waitForQuestion(result, 'q1b');

      act(() => result.current.navigate(-1));
      await waitForQuestion(result, 'q1a');
      act(() => result.current.session.next());

      await waitForQuestion(result, 'q1b');
    });

    it('sends a rating while the list is still refreshing', async () => {
      const backend = createBackend(['q1a', 'q1b', 'q2a']);
      const { result } = renderSession('/train/l1/review', { backend });
      await waitForQuestion(result, 'q1a');
      backend.questions.getAnnotatedQuestionsByLecture.mockReturnValue(
        deferred<Question[]>().promise,
      );

      act(() => result.current.session.mastered());
      await waitForQuestion(result, 'q1b');
      act(() => result.current.session.mastered());

      await waitFor(() =>
        expect(backend.questions.updateQuestion).toHaveBeenCalledTimes(2),
      );
    });

    it('waits for a rating that was given on another page', async () => {
      const backend = createBackend(['q1a', 'q2a']);
      const client = createTrpcTestWrapper(backend);
      const first = renderSession('/train/l1/review', { backend, client });
      await waitForQuestion(first.result, 'q1a');
      const arrived = deferred<void>();
      const save = backend.questions.updateQuestion.getMockImplementation()!;
      backend.questions.updateQuestion.mockImplementation((input) =>
        arrived.promise.then(() => save(input)),
      );
      act(() => first.result.current.session.mastered());
      first.unmount();

      const { result } = renderSession('/train/l1/review', { backend, client });
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(result.current.session.status).toBe('loading');
      arrived.resolve();

      await waitForQuestion(result, 'q2a');
      expect(result.current.session.questions).toHaveLength(1);
    });

    it('reports a rating that could not be saved', async () => {
      const backend = createBackend(['q1a', 'q2a']);
      backend.questions.updateQuestion.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      const { result } = renderSession('/train/l1/review', { backend });
      await waitForQuestion(result, 'q1a');

      act(() => result.current.session.mastered());

      await waitFor(() => expect(result.current.session.saveFailed).toBe(true));
      expect(result.current.session.annotatedCount).toBe(2);
    });

    it('shows a text that was corrected during the round', async () => {
      const backend = createBackend(['q1a']);
      const { result, queryClient } = renderSession('/train/l1/review', {
        backend,
      });
      await waitForQuestion(result, 'q1a');

      backend.questionsOf('c1')[0].answer = 'Corrected';
      await act(() => queryClient.invalidateQueries());

      await waitFor(() =>
        expect(result.current.session.question?.answer).toBe('Corrected'),
      );

      // Also once the live list no longer holds the card.
      act(() => result.current.session.toggleAnnotated());
      await waitFor(() =>
        expect(result.current.session.question?.isAnnotated).toBe(false),
      );
      expect(result.current.session.question?.answer).toBe('Corrected');
    });

    it('starts a new round when training is opened again in the same tab', async () => {
      const { result } = renderSession('/train/l1', {
        backend: createBackend(['q1b']),
      });
      await waitForQuestion(result, 'q1b');
      act(() => result.current.session.mastered());
      await waitForQuestion(result, 'q1a');
      act(() => result.current.session.toggleAnnotated());
      await waitFor(() =>
        expect(result.current.session.question?.isAnnotated).toBe(true),
      );

      act(() => result.current.navigate('/train/l1'));

      await waitFor(() => expect(result.current.path).toBe('/train/l1/review'));
      await waitForQuestion(result, 'q1a');
    });

    it('does not pull in a learner who flags the very first card', async () => {
      const { result } = renderSession('/train/l1');
      await waitForQuestion(result, 'q1a');
      expect(result.current.path).toBe('/train/l1/c1');

      act(() => result.current.session.toggleAnnotated());

      await waitFor(() =>
        expect(result.current.session.annotatedCount).toBe(1),
      );
      expect(result.current.path).toBe('/train/l1/c1');
    });

    it('falls back to the first Chapter when the list cannot be loaded', async () => {
      const backend = createBackend(['q2a']);
      backend.questions.getAnnotatedQuestionsByLecture.mockImplementation(
        () => {
          throw new Error('offline');
        },
      );
      const { result } = renderSession('/train/l1', { backend });
      await waitForQuestion(result, 'q1a');
      // Unknown, which is not the same as nothing.
      expect(result.current.session.annotatedCount).toBeUndefined();

      // The Review offers a retry.
      act(() => result.current.session.startReview());
      expect(result.current.session.status).toBe('error');
      backend.questions.getAnnotatedQuestionsByLecture.mockImplementation(() =>
        backend.questionsOf('c2'),
      );
      act(() => result.current.session.retry());
      await waitForQuestion(result, 'q2a');
    });

    it('waits for a flag written while the list was still loading', async () => {
      const backend = createBackend();
      const outdated = deferred<Question[]>();
      backend.questions.getAnnotatedQuestionsByLecture.mockReturnValueOnce(
        outdated.promise,
      );
      const { result } = renderSession('/train/l1/c1/q1a', { backend });
      await waitForQuestion(result, 'q1a');

      act(() => result.current.session.toggleAnnotated());
      act(() => result.current.session.startReview());
      // Read before the write, but delivered only after it was confirmed.
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      outdated.resolve([]);

      await waitForQuestion(result, 'q1a');
      expect(result.current.path).toBe('/train/l1/review');
    });

    it('shuffles the round by the seed', async () => {
      const { result } = renderSession('/train-random/l1/review?seed=7', {
        mode: 'randomized',
        backend: createBackend(['q1a', 'q1b', 'q2a']),
      });

      await waitFor(() =>
        expect(result.current.session.questions.map((q) => q.id)).toEqual([
          'q1b',
          'q2a',
          'q1a',
        ]),
      );
    });

    it('keeps the shuffled order of the remaining cards after a reload', async () => {
      const backend = createBackend(['q1a', 'q1b', 'q2a']);
      const options = { mode: 'randomized', backend } as const;
      const before = renderSession('/train-random/l1/review?seed=10', options);
      await waitForQuestion(before.result, 'q1a');
      act(() => before.result.current.session.mastered());
      await waitForQuestion(before.result, 'q2a');
      await waitFor(() =>
        expect(before.result.current.session.annotatedCount).toBe(2),
      );
      before.unmount();

      // The browser keeps the history entry with its state.
      const { result } = renderSession(before.result.current.location, options);

      await waitForQuestion(result, 'q2a');
      expect(result.current.session.questions.map((q) => q.id)).toEqual([
        'q2a',
        'q1b',
      ]);
    });

    it('is empty when nothing is flagged', async () => {
      const { result } = renderSession('/train/l1/review');
      await waitFor(() => expect(result.current.session.status).toBe('empty'));
    });

    it.each(['q1a', '__last__'])(
      'reports %s, which is not flagged, as not found',
      async (id) => {
        const { result } = renderSession('/train/l1/c1/q1b', {
          backend: createBackend(['q2a']),
        });
        await waitForQuestion(result, 'q1b');
        act(() => result.current.navigate(`/train/l1/review/${id}`));
        await waitFor(() =>
          expect(result.current.session.status).toBe('not-found'),
        );

        act(() => result.current.session.goToCanonical());
        await waitForQuestion(result, 'q2a');
        // The dead link is gone from the history.
        act(() => result.current.navigate(-1));
        expect(result.current.path).toBe('/train/l1/c1/q1b');
      },
    );
  });

  describe('status', () => {
    it('is loading, not empty, while a Chapter loads', async () => {
      const questions = deferred<Question[]>();
      const backend = createBackend();
      backend.questions.getQuestions.mockReturnValue(questions.promise);
      const { result, statuses } = renderSession('/train/l1', { backend });

      await waitFor(() =>
        expect(result.current.session.chapters).toHaveLength(3),
      );
      expect(result.current.session.status).toBe('loading');

      questions.resolve(backend.questionsOf('c1'));
      await waitFor(() => expect(result.current.session.status).toBe('ready'));
      expect(new Set(statuses)).toEqual(new Set(['loading', 'ready']));
    });

    it('is empty for a Chapter without Questions', async () => {
      const { result } = renderSession('/train/l3/c7');

      await waitFor(() => expect(result.current.session.status).toBe('empty'));
      expect(result.current.session.chapter?.id).toBe('c7');
      expect(result.current.session.question).toBeUndefined();
    });

    it('is empty for a Lecture without Chapters', async () => {
      const { result } = renderSession('/train/l4');

      await waitFor(() => expect(result.current.session.status).toBe('empty'));
      expect(result.current.session.chapters).toEqual([]);
    });

    it('leads out of an empty Chapter in both directions', async () => {
      const { result } = renderSession('/train/l3/c7');
      await waitFor(() => expect(result.current.session.status).toBe('empty'));

      act(() => result.current.session.next());
      expect(result.current.path).toBe('/train/l3/c8');

      act(() => result.current.navigate('/train/l3/c7'));
      await waitFor(() => expect(result.current.session.status).toBe('empty'));
      act(() => result.current.session.previous());
      await waitFor(() => expect(result.current.path).toBe('/train/l3/c6/q6a'));
    });

    it('reports a failed Chapter list as error and retries', async () => {
      const backend = createBackend();
      backend.chapters.getChapters.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      const { result } = renderSession('/train/l1/c1/q1b', { backend });

      await waitFor(() => expect(result.current.session.status).toBe('error'));

      act(() => result.current.session.retry());

      await waitForQuestion(result, 'q1b');
      expect(result.current.session.status).toBe('ready');
      expect(result.current.path).toBe('/train/l1/c1/q1b');
    });

    it('reports failed Questions as error and retries', async () => {
      const backend = createBackend();
      backend.questions.getQuestions.mockImplementationOnce(() => {
        throw new Error('offline');
      });
      const { result } = renderSession('/train/l1/c2/q2a', { backend });

      await waitFor(() => expect(result.current.session.status).toBe('error'));

      act(() => result.current.session.retry());

      await waitForQuestion(result, 'q2a');
      expect(result.current.session.status).toBe('ready');
    });
  });

  describe('moving back onto the last Question (__last__)', () => {
    /** Holds c2's Questions until the test releases them. */
    function holdChapterTwo() {
      const backend = createBackend();
      const c2 = deferred<Question[]>();
      backend.questions.getQuestions.mockImplementation(({ chapterId }) =>
        chapterId === 'c2' ? c2.promise : backend.questionsOf(chapterId),
      );
      return { backend, c2 };
    }

    it('stays loading while the Chapter loads, then replaces the URL', async () => {
      const { backend, c2 } = holdChapterTwo();
      const { result, statuses } = renderSession('/train/l1/c3/q3a', {
        backend,
      });
      await waitForQuestion(result, 'q3a');

      act(() => result.current.session.previous());

      expect(result.current.path).toBe('/train/l1/c2/__last__');
      await waitFor(() =>
        expect(result.current.session.status).toBe('loading'),
      );
      expect(result.current.session.chapter?.id).toBe('c2');

      c2.resolve(backend.questionsOf('c2'));

      await waitFor(() => expect(result.current.path).toBe('/train/l1/c2/q2a'));
      expect(result.current.session.status).toBe('ready');
      // The placeholder is never mistaken for an unknown Question.
      expect(statuses).not.toContain('not-found');
    });

    it('ignores further next/previous presses while it resolves', async () => {
      const { backend, c2 } = holdChapterTwo();
      const { result } = renderSession('/train/l1/c3/q3a', { backend });
      await waitForQuestion(result, 'q3a');

      act(() => result.current.session.previous());
      act(() => result.current.session.previous());
      act(() => result.current.session.next());

      expect(result.current.path).toBe('/train/l1/c2/__last__');
      expect(result.current.session.isFirst).toBe(true);
      expect(result.current.session.isLast).toBe(true);

      c2.resolve(backend.questionsOf('c2'));
      await waitFor(() => expect(result.current.path).toBe('/train/l1/c2/q2a'));

      // One history entry was added, so Back returns to the start.
      act(() => result.current.navigate(-1));
      await waitFor(() => expect(result.current.path).toBe('/train/l1/c3/q3a'));
    });

    it('lands on the Chapter-only URL when that Chapter is empty', async () => {
      const { result } = renderSession('/train/l3/c7/__last__');

      await waitFor(() => expect(result.current.path).toBe('/train/l3/c7'));
      expect(result.current.session.status).toBe('empty');
    });

    it('keeps the URL on failure and resolves after a retry', async () => {
      const backend = createBackend();
      backend.questions.getQuestions.mockImplementation(({ chapterId }) => {
        if (chapterId === 'c2') throw new Error('offline');
        return backend.questionsOf(chapterId);
      });
      const { result } = renderSession('/train/l1/c3/q3a', { backend });
      await waitForQuestion(result, 'q3a');

      act(() => result.current.session.previous());

      await waitFor(() => expect(result.current.session.status).toBe('error'));
      expect(result.current.path).toBe('/train/l1/c2/__last__');

      backend.questions.getQuestions.mockImplementation(({ chapterId }) =>
        backend.questionsOf(chapterId),
      );
      act(() => result.current.session.retry());

      await waitFor(() => expect(result.current.path).toBe('/train/l1/c2/q2a'));
      expect(result.current.session.status).toBe('ready');
    });

    it('never redirects once the learner has moved on', async () => {
      const { backend, c2 } = holdChapterTwo();
      const { result } = renderSession('/train/l1/c3/q3a', { backend });
      await waitForQuestion(result, 'q3a');

      act(() => result.current.session.previous());
      await waitFor(() =>
        expect(result.current.session.status).toBe('loading'),
      );

      // Sidebar selection still works while it resolves.
      act(() =>
        result.current.session.selectChapter(
          result.current.session.chapters[0],
        ),
      );
      await waitForQuestion(result, 'q1a');

      c2.resolve(backend.questionsOf('c2'));
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

      expect(result.current.path).toBe('/train/l1/c1');
      expect(result.current.session.question?.id).toBe('q1a');
    });

    it('resolves again when Back returns to an unresolved entry', async () => {
      const { backend, c2 } = holdChapterTwo();
      const { result } = renderSession('/train/l1/c3/q3a', { backend });
      await waitForQuestion(result, 'q3a');

      act(() => result.current.session.previous());
      act(() =>
        result.current.session.selectChapter(
          result.current.session.chapters[0],
        ),
      );
      await waitForQuestion(result, 'q1a');
      c2.resolve(backend.questionsOf('c2'));

      act(() => result.current.navigate(-1));

      await waitFor(() => expect(result.current.path).toBe('/train/l1/c2/q2a'));

      // Forward still reaches the Chapter the learner had moved to.
      act(() => result.current.navigate(1));
      await waitFor(() => expect(result.current.path).toBe('/train/l1/c1'));
    });

    it('resolves an old __last__ URL opened directly', async () => {
      const { result, statuses } = renderSession('/train/l1/c3/__last__');

      await waitFor(() => expect(result.current.path).toBe('/train/l1/c3/q3b'));
      expect(result.current.session.status).toBe('ready');
      expect(statuses).not.toContain('not-found');
    });

    it('treats __last__ in an unknown Chapter as not found', async () => {
      const { result } = renderSession('/train/l1/nope/__last__');

      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );
      expect(result.current.session.notFound).toBe('chapter');
    });
  });

  describe('unknown ids', () => {
    it('reports an unknown Chapter and goes to the first Chapter', async () => {
      const { result } = renderSession('/train/l1/nope', {
        backend: createBackend(['q3a']),
      });

      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );
      expect(result.current.session.notFound).toBe('chapter');
      expect(result.current.session.chapterIndex).toBe(-1);
      // A first entry (new tab, pasted link) has nothing in-app to go back to.
      expect(result.current.session.canGoBack).toBe(false);

      act(() => result.current.session.goToCanonical());

      expect(result.current.path).toBe('/train/l1/c1');
      await waitForQuestion(result, 'q1a');
    });

    it('goes from an unknown Chapter to where the empty Review leads', async () => {
      const backend = createBackend(['q6a']);
      const counts = deferred<Record<string, number>>();
      backend.questions.getQuestionCountsPerChapter = () => counts.promise;
      const { result, queryClient } = renderSession(
        '/train-random/l3/nope?seed=0',
        {
          backend,
          mode: 'randomized',
        },
      );
      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );
      // Also if the counts arrive only after the click, and not to the Review.
      act(() => result.current.session.goToCanonical());
      expect(result.current.session.status).toBe('loading');
      counts.resolve({ c6: 1, c7: 0, c8: 1 });
      await waitForQuestion(result, 'q8a');
      expect(result.current.path).toBe('/train-random/l3/c8');
      expect(result.current.session.canGoBack).toBe(false);

      backend.questions.getAnnotatedQuestionsByLecture.mockReturnValue([]);
      await act(() => queryClient.invalidateQueries());
      act(() => result.current.session.startReview());
      await waitFor(() => expect(result.current.session.status).toBe('empty'));
      act(() => result.current.session.next());
      expect(result.current.path).toBe('/train-random/l3/c8');
    });

    it('reports an unknown Question and goes to its Chapter', async () => {
      const { result } = renderSession('/train/l1/c3/stale');

      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );
      expect(result.current.session.notFound).toBe('question');
      expect(result.current.session.chapter?.id).toBe('c3');

      act(() => result.current.session.goToCanonical());

      expect(result.current.path).toBe('/train/l1/c3');
      await waitForQuestion(result, 'q3a');
    });

    it('reports an unknown Chapter in a Lecture without Chapters', async () => {
      const { result } = renderSession('/train/l4/deleted/__last__');

      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );
      expect(result.current.session.notFound).toBe('chapter');

      act(() => result.current.session.goToCanonical());

      expect(result.current.path).toBe('/train/l4');
      await waitFor(() => expect(result.current.session.status).toBe('empty'));
    });

    it('offers no Back after the first entry was replaced', async () => {
      const { result, backend, queryClient } = renderSession(
        '/train/l1/c3/__last__',
      );
      await waitFor(() => expect(result.current.path).toBe('/train/l1/c3/q3b'));

      // The Question disappears on a later refetch.
      backend.questions.getQuestions.mockImplementation(({ chapterId }) =>
        backend.questionsOf(chapterId).filter((q) => q.id !== 'q3b'),
      );
      await act(() => queryClient.invalidateQueries());

      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );
      expect(result.current.session.canGoBack).toBe(false);
    });

    it('still offers Back after an in-app entry was replaced', async () => {
      const { result } = renderSession('/train/l1/c3/q3a');
      await waitForQuestion(result, 'q3a');

      act(() => result.current.session.previous());

      await waitFor(() => expect(result.current.path).toBe('/train/l1/c2/q2a'));
      expect(result.current.session.canGoBack).toBe(true);
    });

    it('reports an unknown Question in an empty Chapter', async () => {
      const { result } = renderSession('/train/l3/c7/stale');

      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );
      expect(result.current.session.notFound).toBe('question');
    });

    it('offers Back after an in-app navigation', async () => {
      const { result } = renderSession('/train/l1/c1/q1a');
      await waitForQuestion(result, 'q1a');

      act(() => result.current.navigate('/train/l1/c1/stale'));

      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );
      expect(result.current.session.canGoBack).toBe(true);

      act(() => result.current.session.goBack());

      await waitFor(() => expect(result.current.path).toBe('/train/l1/c1/q1a'));
      expect(result.current.session.status).toBe('ready');
    });

    it('keeps the sidebar usable', async () => {
      const { result } = renderSession('/train/l1/nope');
      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );

      act(() =>
        result.current.session.selectChapter(
          result.current.session.chapters[1],
        ),
      );

      expect(result.current.path).toBe('/train/l1/c2');
      await waitForQuestion(result, 'q2a');
    });

    it('ignores next and previous', async () => {
      const { result } = renderSession('/train/l1/c1/stale');
      await waitFor(() =>
        expect(result.current.session.status).toBe('not-found'),
      );

      act(() => result.current.session.next());
      act(() => result.current.session.previous());

      expect(result.current.path).toBe('/train/l1/c1/stale');
    });
  });
});
