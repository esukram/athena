import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import { useNavigate, useParams } from 'react-router-dom';

import { type FormEvent, useState } from 'react';

import type { Question } from '@athena/api';
import {
  type ExplorerLessonView,
  cardTitle,
  sourceTextOf,
} from '@athena/domain/explorer';

import { AppHeader } from '../components/AppHeader';
import { ErrorState } from '../components/ErrorState';
import { LoadingState } from '../components/LoadingState';
import { Button } from '../components/buttons/Button';
import { ExplorerGate } from '../components/explorer/ExplorerGate';
import { trpc } from '../utils/trpc';

const TITLE_MAX = 80;
const INTRO_MAX = 600;

/** `#/explore/:id/:chapterId/edit`: writes the way into one Chapter. */
export const LessonEdit = () => {
  const { id, chapterId } = useParams<{ id: string; chapterId: string }>();
  return (
    <ExplorerGate>
      <LessonEditor key={chapterId} lectureId={id!} chapterId={chapterId!} />
    </ExplorerGate>
  );
};

const LessonEditor = ({
  lectureId,
  chapterId,
}: {
  lectureId: string;
  chapterId: string;
}) => {
  const { t } = useTranslation();
  const lessonQuery = trpc.explorer.getLesson.useQuery({ chapterId });
  const questionsQuery = trpc.questions.getQuestions.useQuery({ chapterId });
  const queries = [lessonQuery, questionsQuery];

  // The form starts from the server's answer, never from an older cached one.
  // Once it is open, a failed refetch must not take away what was written.
  const [isOpen, setIsOpen] = useState(false);
  if (
    !isOpen &&
    queries.every((query) => query.isFetchedAfterMount && query.isSuccess)
  ) {
    setIsOpen(true);
  }

  if (isOpen && questionsQuery.data && lessonQuery.data !== undefined) {
    return (
      <LessonForm
        lectureId={lectureId}
        chapterId={chapterId}
        lesson={lessonQuery.data}
        questions={questionsQuery.data}
      />
    );
  }
  if (queries.some((query) => query.isError)) {
    return (
      <ErrorState
        message={t('explorer.loadFailed')}
        actionLabel={t('common.retry')}
        onAction={() => queries.forEach((query) => void query.refetch())}
      />
    );
  }
  return <LoadingState />;
};

interface LessonFormProps {
  lectureId: string;
  chapterId: string;
  lesson: ExplorerLessonView | null;
  questions: Question[];
}

