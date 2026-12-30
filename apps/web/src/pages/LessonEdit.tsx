import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';

import { type FormEvent, useEffect, useRef, useState } from 'react';

import { useIsMutating } from '@tanstack/react-query';

import type { Question } from '@athena/api';
import {
  type DraftView,
  type ExplorerLessonView,
  type PauseReason,
  cardTitle,
  sourceTextOf,
} from '@athena/domain/explorer';

import { ErrorState } from '../components/ErrorState';
import { LoadingState } from '../components/LoadingState';
import { Button } from '../components/buttons/Button';
import { DraftPanel } from '../components/explorer/DraftPanel';
import { ExplorerGate } from '../components/explorer/ExplorerGate';
import { PictureSection } from '../components/explorer/PictureSection';
import { PicturesToReview } from '../components/explorer/PicturesToReview';
import { QuestionPictures } from '../components/explorer/QuestionPictures';
import { pathFromEditor } from '../components/explorer/steps';
import { useConfirmLeave } from '../hooks/useConfirmLeave';
import { useLoadedFresh } from '../hooks/useLoadedFresh';
import { useReviewList } from '../hooks/useReviewList';
import { revealMessage } from '../utils/revealMessage';
import { trpc } from '../utils/trpc';

const TITLE_MAX = 80;
const INTRO_MAX = 600;

