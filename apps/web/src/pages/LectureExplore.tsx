import { ArrowRight, ListTree } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';

import { useEffect, useState } from 'react';

import type { Chapter, Question } from '@athena/api';
import { cardTitle, isImportant } from '@athena/domain/explorer';

import { AppHeader } from '../components/AppHeader';
import { ChapterMenu } from '../components/ChapterMenu';
import { ErrorState } from '../components/ErrorState';
import { LoadingState } from '../components/LoadingState';
import { Button } from '../components/buttons/Button';
import { ExplorerAnswer } from '../components/explorer/ExplorerAnswer';
import { ExplorerRecall } from '../components/explorer/ExplorerRecall';
import { ExplorerSteps } from '../components/explorer/ExplorerSteps';
import { LearningPath } from '../components/explorer/LearningPath';
import { type ExplorerStep, parseStep } from '../components/explorer/steps';
import { useExploredChapters } from '../hooks/useExploredChapters';
import { useExplorerStatus } from '../hooks/useExplorerStatus';
import { trpc } from '../utils/trpc';

/** `#/explore/:id/:chapterId?step=`. Without Explorer it is the Learn page. */
export const LectureExplore = () => {
  const { id, chapterId } = useParams<{ id: string; chapterId?: string }>();
  const { status } = useExplorerStatus();

  if (status === 'checking') return <LoadingState />;
  if (status === 'off') {
    return (
      <Navigate
        to={['/learn', id, chapterId].filter(Boolean).join('/')}
        replace
      />
    );
  }
  return <Explorer lectureId={id!} chapterId={chapterId} />;
};

const Explorer = ({
  lectureId,
  chapterId,
}: {
  lectureId: string;
  chapterId?: string;
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const step = parseStep(searchParams.get('step'));
  const [isPathOpen, setIsPathOpen] = useState(false);
  const { explored, markExplored } = useExploredChapters();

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

  const titleOf = (c: Chapter) => {
    const first = firstQuestionsQuery.data?.[c.id]?.question;
    return first ? cardTitle(first) : t('common.untitled');
  };
  const goTo = (target: string, targetStep: ExplorerStep = 'discover') =>
    navigate(
      `/explore/${lectureId}/${target}${targetStep === 'discover' ? '' : `?step=${targetStep}`}`,
    );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // The learning path is a dialog with a search field of its own.
      if (
        document.querySelector('dialog[open]') ||
        event.target instanceof HTMLInputElement
      ) {
        return;
      }
      const target =
        event.key === 'ArrowRight'
          ? next
          : event.key === 'ArrowLeft'
            ? previous
            : undefined;
      if (target) navigate(`/explore/${lectureId}/${target.id}`);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lectureId, navigate, next, previous]);

  // Each step starts at its top, also when the last one was scrolled.
  const activeId = chapter?.id;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activeId, step]);

  if (
    lectureQuery.isLoading ||
    chaptersQuery.isLoading ||
    firstQuestionsQuery.isLoading ||
    questionsQuery.isLoading
  ) {
    return <LoadingState />;
  }
  if (
    lectureQuery.isError ||
    chaptersQuery.isError ||
    firstQuestionsQuery.isError ||
    questionsQuery.isError
  ) {
    return (
      <ErrorState
        message={t('explorer.loadFailed')}
        actionLabel={t('common.retry')}
        onAction={() => {
          void lectureQuery.refetch();
          void chaptersQuery.refetch();
          void firstQuestionsQuery.refetch();
          if (chapter) void questionsQuery.refetch();
        }}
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

  const questions = questionsQuery.data ?? [];
  const answered = questions.filter((question) => question.answer.trim());
  const title = titleOf(chapter);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <AppHeader back={{ to: '/', label: t('lectureTrain.backToLectures') }} />
      <main className="relative isolate flex flex-1 flex-col overflow-hidden">
        <div className="explorer-backdrop" aria-hidden>
          {title.charAt(0).toUpperCase()}
        </div>

        <div className="container mx-auto flex items-center justify-between gap-3 px-4 pt-5">
          <p className="min-w-0 truncate text-sm font-semibold text-ink-soft">
            {[lectureQuery.data.title, chapter.association]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <ChapterMenu chapter={chapter} lectureId={lectureId} />
            <Button
              variant="ghost"
              onClick={() => setIsPathOpen(true)}
              className="flex items-center gap-2 bg-surface"
            >
              <ListTree size={18} />
              {t('explorer.learningPath')}
            </Button>
          </div>
        </div>

        <article
          key={`${chapter.id}-${step}`}
          className="explorer-enter container mx-auto flex flex-1 flex-col px-4 py-8 md:py-12"
        >
          <div
            className={
              step === 'discover' ? 'my-auto max-w-3xl' : 'w-full max-w-4xl'
            }
          >
            {step === 'discover' && (
              <Discover
                title={title}
                questions={questions}
                onContinue={() => goTo(chapter.id, 'read')}
              />
            )}
            {step === 'read' && (
              <Read
                // Editing the cards starts the step again.
                key={questions.map((q) => q.id).join()}
                questions={questions}
                onContinue={() => goTo(chapter.id, 'recall')}
              />
            )}
            {step === 'recall' && (
              <ExplorerRecall
                key={answered.map((q) => q.id).join()}
                lectureId={lectureId}
                chapterId={chapter.id}
                questions={answered}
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
            onSelect={(target) => goTo(chapter.id, target)}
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
          }))}
          currentId={chapter.id}
          onSelect={(target) => {
            setIsPathOpen(false);
            goTo(target);
          }}
          onClose={() => setIsPathOpen(false)}
        />
      )}
    </div>
  );
};