const LessonForm = ({
  lectureId,
  chapterId,
  lesson,
  questions,
}: LessonFormProps) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const utils = trpc.useUtils();
  const [title, setTitle] = useState(lesson?.title ?? '');
  const [intro, setIntro] = useState(lesson?.intro ?? '');
  const isDirty =
    title !== (lesson?.title ?? '') || intro !== (lesson?.intro ?? '');
  // The cards can change while the author writes. What they accept must rest on
  // the cards they have seen.
  const sourceText = sourceTextOf(questions);
  const [reviewedSource, setReviewedSource] = useState(sourceText);
  const cardsChanged = sourceText !== reviewedSource;
  const canSave = title.trim() !== '' && intro.trim() !== '' && !cardsChanged;

  const chapterUrl = `/explore/${lectureId}/${chapterId}`;
  const finish = async () => {
    await Promise.all([
      utils.explorer.getLesson.invalidate({ chapterId }),
      utils.explorer.getLessonTitles.invalidate({ lectureId }),
    ]);
    navigate(chapterUrl);
  };
  const save = trpc.explorer.saveLesson.useMutation({
    onSuccess: finish,
    onError: (error) => {
      // Show the cards as they are now, and no accepted intro for the old ones.
      // What the author wrote stays.
      if (error.data?.code === 'CONFLICT') {
        void utils.questions.getQuestions.invalidate({ chapterId });
        utils.explorer.getLesson.setData(
          { chapterId },
          (cached) => cached && { ...cached, isStale: true },
        );
        void utils.explorer.getLesson.invalidate({ chapterId });
      }
    },
  });
  const remove = trpc.explorer.deleteLesson.useMutation({ onSuccess: finish });
  const isBusy = save.isPending || remove.isPending;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSave || isBusy) return;
    save.mutate({ chapterId, title, intro, sourceText: reviewedSource });
  };

  const field =
    'w-full rounded-lg border border-border bg-bg px-4 py-3 text-ink';

  return (
    <div className="min-h-screen bg-background">
      <AppHeader back={{ to: chapterUrl, label: t('lessonEdit.back') }} />
      <main className="container mx-auto px-4 py-8 md:py-10">
        <h1 className="text-3xl md:text-4xl">{t('lessonEdit.title')}</h1>
        <p className="mt-2 max-w-2xl text-ink-soft">
          {t('lessonEdit.subtitle')}
        </p>
        {lesson?.isStale && (
          <p
            role="status"
            className="mt-5 max-w-2xl rounded-lg bg-accent-soft px-4 py-3 text-sm font-medium text-accent-soft-ink"
          >
            {t('lessonEdit.stale')}
          </p>
        )}

        <div className="mt-7 grid items-start gap-7 lg:grid-cols-[1fr_1.25fr]">
          <section
            aria-labelledby="lesson-cards"
            className="rounded-xl bg-surface-2 p-5 max-lg:order-2 sm:p-6"
          >
            <h2 id="lesson-cards" className="mb-4 text-lg">
              {t('lessonEdit.cards')}
            </h2>
            <div className="divide-y divide-border">
              {questions.map((question) => (
                <div key={question.id} className="py-4 first:pt-0 last:pb-0">
                  <h3 className="mb-2 text-base">
                    {cardTitle(question.question)}
                  </h3>
                  <div className="prose prose-sm dark:prose-invert max-w-none">
                    <ReactMarkdown>{question.answer}</ReactMarkdown>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <form
            onSubmit={handleSubmit}
            className="space-y-5 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:sticky lg:top-24"
          >
            <div>
              <label
                htmlFor="lesson-title"
                className="mb-2 block text-sm font-semibold"
              >
                {t('lessonEdit.titleLabel')}
              </label>
              <input
                id="lesson-title"
                value={title}
                maxLength={TITLE_MAX}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('lessonEdit.titlePlaceholder')}
                className={field}
              />
            </div>
            <div>
              <label
                htmlFor="lesson-intro"
                className="mb-2 block text-sm font-semibold"
              >
                {t('lessonEdit.introLabel')}
              </label>
              <textarea
                id="lesson-intro"
                value={intro}
                rows={6}
                maxLength={INTRO_MAX}
                onChange={(e) => setIntro(e.target.value)}
                placeholder={t('lessonEdit.introPlaceholder')}
                aria-describedby="lesson-intro-hint"
                className={`${field} resize-y leading-relaxed`}
              />
              <p id="lesson-intro-hint" className="mt-1 text-sm text-ink-soft">
                {t('lessonEdit.introHint', { count: intro.length })}
              </p>
            </div>

            {cardsChanged ? (
              <div
                role="alert"
                className="rounded-lg bg-accent-soft px-4 py-3 text-sm font-medium text-accent-soft-ink"
              >
                <p>{t('lessonEdit.cardsChanged')}</p>
                <Button
                  size="sm"
                  onClick={() => {
                    setReviewedSource(sourceText);
                    save.reset();
                  }}
                  className="mt-3"
                >
                  {t('lessonEdit.cardsReviewed')}
                </Button>
              </div>
            ) : (
              (save.isError || remove.isError) && (
                <p role="alert" className="text-sm font-medium text-error">
                  {t('lessonEdit.saveFailed')}
                </p>
              )
            )}

            <div className="flex flex-wrap gap-3">
              <Button type="submit" size="lg" disabled={!canSave || isBusy}>
                {t('lessonEdit.accept')}
              </Button>
              <Button
                variant="ghost"
                size="lg"
                onClick={() => {
                  if (!isDirty || confirm(t('lessonEdit.confirmDiscard'))) {
                    navigate(chapterUrl);
                  }
                }}
              >
                {t('common.cancel')}
              </Button>
              {lesson && (
                <Button
                  variant="ghost"
                  size="lg"
                  disabled={isBusy}
                  onClick={() => {
                    if (confirm(t('lessonEdit.confirmRemove'))) {
                      remove.mutate({ chapterId });
                    }
                  }}
                  className="text-error sm:ml-auto"
                >
                  {t('lessonEdit.remove')}
                </Button>
              )}
            </div>
          </form>
        </div>
      </main>
    </div>
  );
};
