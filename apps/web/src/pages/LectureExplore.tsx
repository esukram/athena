import { ArrowRight, ListTree, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';

import { useEffect, useState } from 'react';

import type { Chapter, Question } from '@athena/api';
import {
  type PlacePictureView,
  cardTitle,
  isImportant,
} from '@athena/domain/explorer';

import { ChapterMenu } from '../components/ChapterMenu';
import { ErrorState } from '../components/ErrorState';
import { LoadingState } from '../components/LoadingState';
import { SpeechPlayButton } from '../components/SpeechPlayButton';
import { Button } from '../components/buttons/Button';
import { ExplorerAnswer } from '../components/explorer/ExplorerAnswer';
import { ExplorerGate } from '../components/explorer/ExplorerGate';
import { ExplorerPicture } from '../components/explorer/ExplorerPicture';
import { ExplorerRecall } from '../components/explorer/ExplorerRecall';
import { ExplorerSteps } from '../components/explorer/ExplorerSteps';
import { LearningPath } from '../components/explorer/LearningPath';
import {
  type ExplorerStep,
  type RecallProgress,
  explorerSearch,
  parseStep,
} from '../components/explorer/steps';
import { useExploredChapters } from '../hooks/useExploredChapters';
import { useReviewList } from '../hooks/useReviewList';
import { hasModifierKey } from '../utils/hasModifierKey';
import { trpc } from '../utils/trpc';

/** `#/explore/:id/:chapterId?step=&question=` */
export const LectureExplore = () => (
  <ExplorerGate>
    <Explorer />
  </ExplorerGate>
);

const Explorer = () => {
  const { id, chapterId } = useParams<{ id: string; chapterId?: string }>();
  const lectureId = id!;
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const step = parseStep(searchParams.get('step'));
  const questionId = searchParams.get('question') ?? undefined;
  const recallProgress = useLocation().state as RecallProgress | null;
  const [isPathOpen, setIsPathOpen] = useState(false);
  const { explored, markExplored } = useExploredChapters();
  const toReview = useReviewList(lectureId);

  const lectureQuery = trpc.lectures.getLecture.useQuery({ id: lectureId });
  const chaptersQuery = trpc.chapters.getChapters.useQuery({ lectureId });
  const firstQuestionsQuery =
    trpc.questions.getFirstQuestionsByLecture.useQuery({ lectureId });

  const chapters = chaptersQuery.data ?? [];
  // Like in Learn, a missing or unknown id selects the first Chapter.
  const index = Math.max(
    chapters.findIndex((c) => c.id === chapterId),
    0,
  );
  const chapter: Chapter | undefined = chapters[index];
  const next: Chapter | undefined = chapters[index + 1];
  const previous: Chapter | undefined = chapters[index - 1];

  const questionsQuery = trpc.questions.getQuestions.useQuery(
    { chapterId: chapter?.id ?? '' },
    { enabled: !!chapter },
  );

  const titlesQuery = trpc.explorer.getLessonTitles.useQuery({ lectureId });
  const lessonQuery = trpc.explorer.getLesson.useQuery(
    { chapterId: chapter?.id ?? '' },
    { enabled: !!chapter },
  );
  const questionPicturesQuery = trpc.explorer.getQuestionPictures.useQuery(
    { chapterId: chapter?.id ?? '' },
    { enabled: !!chapter },
  );

  const queries = [
    lectureQuery,
    chaptersQuery,
    firstQuestionsQuery,
    titlesQuery,
    ...(chapter ? [questionsQuery, lessonQuery, questionPicturesQuery] : []),
  ];
  // Not by truthiness: a Chapter without a lesson has `null`.
  const isPageShown =
    !!lectureQuery.data &&
    !!chapter &&
    queries.every((query) => query.data !== undefined);

  const questions = questionsQuery.data ?? [];
  const answered = questions.filter((q) => q.answer.trim());
  const stepQuestions = step === 'recall' ? answered : questions;
  // As with the Chapter, a missing or unknown id selects the first one.
  const question: Question | undefined =
    stepQuestions.find((q) => q.id === questionId) ?? stepQuestions[0];

  const position = explorerSearch(
    step,
    step === 'discover' ? undefined : question?.id,
  );

  const titleOf = (c: Chapter) => {
    const lessonTitle = titlesQuery.data?.[c.id];
    if (lessonTitle) return lessonTitle;
    const first = firstQuestionsQuery.data?.[c.id]?.question;
    return first ? cardTitle(first) : t('common.untitled');
  };
  // `goTo` and the arrow keys render within the event, so an arrow key right after
  // it starts from the new Chapter. What is already open gets no new history entry.
  const goTo = (
    target: string,
    targetStep: ExplorerStep = 'discover',
    targetQuestionId?: string,
    state?: RecallProgress | null,
  ) =>
    navigate(
      `/explore/${lectureId}/${target}${explorerSearch(targetStep, targetQuestionId)}`,
      {
        flushSync: true,
        // The recall step is one entry: Back must not rate a Question again.
        replace:
          target === chapter?.id &&
          targetStep === step &&
          (step === 'recall' ||
            (targetQuestionId ?? questions[0]?.id) === question?.id),
        state,
      },
    );

  useEffect(() => {
    // Not on the loading and error screens, which show no Chapter.
    if (!isPageShown) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      // The learning path is a dialog with a search field of its own.
      if (
        document.querySelector('dialog[open]') ||
        event.target instanceof HTMLInputElement
      ) {
        return;
      }
      if (hasModifierKey(event)) return;
      const target =
        event.key === 'ArrowRight'
          ? next
          : event.key === 'ArrowLeft'
            ? previous
            : undefined;
      if (target) {
        navigate(`/explore/${lectureId}/${target.id}`, { flushSync: true });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPageShown, lectureId, navigate, next, previous]);

  // Each step starts at its top, also when the last one was scrolled.
  const activeId = chapter?.id;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activeId, step]);

  // Pending, not only loading: a request that waits offline has no answer yet.
  if (queries.some((query) => query.isPending)) return <LoadingState />;
  // A failed refetch keeps what is on the page.
  if (queries.some((query) => query.isLoadingError)) {
    return (
      <ErrorState
        message={t('explorer.loadFailed')}
        actionLabel={t('common.retry')}
        onAction={() => queries.forEach((query) => void query.refetch())}
      />
    );
  }
  if (!lectureQuery.data) {
    return (
      <ErrorState
        message={t('lectureEdit.lectureNotFound')}
        actionLabel={t('lectureEdit.backToOverview')}
        onAction={() => navigate('/')}
      />
    );
  }
  if (!chapter) {
    return (
      <ErrorState
        message={t('lectureTrain.noChaptersYet')}
        actionLabel={t('lectureTrain.addChapters')}
        onAction={() => navigate(`/edit/${lectureId}`)}
      />
    );
  }

  const title = titleOf(chapter);
  const picture = lessonQuery.data?.picture ?? null;

  return (
    <>
      <main className="relative isolate flex flex-1 flex-col overflow-clip">
        {/* Without a picture, the first letter stands large in its place. */}
        <div className="explorer-backdrop" aria-hidden>
          {!picture && title.charAt(0).toUpperCase()}
        </div>

        <div className="container mx-auto flex items-center justify-between gap-3 px-4 pt-5">
          <p className="min-w-0 truncate text-sm font-semibold text-ink-soft">
            {[lectureQuery.data.title, chapter.association]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            {toReview.length > 0 && (
              <Button
                variant="secondary"
                onClick={() =>
                  navigate(
                    `/explore/${lectureId}/${toReview[0]}/edit?review&from=${chapter.id}${position.replace('?', '&')}`,
                    { state: recallProgress },
                  )
                }
                className="flex items-center gap-2"
              >
                <Sparkles size={16} />
                <span className="max-sm:sr-only">
                  {t('explorer.toReview', { count: toReview.length })}
                </span>
                <span aria-hidden className="sm:hidden">
                  {t('explorer.toReviewShort', { count: toReview.length })}
                </span>
              </Button>
            )}
            <ChapterMenu
              // Closes the editor when the user goes to another Chapter, but not
              // when a refetch changes which one is the first.
              key={`${lectureId}/${chapterId ?? ''}`}
              chapter={chapter}
              lectureId={lectureId}
              questionId={
                step === 'discover' || recallProgress?.isFinished
                  ? undefined
                  : question?.id
              }
              explorerPosition={{ search: position, state: recallProgress }}
            />
            <Button
              variant="ghost"
              onClick={() => setIsPathOpen(true)}
              className="flex items-center gap-2 bg-surface"
            >
              <ListTree size={18} />
              <span className="max-sm:sr-only">
                {t('explorer.learningPath')}
              </span>
            </Button>
          </div>
        </div>

        <article
          key={`${chapter.id}-${step}`}
          className="explorer-enter container mx-auto flex flex-1 flex-col px-4 py-8 md:py-12"
        >
          <div
            className={
              step === 'read'
                ? 'w-full'
                : step === 'recall'
                  ? 'w-full max-w-4xl'
                  : picture
                    ? 'my-auto grid items-center gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]'
                    : 'my-auto max-w-3xl'
            }
          >
            {step === 'discover' && picture && (
              <div className="lg:order-2">
                <ExplorerPicture key={picture.id} picture={picture} />
              </div>
            )}
            {step === 'discover' && (
              <Discover
                title={title}
                isNarrow={picture !== null}
                // An intro for cards that have changed since may be wrong.
                intro={
                  lessonQuery.data && !lessonQuery.data.isStale
                    ? lessonQuery.data.intro
                    : undefined
                }
                questions={questions}
                onContinue={() => goTo(chapter.id, 'read')}
              />
            )}
            {step === 'read' && (
              <Read
                questions={questions}
                question={question}
                pictures={questionPicturesQuery.data?.pictures ?? {}}
                onSelect={(target) => goTo(chapter.id, 'read', target)}
                onContinue={() => goTo(chapter.id, 'recall')}
              />
            )}
            {step === 'recall' && (
              <ExplorerRecall
                lectureId={lectureId}
                chapterId={chapter.id}
                questions={answered}
                question={question}
                progress={recallProgress ?? undefined}
                onProgress={(target, progress) =>
                  goTo(chapter.id, 'recall', target, progress)
                }
                nextTitle={next && titleOf(next)}
                onNext={() => next && goTo(next.id)}
                onRead={() => goTo(chapter.id, 'read')}
                onFinished={() => markExplored(chapter.id)}
              />
            )}
          </div>
        </article>

        <div className="container mx-auto px-4 pb-6">
          <ExplorerSteps
            current={step}
            onSelect={(target) =>
              // The open step stays where it is.
              target === step
                ? goTo(chapter.id, target, questionId, recallProgress)
                : goTo(chapter.id, target)
            }
          />
        </div>
      </main>

      {isPathOpen && (
        <LearningPath
          lectureTitle={lectureQuery.data.title}
          chapters={chapters.map((c) => ({
            id: c.id,
            title: titleOf(c),
            isExplored: explored.has(c.id),
            isToReview: toReview.includes(c.id),
          }))}
          currentId={chapter.id}
          onSelect={(target) => {
            setIsPathOpen(false);
            goTo(target);
          }}
          onClose={() => setIsPathOpen(false)}
        />
      )}
    </>
  );
};

const Discover = ({
  title,
  isNarrow,
  intro,
  questions,
  onContinue,
}: {
  title: string;
  /** Shares the width with a picture. */
  isNarrow: boolean;
  intro?: string;
  questions: Question[];
  onContinue: () => void;
}) => {
  const { t } = useTranslation();
  // Many Chapters are named by a whole question: the longer, the smaller.
  const longestWord = Math.max(...title.split(/[\s-]+/).map((w) => w.length));
  // Measured with real titles: longer words would break in the middle.
  const size =
    title.length <= 20 && longestWord <= (isNarrow ? 10 : 13)
      ? 'text-5xl sm:text-7xl lg:text-7xl xl:text-8xl'
      : title.length <= 45 && !(isNarrow && longestWord > 18)
        ? 'text-4xl sm:text-5xl xl:text-6xl'
        : 'text-3xl sm:text-4xl xl:text-5xl';

  return (
    <div className="min-w-0">
      <h1 className={`explorer-title ${size}`}>{title}</h1>
      {questions[0] && isImportant(questions[0].question) && (
        <p className="mt-4 text-sm font-semibold text-accent-soft-ink">
          {t('explorer.important')}
        </p>
      )}
      {intro ? (
        <p className="explorer-lead">{intro}</p>
      ) : (
        <QuestionOutline questions={questions} />
      )}
      <div className="mt-8 flex items-center gap-3">
        <Button
          size="lg"
          onClick={onContinue}
          className="flex items-center gap-2"
        >
          {t('explorer.startReading')}
          <ArrowRight size={19} />
        </Button>
        {intro && (
          // The study content is German, whatever the language of the UI.
          <SpeechPlayButton
            text={`${title}. ${intro}`}
            language="de"
            playLabel={t('explorer.listen')}
          />
        )}
      </div>
    </div>
  );
};

const QuestionOutline = ({ questions }: { questions: Question[] }) => {
  const { t } = useTranslation();
  return (
    <>
      <p className="explorer-lead">
        {t('explorer.questionCount', { count: questions.length })}
      </p>
      {questions.length > 1 && (
        <ul className="mt-4 list-disc space-y-1 pl-5 text-ink marker:text-accent">
          {questions.map((question) => (
            <li key={question.id}>{cardTitle(question.question)}</li>
          ))}
        </ul>
      )}
    </>
  );
};

const Read = ({
  questions,
  question,
  pictures,
  onSelect,
  onContinue,
}: {
  questions: Question[];
  /** The open one. None if the Chapter has no Questions. */
  question: Question | undefined;
  /** By Question id. */
  pictures: Record<string, PlacePictureView>;
  onSelect: (questionId: string) => void;
  onContinue: () => void;
}) => {
  const { t } = useTranslation();
  if (!question) {
    return (
      <p className="explorer-lead italic">{t('lectureTrain.noContentYet')}</p>
    );
  }
  const index = questions.indexOf(question);
  const next: Question | undefined = questions[index + 1];
  const picture = pictures[question.id]?.current;
  return (
    <>
      {questions.length > 1 && (
        <nav
          aria-label={t('explorer.questionsInChapter')}
          className="mb-6 flex max-w-4xl flex-wrap gap-2"
        >
          {questions.map((q, i) => (
            <button
              key={q.id}
              type="button"
              aria-current={i === index ? 'true' : undefined}
              onClick={() => onSelect(q.id)}
              className={`min-h-9 rounded-2xl border px-4 py-1.5 text-left text-sm font-semibold transition-colors ${
                i === index
                  ? 'border-transparent bg-accent-soft text-accent-soft-ink'
                  : 'border-border bg-surface text-ink-soft hover:text-ink'
              }`}
            >
              {cardTitle(q.question)}
            </button>
          ))}
        </nav>
      )}
      <div
        className={
          picture
            ? 'grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]'
            : 'max-w-4xl'
        }
      >
        <div className="min-w-0">
          <h2 className="explorer-heading">{cardTitle(question.question)}</h2>
          <ExplorerAnswer answer={question.answer} />
          <div className="mt-7 flex flex-wrap items-center gap-4">
            <Button
              size="lg"
              onClick={() => (next ? onSelect(next.id) : onContinue())}
              className="flex items-center gap-2"
            >
              {next ? t('explorer.nextQuestion') : t('explorer.startRecall')}
              <ArrowRight size={18} />
            </Button>
            <span className="text-sm font-semibold text-ink-soft">
              {t('lectureTrain.questionProgress', {
                current: index + 1,
                total: questions.length,
              })}
            </span>
          </div>
        </div>
        {picture && (
          <div className="lg:sticky lg:top-below-app-header">
            <ExplorerPicture key={picture.id} picture={picture} />
          </div>
        )}
      </div>
    </>
  );
};