/**
 * `#/explore/:id/:chapterId/edit`: writes the way into one Chapter. With
 * `?review`, it goes on to the next Chapter that awaits the author. It leads
 * back to the `?step=&question=` it was opened from.
 */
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
  const draftQuery = trpc.explorer.getDraft.useQuery(
    { chapterId },
    {
      refetchInterval: ({ state }) => {
        const draftState = state.data?.draft?.state;
        if (draftState === 'waiting') return 2_000;
        return draftState === 'scheduled' ? 30_000 : false;
      },
    },
  );
  const queries = [lessonQuery, questionsQuery, draftQuery];

  const isLoaded = useLoadedFresh(queries);

  if (
    isLoaded &&
    questionsQuery.data &&
    draftQuery.data &&
    lessonQuery.data !== undefined
  ) {
    return (
      <LessonForm
        lectureId={lectureId}
        chapterId={chapterId}
        lesson={lessonQuery.data}
        questions={questionsQuery.data}
        draft={draftQuery.data.draft}
        pauseReason={draftQuery.data.pauseReason}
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
  draft: DraftView | null;
  pauseReason: PauseReason | null;
}

const LessonForm = ({
  lectureId,
  chapterId,
  lesson,
  questions,
  draft,
  pauseReason,
}: LessonFormProps) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const utils = trpc.useUtils();

  // The form starts from the draft, else from the lesson. When that changes,
  // it follows, unless the author has written something of their own.
  const start =
    draft?.state === 'ready' && draft.text
      ? {
          title: draft.text.title,
          intro: draft.text.sentences.map(({ text }) => text).join(' '),
        }
      : { title: lesson?.title ?? '', intro: lesson?.intro ?? '' };
  const [base, setBase] = useState(start);
  const [title, setTitle] = useState(start.title);
  const [intro, setIntro] = useState(start.intro);
  const isDirty = title !== base.title || intro !== base.intro;
  const hasNewStart = start.title !== base.title || start.intro !== base.intro;
  const startOver = () => {
    setBase(start);
    setTitle(start.title);
    setIntro(start.intro);
  };
  const isStart = title.trim() === start.title && intro.trim() === start.intro;
  if (hasNewStart && (!isDirty || isStart)) startOver();
  // Text and pictures are saved apart. Saving one must not lose the others.
  const [isChapterPictureDirty, setIsChapterPictureDirty] = useState(false);
  const [isQuestionPictureDirty, setIsQuestionPictureDirty] = useState(false);
  const isPictureDirty = isChapterPictureDirty || isQuestionPictureDirty;
  const [isPartlySaved, setIsPartlySaved] = useState(false);
  const [isMoreToReview, setIsMoreToReview] = useState(false);
  if (isPartlySaved && !isDirty && !isPictureDirty) setIsPartlySaved(false);

  // The cards can change while the author writes. What they accept must rest on
  // the cards they have seen.
  const sourceText = sourceTextOf(questions);
  const [reviewedSource, setReviewedSource] = useState(sourceText);
  const cardsChanged = sourceText !== reviewedSource;
  const canSave =
    title.trim() !== '' &&
    title.length <= TITLE_MAX &&
    intro.trim() !== '' &&
    intro.length <= INTRO_MAX &&
    !cardsChanged;

  const leaveFreely = useConfirmLeave(
    isDirty || isPictureDirty,
    t('lessonEdit.confirmDiscard'),
  );
  const [searchParams] = useSearchParams();
  const { search, state } = useLocation();
  const isReview = searchParams.has('review');
  const toReview = useReviewList(lectureId);
  const { data: chapters = [] } = trpc.chapters.getChapters.useQuery({
    lectureId,
  });
  const number = chapters.findIndex(({ id }) => id === chapterId) + 1;
  const goOn = () => {
    const position = toReview.indexOf(chapterId);
    const next = [
      ...toReview.slice(position + 1),
      ...toReview.slice(0, Math.max(position, 0)),
    ][0];
    if (isReview && next) {
      navigate(`/explore/${lectureId}/${next}/edit${search}`, { state });
    } else {
      navigate(pathFromEditor(lectureId, chapterId, searchParams), { state });
    }
  };
  const refreshDraft = () =>
    Promise.all([
      utils.explorer.getDraft.invalidate({ chapterId }),
      utils.explorer.getReviewList.invalidate({ lectureId }),
    ]);
  // An action can finish after the author has left. They stay where they went.
  const isOpenRef = useRef(false);
  useEffect(() => {
    isOpenRef.current = true;
    return () => {
      isOpenRef.current = false;
    };
  }, []);
  const leave = () => {
    if (!isOpenRef.current) return;
    leaveFreely();
    goOn();
  };
  /** After a refresh. A review goes on once nothing awaits the author here. */
  const isReviewed = () =>
    !utils.explorer.getReviewList
      .getData({ lectureId })
      ?.chapterIds.includes(chapterId);
  const leaveIfReviewed = () => {
    if (isReview && !isReviewed()) setIsMoreToReview(true);
    else leave();
  };
  const refresh = () =>
    Promise.all([
      utils.explorer.getLesson.invalidate({ chapterId }),
      utils.explorer.getLessonTitles.invalidate({ lectureId }),
      utils.explorer.getPicture.invalidate({ chapterId }),
      refreshDraft(),
    ]);
  const requestDraft = trpc.explorer.requestDraft.useMutation({
    onSuccess: refreshDraft,
  });
  const discardDraft = trpc.explorer.discardDraft.useMutation({
    onSuccess: refreshDraft,
  });
  const save = trpc.explorer.saveLesson.useMutation({
    onSuccess: async () => {
      await refresh();
      if (isPictureDirty) setIsPartlySaved(true);
      else leaveIfReviewed();
    },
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
        void utils.explorer.getDraft.invalidate({ chapterId });
      }
    },
  });
  const remove = trpc.explorer.deleteLesson.useMutation({
    onSuccess: async () => {
      await refresh();
      leave();
    },
  });
  const mutations = [save, remove, requestDraft, discardDraft];
  const isBusy = mutations.some((mutation) => mutation.isPending);
  // Saving ends with leaving the page, which can take seconds if a refetch
  // fails. What is typed until then, in either form, would be lost.
  // Only Explorer's own mutations: reading aloud is one, too, and can take long.
  const isLocked = useIsMutating({ mutationKey: [['explorer']] }) > 0;

  // The locked page loses the focus. If the author is still here afterwards,
  // they go on where they were, without scrolling away from the message.
  const focusedRef = useRef<Element | null>(null);
  const fallbackRef = useRef<HTMLElement | undefined>(undefined);
  useEffect(() => {
    const focused = focusedRef.current;
    if (isLocked || document.activeElement !== document.body) return;
    // Safari does not focus a button that is clicked.
    const isLost = focused === document.body || !focused?.isConnected;
    if (focused instanceof HTMLElement && !isLost) {
      focused.focus({ preventScroll: true });
    } else if (fallbackRef.current) {
      // What was open has closed, so this can be far above the screen.
      fallbackRef.current.scrollIntoView({ block: 'nearest' });
      fallbackRef.current.focus({ preventScroll: true });
    }
  }, [isLocked]);
  /** Call it before each action, in either form. */
  const startAction = (fallback?: HTMLElement) => {
    focusedRef.current = document.activeElement;
    fallbackRef.current = fallback;
    setIsPartlySaved(false);
    setIsMoreToReview(false);
  };

  // Two actions can share one message. Starting one removes the message of the
  // other, so that it appears anew if this one fails, too.
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSave || isBusy) return;
    startAction();
    remove.reset();
    save.mutate({ chapterId, title, intro, sourceText: reviewedSource });
  };

  const field =
    'w-full rounded-lg border border-border bg-bg px-4 py-3 text-ink';

  return (
    <main inert={isLocked} className="container mx-auto px-4 py-8 md:py-10">
      <h1 className="text-3xl md:text-4xl">{t('lessonEdit.title')}</h1>
      {isReview && toReview.length > 0 && (
        <p className="mt-2 text-sm font-semibold text-accent-soft-ink">
          {number > 0 && `${t('lessonEdit.chapter', { number })} · `}
          {t('lessonEdit.toReview', { count: toReview.length })}
        </p>
      )}
      <p className="mt-2 max-w-2xl text-ink-soft">{t('lessonEdit.subtitle')}</p>
      <PicturesToReview
        chapterId={chapterId}
        questions={questions}
        hasLesson={lesson !== null}
      />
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
                  <ReactMarkdown
                    components={{
                      // In a new tab, so that it never leaves this page.
                      a: ({ href, children }) => (
                        <a href={href} target="_blank" rel="noreferrer">
                          {children}
                        </a>
                      ),
                    }}
                  >
                    {question.answer}
                  </ReactMarkdown>
                </div>
              </div>
            ))}
          </div>
        </section>

        <form
          onSubmit={handleSubmit}
          className="space-y-5 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:sticky lg:top-below-app-header lg:max-h-[calc(100dvh-var(--spacing-below-app-header)-1rem)] lg:scroll-pt-28 lg:overflow-y-auto"
        >
          <DraftPanel
            draft={draft}
            pauseReason={pauseReason}
            canRequest={questions.some((q) => q.answer.trim() !== '')}
            isBusy={isBusy}
            onRequest={() => {
              startAction();
              discardDraft.reset();
              requestDraft.mutate({ chapterId });
            }}
            onDiscard={() => {
              startAction();
              requestDraft.reset();
              discardDraft.mutate({ chapterId });
            }}
          />
          {(requestDraft.isError || discardDraft.isError) && (
            <p
              ref={revealMessage}
              role="alert"
              className="text-sm font-medium text-error"
            >
              {t('lessonDraft.actionFailed')}
            </p>
          )}
          {/* Accepting deletes the draft, so this stays visible (#441). */}
          {hasNewStart && isDirty && draft?.state === 'ready' && (
            <div
              role="status"
              className="flex flex-wrap items-center gap-3 rounded-lg bg-accent-soft px-4 py-3 text-sm font-medium text-accent-soft-ink lg:sticky lg:-top-6 lg:z-10"
            >
              <p>{t('lessonDraft.arrived')}</p>
              <Button size="sm" onClick={startOver}>
                {t('lessonDraft.use')}
              </Button>
            </div>
          )}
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

          {cardsChanged && (
            <div
              // The cards can also change without an action of the author.
              // The page must not scroll away from what they do then.
              ref={
                save.error?.data?.code === 'CONFLICT'
                  ? revealMessage
                  : undefined
              }
              role="alert"
              className="rounded-lg bg-accent-soft px-4 py-3 text-sm font-medium text-accent-soft-ink"
            >
              <p>{t('lessonEdit.cardsChanged')}</p>
              <Button
                size="sm"
                onClick={() => {
                  setReviewedSource(sourceText);
                  save.reset();
                  remove.reset();
                }}
                className="mt-3"
              >
                {t('lessonEdit.cardsReviewed')}
              </Button>
            </div>
          )}
          {(remove.isError || (save.isError && !cardsChanged)) && (
            <p
              ref={revealMessage}
              role="alert"
              className="text-sm font-medium text-error"
            >
              {t('lessonEdit.saveFailed')}
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="lg" disabled={!canSave || isBusy}>
              {t('lessonEdit.accept')}
            </Button>
            <Button variant="ghost" size="lg" onClick={goOn}>
              {t(isReview ? 'lessonEdit.skip' : 'common.cancel')}
            </Button>
            {lesson && (
              <Button
                variant="ghost-danger"
                size="lg"
                disabled={isBusy}
                onClick={() => {
                  const question = isPictureDirty
                    ? t('lessonEdit.confirmRemoveUnsaved')
                    : t('lessonEdit.confirmRemove');
                  if (confirm(question)) {
                    startAction();
                    save.reset();
                    remove.mutate({ chapterId });
                  }
                }}
                className="sm:ml-auto"
              >
                {t('lessonEdit.remove')}
              </Button>
            )}
          </div>
        </form>
      </div>

      {isPartlySaved && (
        <p
          ref={revealMessage}
          role="status"
          className="mt-5 rounded-lg bg-success-soft px-4 py-3 text-sm font-medium"
        >
          {t('lessonEdit.savedPartly')}
        </p>
      )}
      {isMoreToReview && (
        <p
          ref={revealMessage}
          role="status"
          className="mt-5 rounded-lg bg-success-soft px-4 py-3 text-sm font-medium"
        >
          {t('lessonEdit.moreToReview')}
        </p>
      )}
      {lesson && (
        <PictureSection
          lectureId={lectureId}
          chapterId={chapterId}
          isDirty={isChapterPictureDirty}
          onStart={() =>
            startAction(document.getElementById('lesson-picture') ?? undefined)
          }
          onAccepted={() =>
            isDirty || isQuestionPictureDirty
              ? setIsPartlySaved(true)
              : leaveIfReviewed()
          }
          onDirtyChange={setIsChapterPictureDirty}
        />
      )}
      <QuestionPictures
        lectureId={lectureId}
        chapterId={chapterId}
        questions={questions}
        isDirty={isQuestionPictureDirty}
        onStart={startAction}
        onAccepted={() => {
          if (isReview && !isDirty && !isChapterPictureDirty && isReviewed()) {
            leave();
          }
        }}
        onDirtyChange={setIsQuestionPictureDirty}
      />
    </main>
  );
};
