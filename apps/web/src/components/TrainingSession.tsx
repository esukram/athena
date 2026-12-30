import { type TFunction } from 'i18next';
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  RotateCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  type TrainingMode,
  filterChaptersByQuestionText,
} from '@athena/domain/training';

import {
  type TrainingSession as Session,
  useTrainingSession,
} from '../hooks/useTrainingSession';
import { hasModifierKey } from '../utils/hasModifierKey';
import { highlightText } from '../utils/highlightText';
import { ignoreHeldEnter } from '../utils/ignoreHeldEnter';
import { scrollBelowHeader } from '../utils/scrollBelowHeader';
import { trpc } from '../utils/trpc';
import { Accordion } from './Accordion';
import { ChapterSidebar } from './ChapterSidebar';
import { ErrorState } from './ErrorState';
import { FlashCard } from './FlashCard';
import { LoadingState } from './LoadingState';
import { ProgressBar } from './ProgressBar';
import { ReviewEntry } from './ReviewEntry';
import { ShuffleToggle } from './ShuffleToggle';
import { SpeechPlayButton } from './SpeechPlayButton';
import { Button } from './buttons/Button';

export type { TrainingMode };

export interface TrainingSessionProps {
  lectureId: string;
  chapterId?: string;
  questionId?: string;
  mode: TrainingMode;
}

interface TrainingSessionContentProps extends TrainingSessionProps {
  lecture: { id: string; title: string; description: string | null };
}