const Discover = ({
  title,
  questions,
  onContinue,
}: {
  title: string;
  questions: Question[];
  onContinue: () => void;
}) => {
  const { t } = useTranslation();
  // Many Chapters are named by a whole question: the longer, the smaller.
  const size =
    title.length <= 20
      ? 'text-5xl sm:text-7xl lg:text-8xl'
      : title.length <= 45
        ? 'text-4xl sm:text-5xl lg:text-6xl'
        : 'text-3xl sm:text-4xl lg:text-5xl';

  return (
    <>
      <h1 className={`explorer-title ${size}`}>{title}</h1>
      {questions[0] && isImportant(questions[0].question) && (
        <p className="mt-4 text-sm font-semibold text-accent-soft-ink">
          {t('explorer.important')}
        </p>
      )}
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
      <div className="mt-8">
        <Button
          size="lg"
          onClick={onContinue}
          className="flex items-center gap-2"
        >
          {t('explorer.startReading')}
          <ArrowRight size={19} />
        </Button>
      </div>
    </>
  );
};

const Read = ({
  questions,
  onContinue,
}: {
  questions: Question[];
  onContinue: () => void;
}) => {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const question: Question | undefined = questions[index];
  const isLast = index >= questions.length - 1;

  if (!question) {
    return (
      <p className="explorer-lead italic">{t('lectureTrain.noContentYet')}</p>
    );
  }
  return (
    <>
      {questions.length > 1 && (
        <nav
          aria-label={t('explorer.questionsInChapter')}
          className="mb-6 flex flex-wrap gap-2"
        >
          {questions.map((q, i) => (
            <button
              key={q.id}
              type="button"
              aria-current={i === index ? 'true' : undefined}
              onClick={() => setIndex(i)}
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
      <h2 className="explorer-heading">{cardTitle(question.question)}</h2>
      <ExplorerAnswer answer={question.answer} />
      <div className="mt-7 flex flex-wrap items-center gap-4">
        <Button
          size="lg"
          onClick={() => (isLast ? onContinue() : setIndex(index + 1))}
          className="flex items-center gap-2"
        >
          {isLast ? t('explorer.startRecall') : t('explorer.nextQuestion')}
          <ArrowRight size={18} />
        </Button>
        <span className="text-sm font-semibold text-ink-soft">
          {t('lectureTrain.questionProgress', {
            current: index + 1,
            total: questions.length,
          })}
        </span>
      </div>
    </>
  );
};