const TrainingSessionContent = ({
  lectureId,
  chapterId,
  questionId,
  mode,
  lecture,
}: TrainingSessionContentProps) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();

  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [flipping, setFlipping] = useState(false);
  const flipTimersRef = useRef<number[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const chapterButtonsRef = useRef<Map<number, HTMLButtonElement>>(new Map());
  const reviewButtonRef = useRef<HTMLButtonElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const cardTextId = useId();

  const clearFlipTimers = useCallback(() => {
    flipTimersRef.current.forEach((id) => window.clearTimeout(id));
    flipTimersRef.current = [];
  }, []);

  const session = useTrainingSession({
    lectureId,
    mode,
    chapterId,
    questionId,
  });
  const {
    chapters: sortedChapters,
    chapterIndex: selectedChapterIndex,
    chapter: currentChapter,
    questions: currentChapterQuestions,
    questionIndex: selectedQuestionIndex,
    isFirst: isFirstQuestion,
    isLast: isLastQuestion,
    next: handleNextQuestion,
    previous: handlePrevQuestion,
    progress,
    firstQuestionText,
    cardKey,
    isReview,
    status,
  } = session;

  const filteredChapters = useMemo(
    () =>
      filterChaptersByQuestionText(
        sortedChapters,
        searchQuery,
        (chapter) => firstQuestionText(chapter.id) || '',
      ),
    [sortedChapters, searchQuery, firstQuestionText],
  );

  useEffect(() => {
    if (isSearchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isSearchOpen]);

  // Space activates a focused sidebar entry, which would restart its chapter
  // instead of flipping the card, so the pane takes the focus from the entry.
  const moveFocusFromSidebarToPane = useCallback(() => {
    const active = document.activeElement;
    const entries = [
      reviewButtonRef.current,
      ...chapterButtonsRef.current.values(),
    ];
    if (entries.some((entry) => entry !== null && entry === active)) {
      paneRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const getActiveSidebarEntry = useCallback(
    () =>
      isReview
        ? reviewButtonRef.current
        : chapterButtonsRef.current.get(selectedChapterIndex),
    [isReview, selectedChapterIndex],
  );

  useEffect(() => {
    const button = getActiveSidebarEntry();
    if (button) scrollBelowHeader(button);
  }, [getActiveSidebarEntry]);

  // The browser's back and forward show another card without moving the focus,
  // also within a chapter. An entry selected with the keyboard keeps the focus.
  // A layout effect, so that no key press on the new card finds it still there.
  // Not by the location key: all entries typed into the address bar share one.
  useLayoutEffect(() => {
    if (navigationType === 'POP') moveFocusFromSidebarToPane();
  }, [location, navigationType, moveFocusFromSidebarToPane]);

  // Reset the flip state whenever the active card changes. Sidebar clicks,
  // arrow navigation and the __last__ replace-redirect can all switch questions
  // outside the flip-button path, so this guards every transition. We adjust
  // state during render (React's recommended pattern) instead of in an effect
  // so the reset is applied before paint.
  const [side, setSide] = useState({ cardKey, flipped: false });
  if (side.cardKey !== cardKey) {
    setSide({ cardKey, flipped: false });
    setFlipping(false);
  }
  const { flipped } = side;

  const flip = useCallback(() => {
    if (flipping) return;
    setFlipping(true);
    flipTimersRef.current.push(
      window.setTimeout(
        // React can already be rendering the next card when this runs, and would
        // then apply the update to that one.
        () =>
          setSide((current) =>
            current.cardKey === cardKey
              ? { cardKey, flipped: !current.flipped }
              : current,
          ),
        190,
      ),
      window.setTimeout(() => setFlipping(false), 410),
    );
  }, [flipping, cardKey]);

  // The timers of a card end with it. A layout effect, because a passive one runs
  // later and would also clear the timers of a flip already started on the next
  // card, which could then not be flipped any more.
  useLayoutEffect(() => clearFlipTimers, [cardKey, clearFlipTimers]);

  // A layout effect, so that no key press on the new card reaches the handler of
  // the old one: that would add the same history entry again.
  useLayoutEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.isContentEditable)
      ) {
        return;
      }

      if (hasModifierKey(event)) return;

      if (event.code === 'Space') {
        // Without a card, Space scrolls the page as usual.
        if (status !== 'ready') return;
        // Don't hijack Space when a button/link is focused — the browser needs
        // it to activate the focused control (Space-to-click). Only flip when
        // focus is on a non-interactive element.
        if (
          active &&
          (active.tagName === 'BUTTON' ||
            active.tagName === 'A' ||
            active.getAttribute('role') === 'button')
        ) {
          return;
        }
        event.preventDefault();
        // The browser repeats the event while the key is held.
        if (!event.repeat) flip();
        return;
      }

      if (event.key === 'ArrowRight' && !isLastQuestion) {
        moveFocusFromSidebarToPane();
        handleNextQuestion();
      } else if (event.key === 'ArrowLeft' && !isFirstQuestion) {
        moveFocusFromSidebarToPane();
        handlePrevQuestion();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isFirstQuestion,
    isLastQuestion,
    handleNextQuestion,
    handlePrevQuestion,
    flip,
    status,
    moveFocusFromSidebarToPane,
  ]);

  // A clicked button must not keep the focus: Space would activate it again
  // instead of flipping the card. The pane takes it, not the card, which is not
  // there while its questions load. With the keyboard (detail is 0) the focus
  // stays, so that the button can be pressed again and the next sidebar entry is
  // one Tab away.
  const releaseFocus = (event: React.MouseEvent) => {
    if (event.detail > 0) paneRef.current?.focus({ preventScroll: true });
  };
  const handleFlipClick = (event: React.MouseEvent) => stepOnClick(event, flip);
  const handleAnnotateClick = (event: React.MouseEvent) =>
    stepOnClick(event, session.toggleAnnotated);

  // From the pane, Shift+Tab leads back to the active entry. The browser would
  // go to the last one, which can be far away in a long list.
  const handlePaneKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Tab' || !event.shiftKey) return;
    if (event.target !== event.currentTarget) return;
    const entry = getActiveSidebarEntry();
    if (!entry) return;
    event.preventDefault();
    entry.focus();
  };

  if (session.status === 'loading' && sortedChapters.length === 0) {
    return <LoadingState />;
  }

  // Only a Chapter known to have no Question is untitled.
  const titleOf = (chapter: { id: string }) =>
    firstQuestionText(chapter.id) ||
    (session.hasFirstQuestions ? t('common.untitled') : '…');

  const notice = sessionNotice(session, t, () => navigate('/'));
  // The Review has a third button, so on a phone the icons go above the text.
  const rateLayout = isReview
    ? 'flex-col gap-1 text-sm sm:flex-row sm:gap-2 sm:text-base'
    : 'gap-2';

  return (
    <main className="container mx-auto px-4 py-4 md:pb-12 lg:pt-8">
      <div className="mb-4 lg:mb-8">
        <Accordion
          title={lecture.title}
          description={lecture.description ?? undefined}
          onHeaderClick={releaseFocus}
        />
      </div>

      {sortedChapters.length === 0 && session.status !== 'empty' ? (
        notice
      ) : sortedChapters.length === 0 ? (
        <div className="bg-surface border border-border rounded-xl shadow-sm p-8 text-center">
          <p className="text-on-surface-variant mb-4">
            {t('lectureTrain.noChaptersYet')}
          </p>
          <button
            onClick={() => navigate(`/edit/${lectureId}`)}
            className="px-4 py-2 bg-primary-600 hover:bg-primary-700 text-on-primary rounded-lg transition-colors"
          >
            {t('lectureTrain.addChapters')}
          </button>
        </div>
      ) : (
        <div className="grid gap-4 lg:gap-8 lg:grid-cols-[280px_1fr]">
          <ChapterSidebar
            title={t('lectureEdit.chapters')}
            chapters={sortedChapters}
            filteredChapters={filteredChapters}
            selectedIndex={selectedChapterIndex}
            onSelect={(chapter, event) => {
              session.selectChapter(chapter);
              releaseFocus(event);
            }}
            isSearchOpen={isSearchOpen}
            onSearchToggle={(event) => {
              setIsSearchOpen(!isSearchOpen);
              // When it opens, its text field takes the focus.
              if (isSearchOpen) releaseFocus(event);
            }}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            getDisplayText={(chapter) =>
              highlightText(titleOf(chapter), searchQuery)
            }
            hasTitles={session.hasFirstQuestions}
            highlightedChapterIds={session.annotatedChapterIds}
            searchInputRef={searchInputRef}
            chapterButtonsRef={chapterButtonsRef}
            pinnedEntry={
              <>
                {(isReview || session.annotatedCount !== 0) && (
                  <ReviewEntry
                    ref={reviewButtonRef}
                    count={session.annotatedCount}
                    isActive={isReview}
                    onSelect={(event) => {
                      session.startReview();
                      releaseFocus(event);
                    }}
                  />
                )}
                {/* The cards are there, and the numbers still lead to them. */}
                {session.firstQuestionsFailed && (
                  <div className="mb-3 text-sm">
                    <Notice
                      message={t('lectureTrain.chapterTitlesLoadFailed')}
                      actions={[
                        { label: t('common.retry'), onClick: session.retry },
                      ]}
                    />
                  </div>
                )}
              </>
            }
          />

          <div
            ref={paneRef}
            tabIndex={-1}
            // Without a role and a name, the browser names the focused pane by
            // all its content. Chrome on Android does not update that name when
            // the card changes, and a screen reader gets the text of the old one.
            role="group"
            aria-labelledby={cardTextId}
            onKeyDown={handlePaneKeyDown}
            // For all buttons in here, also if the click ends outside the one
            // it began on: the turning card covers the buttons around it for
            // a moment. Capture, as the card stops some clicks.
            onClickCapture={releaseFocus}
            // Below the list, it is as high as the window while it loads: a
            // shorter page would scroll and move the list.
            className={`min-w-0 outline-none ${
              status === 'loading' ? 'max-lg:min-h-dvh' : ''
            }`}
          >
            {session.savesWhenOnline && (
              <p role="status" className="mb-3 text-sm font-medium text-error">
                {t('lectureTrain.savesWhenOnline')}
              </p>
            )}
            {notice ??
              (() => {
                const question = session.question;
                if (!question) return null;
                return (
                  <div>
                    <div className="flex items-center justify-between gap-4 mb-3">
                      <div className="text-sm font-medium text-ink-soft">
                        {mode === 'randomized' && !isReview
                          ? t('lectureTrain.questionProgressRandomized', {
                              current: selectedQuestionIndex + 1,
                              total: currentChapterQuestions.length,
                              chapterIndex: selectedChapterIndex + 1,
                              chapterTotal: sortedChapters.length,
                            })
                          : t('lectureTrain.questionProgress', {
                              current: selectedQuestionIndex + 1,
                              total: currentChapterQuestions.length,
                            })}
                        {isReview && currentChapter && (
                          // A card's text often only makes sense with the
                          // Chapter it comes from.
                          <button
                            type="button"
                            onClick={session.goToOrigin}
                            className="line-clamp-2 text-left text-accent hover:underline"
                          >
                            {t('lectureTrain.reviewOrigin', {
                              number:
                                sortedChapters.indexOf(currentChapter) + 1,
                              title: titleOf(currentChapter),
                            })}
                          </button>
                        )}
                      </div>
                      <ShuffleToggle
                        checked={mode === 'randomized'}
                        onChange={(checked, event) =>
                          stepOnClick(event, () =>
                            // With the keyboard, detail is 0.
                            session.setRandomized(checked, event.detail === 0),
                          )
                        }
                        autoFocus={session.focusesShuffle}
                      />
                    </div>

                    {!!progress.total && (
                      <ProgressBar
                        current={progress.position}
                        total={progress.total}
                      />
                    )}

                    <div className="mt-5">
                      <FlashCard
                        textId={cardTextId}
                        question={question.question}
                        answer={question.answer || null}
                        association={currentChapter?.association}
                        flipped={flipped}
                        onFlip={handleFlipClick}
                        flipping={flipping}
                        annotateButton={
                          <button
                            onClick={handleAnnotateClick}
                            onKeyDown={ignoreHeldEnter}
                            className={`p-1 rounded-full transition-all hover:scale-110 ${
                              question.isAnnotated
                                ? ''
                                : 'opacity-50 hover:opacity-100'
                            }`}
                            title={
                              question.isAnnotated
                                ? t('lectureTrain.annotated')
                                : t('lectureTrain.annotate')
                            }
                          >
                            <span
                              className={`text-xl ${
                                question.isAnnotated ? '' : 'grayscale'
                              }`}
                            >
                              🦉
                            </span>
                          </button>
                        }
                        voice={
                          <SpeechPlayButton
                            // Remounting stops the previous question's audio.
                            key={question.id}
                            text={question.question}
                            language={
                              (
                                i18n.resolvedLanguage ?? i18n.language
                              ).startsWith('de')
                                ? 'de'
                                : 'en'
                            }
                          />
                        }
                      />
                    </div>

                    {/* The keys keep React from reusing a focused rating
                          button as "Previous" or "Next" of the next card. */}
                    {!flipped ? (
                      <div
                        key="navigation"
                        className="flex items-center justify-between gap-3 mt-6"
                      >
                        <button
                          type="button"
                          className="nav-round"
                          disabled={isFirstQuestion}
                          onClick={(event) =>
                            stepOnClick(event, handlePrevQuestion)
                          }
                          aria-label={t('common.previous')}
                        >
                          <ChevronLeft size={20} />
                        </button>
                        <Button
                          variant="secondary"
                          size="lg"
                          className="flex-1 max-w-[320px] inline-flex items-center justify-center gap-2"
                          onClick={handleFlipClick}
                        >
                          <RotateCw size={18} />
                          {t('lectureTrain.flipCard')}
                        </Button>
                        <button
                          type="button"
                          className="nav-round"
                          disabled={isLastQuestion}
                          onClick={(event) =>
                            stepOnClick(event, handleNextQuestion)
                          }
                          aria-label={t('common.next')}
                        >
                          <ChevronRight size={20} />
                        </button>
                      </div>
                    ) : (
                      <div
                        key="rating"
                        className="flex gap-3 mt-6 justify-center"
                      >
                        <button
                          type="button"
                          className={`flex-1 max-w-[220px] py-3.5 rounded-lg font-semibold inline-flex items-center justify-center ${rateLayout} bg-surface border border-border text-ink-soft hover:border-accent hover:text-ink transition-colors`}
                          onClick={(event) =>
                            stepOnClick(event, session.reviewAgain)
                          }
                        >
                          <RotateCw size={18} />
                          {t('lectureTrain.reviewAgain')}
                        </button>
                        <button
                          type="button"
                          className={`flex-1 max-w-[220px] py-3.5 rounded-lg font-semibold inline-flex items-center justify-center ${rateLayout} bg-success text-accent-ink transition-colors hover:opacity-90 active:translate-y-px`}
                          onClick={(event) => stepOnClick(event, session.gotIt)}
                        >
                          <Check size={18} />
                          {t('lectureTrain.gotIt')}
                        </button>
                        {isReview && (
                          <button
                            type="button"
                            title={t('lectureTrain.masteredHint')}
                            className={`flex-1 max-w-[220px] py-3.5 rounded-lg font-semibold inline-flex items-center justify-center ${rateLayout} bg-accent text-accent-ink transition-colors hover:bg-accent-press active:translate-y-px`}
                            onClick={(event) =>
                              stepOnClick(event, session.mastered)
                            }
                          >
                            <CheckCheck size={18} />
                            {t('lectureTrain.mastered')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
          </div>
        </div>
      )}
    </main>
  );
};

/**
 * A double click counts as one step. Its second click (detail is 2) can hit
 * what the first one brought up: the next card or notice, or a rating of an
 * unread answer. On the owl or "Shuffle", it would undo the first one.
 */
const stepOnClick = (event: React.MouseEvent, step: () => void) => {
  if (event.detail <= 1) step();
};

interface NoticeAction {
  label: string;
  onClick: () => void;
}

const Notice = ({
  message,
  actions = [],
  italic = false,
}: {
  message: string;
  actions?: NoticeAction[];
  italic?: boolean;
}) => (
  <div role="status">
    <p className={`text-on-surface-variant${italic ? ' italic' : ''}`}>
      {message}
    </p>
    {actions.length > 0 && (
      <div className="flex flex-wrap gap-3 mt-4">
        {actions.map(({ label, onClick }) => (
          <Button
            key={label}
            variant="secondary"
            onClick={(event) => stepOnClick(event, onClick)}
          >
            {label}
          </Button>
        ))}
      </div>
    )}
  </div>
);

/** What the main pane shows instead of a card, or `null` when ready. */
function sessionNotice(
  session: Session,
  t: TFunction,
  backToLectures: () => void,
) {
  const leave = {
    label: t('lectureTrain.backToLectures'),
    onClick: backToLectures,
  };
  // Nothing to go on with if no Question follows.
  const nextAction = (label: string): NoticeAction =>
    session.isLast ? leave : { label, onClick: session.next };

  switch (session.status) {
    case 'ready':
      return null;
    case 'loading':
      return <Notice message={t('common.loading')} />;
    case 'empty':
      return session.isReview ? (
        <Notice
          message={t('lectureTrain.reviewEmpty')}
          actions={[nextAction(t('lectureTrain.goToFirstChapter'))]}
        />
      ) : (
        <Notice
          message={t('lectureTrain.noContentYet')}
          actions={[
            ...(session.isFirst
              ? []
              : [{ label: t('common.previous'), onClick: session.previous }]),
            nextAction(t('common.next')),
          ]}
          italic
        />
      );
    case 'finished':
      return (
        <Notice
          message={t('lectureTrain.finished')}
          actions={[
            leave,
            // Last, as it appears only once the rating is saved.
            ...(session.suggestsReview
              ? [
                  {
                    label: t('lectureTrain.startReview'),
                    onClick: session.startReview,
                  },
                ]
              : []),
          ]}
        />
      );
    case 'error':
      return (
        <Notice
          message={t('lectureTrain.loadFailed')}
          actions={[{ label: t('common.retry'), onClick: session.retry }]}
        />
      );
    case 'not-found': {
      const chapterMissing = session.notFound === 'chapter';
      return (
        <Notice
          message={t(
            chapterMissing
              ? 'lectureTrain.chapterNotFound'
              : session.isReview
                ? 'lectureTrain.questionNotInReview'
                : 'lectureTrain.questionNotFound',
          )}
          actions={[
            ...(session.canGoBack
              ? [{ label: t('common.back'), onClick: session.goBack }]
              : []),
            {
              label: t(
                chapterMissing
                  ? 'lectureTrain.goToFirstChapter'
                  : session.isReview
                    ? 'lectureTrain.startReview'
                    : 'lectureTrain.goToChapterStart',
              ),
              onClick: session.goToCanonical,
            },
          ]}
        />
      );
    }
  }
}

export const TrainingSession = ({
  lectureId,
  chapterId,
  questionId,
  mode,
}: TrainingSessionProps) => {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const lectureQuery = trpc.lectures.getLecture.useQuery(
    { id: lectureId },
    { enabled: !!lectureId },
  );

  // Pending, not only loading: a request that waits offline has no answer yet.
  if (lectureQuery.isPending) {
    return <LoadingState />;
  }

  // A failed refetch keeps what is on the page.
  if (lectureQuery.isLoadingError) {
    return (
      <ErrorState
        message={t('lectureEdit.loadFailed')}
        actionLabel={t('common.retry')}
        onAction={() => void lectureQuery.refetch()}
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

  return (
    <TrainingSessionContent
      lectureId={lectureId}
      chapterId={chapterId}
      questionId={questionId}
      mode={mode}
      lecture={lectureQuery.data}
    />
  );
};
