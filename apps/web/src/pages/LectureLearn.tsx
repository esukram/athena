import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import { useNavigate, useParams } from 'react-router-dom';

import { useEffect, useMemo, useRef, useState } from 'react';

import type { Chapter, Question } from '@athena/api';

import { Accordion } from '../components/Accordion';
import { AutoAdvanceToggle } from '../components/AutoAdvanceToggle';
import { ChapterMenu } from '../components/ChapterMenu';
import { ChapterSidebar } from '../components/ChapterSidebar';
import { ErrorState } from '../components/ErrorState';
import { LectureNavigation } from '../components/LectureNavigation';
import { LoadingState } from '../components/LoadingState';
import { VoicePlaybackButton } from '../components/VoicePlaybackButton';
import { Button } from '../components/buttons/Button';
import { useLectureVoicePlayback } from '../hooks/useLectureVoicePlayback';
import { hasModifierKey } from '../utils/hasModifierKey';
import { highlightText } from '../utils/highlightText';
import {
  centerBelowHeader,
  scrollBelowHeader,
} from '../utils/scrollBelowHeader';
import { trpc } from '../utils/trpc';

export const LectureLearn = () => {
  const { t, i18n } = useTranslation();
  const { id, chapterId } = useParams<{ id: string; chapterId?: string }>();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const chapterButtonsRef = useRef<Map<number, HTMLButtonElement>>(new Map());
  const chapterHeadingRef = useRef<HTMLHeadingElement>(null);
  const questionElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const lectureQuery = trpc.lectures.getLecture.useQuery(
    { id: id! },
    { enabled: !!id },
  );

  const chaptersQuery = trpc.chapters.getChapters.useQuery(
    { lectureId: id! },
    { enabled: !!id },
  );

  const chapters = useMemo(
    () => chaptersQuery.data || [],
    [chaptersQuery.data],
  );

  // Chapter selection, its Questions and voice playback across Chapters.
  const voice = useLectureVoicePlayback({
    lectureId: id!,
    chapters,
    chapterId,
    language: (i18n.resolvedLanguage ?? i18n.language).startsWith('de')
      ? 'de'
      : 'en',
  });
  const {
    chapter: currentChapter,
    chapterIndex: selectedChapterIndex,
    questions: currentChapterQuestions,
    questionsQuery,
    available: speechConfigured,
    selectChapter: goToChapter,
  } = voice;

  // Fetch all first questions for this lecture in a single call
  const firstQuestionsQuery =
    trpc.questions.getFirstQuestionsByLecture.useQuery(
      { lectureId: id! },
      { enabled: !!id },
    );

  // Without its first question, a chapter has no name on the page.
  const pageQueries = [lectureQuery, chaptersQuery, firstQuestionsQuery];
  const isPageShown = pageQueries.every((query) => !!query.data);

  // Build a map of chapterId -> firstQuestion
  const firstQuestionMap = useMemo(() => {
    const map = new Map<string, Question | undefined>();
    if (firstQuestionsQuery.data) {
      for (const [chapterId, question] of Object.entries(
        firstQuestionsQuery.data,
      )) {
        map.set(chapterId, question);
      }
    }
    return map;
  }, [firstQuestionsQuery.data]);

  // Tokenized search filter
  const filteredChapters = useMemo(() => {
    if (!searchQuery.trim()) return chapters;
    const tokens = searchQuery.toLowerCase().split(/\s+/).filter(Boolean);
    return chapters.filter((chapter) => {
      const firstQuestion = firstQuestionMap.get(chapter.id);
      const questionText = (firstQuestion?.question || '').toLowerCase();
      return tokens.every((token) => questionText.includes(token));
    });
  }, [chapters, searchQuery, firstQuestionMap]);

  // Use the reusable highlightText utility
  const highlightMatches = (text: string) => highlightText(text, searchQuery);

  // Focus search input when opened
  useEffect(() => {
    if (isSearchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isSearchOpen]);

  // Scroll selected chapter into view, and keep the focus ring from lingering
  // on a previously-selected entry. Selecting a chapter leaves DOM focus on its
  // sidebar button; keyboard navigation moves the active chapter via the URL
  // without moving focus, so the old button would keep its :focus-visible
  // outline. When a chapter button still holds focus, move it to the active
  // chapter so the outline tracks the highlight (never stealing focus from
  // other controls).
  useEffect(() => {
    if (!isPageShown) return;
    const button = chapterButtonsRef.current.get(selectedChapterIndex);
    if (!button) return;
    scrollBelowHeader(button);
    const active = document.activeElement;
    const focusOnChapterButton =
      active instanceof HTMLButtonElement &&
      active !== button &&
      [...chapterButtonsRef.current.values()].includes(active);
    if (focusOnChapterButton) {
      button.focus({ preventScroll: true });
    }
  }, [isPageShown, selectedChapterIndex]);

  useEffect(() => {
    // Not on the loading and error screens, which show no chapter.
    if (!isPageShown) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      // In a text field, the arrow keys move the text cursor.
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

      if (event.key === 'ArrowRight') {
        goToChapter(selectedChapterIndex + 1);
      } else if (event.key === 'ArrowLeft') {
        goToChapter(selectedChapterIndex - 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPageShown, selectedChapterIndex, goToChapter]);

  // Keep the question being spoken in view.
  const voiceIndex = voice.currentQuestionIndex;
  useEffect(() => {
    if (voiceIndex === null) return;
    const question = questionElementsRef.current.get(voiceIndex);
    if (!question) return;
    // The first question is the heading of the chapter, outside its element.
    const heading = voiceIndex === 0 ? chapterHeadingRef.current : null;
    centerBelowHeader(question, heading ?? question);
  }, [voiceIndex]);

  // Pending, not only loading: a request that waits offline has no answer yet.
  if (pageQueries.some((query) => query.isPending)) {
    return <LoadingState />;
  }

  // A failed refetch keeps what is on the page.
  const failedQueries = pageQueries.filter((query) => query.isLoadingError);
  if (failedQueries.length > 0) {
    return (
      <ErrorState
        message={t('lectureEdit.loadFailed')}
        actionLabel={t('common.retry')}
        onAction={() => failedQueries.forEach((query) => void query.refetch())}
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

  const lecture = lectureQuery.data;
  const currentFirstQuestion = currentChapter
    ? firstQuestionMap.get(currentChapter.id)
    : undefined;

  return (
    <main className="container mx-auto px-4 py-8 md:pb-12">
      {/* Lecture Header */}
      <div className="mb-8">
        <Accordion title={lecture.title} description={lecture.description} />
      </div>

      {chapters.length === 0 ? (
        <div className="bg-surface border border-border rounded-xl shadow-sm p-8 text-center">
          <p className="text-on-surface-variant mb-4">
            {t('lectureTrain.noChaptersYet')}
          </p>
          <button
            onClick={() => navigate(`/edit/${id}`)}
            className="px-4 py-2 bg-primary-600 hover:bg-primary-700 text-on-primary rounded-lg transition-colors"
          >
            {t('lectureTrain.addChapters')}
          </button>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[280px_1fr]">
          {/* Chapter Navigation */}
          <ChapterSidebar
            title={t('lectureEdit.chapters')}
            chapters={chapters}
            filteredChapters={filteredChapters}
            selectedIndex={selectedChapterIndex}
            onSelect={(chapter: Chapter) =>
              goToChapter(chapters.findIndex((c) => c.id === chapter.id))
            }
            isSearchOpen={isSearchOpen}
            onSearchToggle={() => {
              setIsSearchOpen(!isSearchOpen);
              if (isSearchOpen) {
                setSearchQuery('');
              }
            }}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            getDisplayText={(chapter: Chapter) => {
              const firstQ = firstQuestionMap.get(chapter.id);
              const displayText = firstQ?.question || t('common.untitled');
              return searchQuery.trim()
                ? highlightMatches(displayText)
                : displayText;
            }}
            searchInputRef={searchInputRef}
            chapterButtonsRef={chapterButtonsRef}
          />

          {/* Chapter Content. Below the list, it is as high as the window while
              it loads: a shorter page would scroll and move the list. */}
          <div
            className={`min-w-0 overflow-hidden bg-surface-container border border-border rounded-xl shadow-sm p-8 ${
              questionsQuery.isPending ? 'max-lg:min-h-dvh' : ''
            }`}
          >
            {currentChapter ? (
              <>
                <div className="mb-6">
                  {/* Title row: keep it compact so it stays clean on narrow
                        screens — only the chapter pill, voice icon, and menu. They
                        go below a title that would get too narrow. */}
                  <div className="flex flex-wrap items-start gap-3">
                    <h2
                      ref={chapterHeadingRef}
                      className="flex-1 basis-32 text-2xl font-bold wrap-anywhere text-on-background hyphens-auto"
                    >
                      {currentFirstQuestion?.question || t('common.untitled')}
                    </h2>
                    <div className="flex items-center gap-2 shrink-0">
                      {currentChapter.association && (
                        <span className="px-3 py-1 text-sm font-medium bg-accent-soft text-accent-soft-ink rounded-full">
                          {currentChapter.association}
                        </span>
                      )}
                      {speechConfigured &&
                        currentChapterQuestions.length > 0 && (
                          <VoicePlaybackButton
                            status={voice.status}
                            isActive={voice.isActive}
                            isPaused={voice.isPaused}
                            onToggle={voice.toggle}
                          />
                        )}
                      <ChapterMenu
                        // Closes the editor with its Lecture, not its Chapter:
                        // auto-advance changes that while the user is typing.
                        key={id}
                        chapter={currentChapter}
                        lectureId={id!}
                      />
                    </div>
                  </div>

                  {/* Auto-advance gets its own row beneath the title so the
                        toggle never crowds the header on small screens. */}
                  {speechConfigured && currentChapterQuestions.length > 0 && (
                    <div className="mt-4">
                      <AutoAdvanceToggle
                        checked={voice.autoAdvance}
                        onChange={voice.setAutoAdvance}
                      />
                    </div>
                  )}
                </div>

                {/* Announces auto-play position and failures to screen readers. */}
                <div className="sr-only" aria-live="polite">
                  {voice.status === 'error'
                    ? t('speech.autoPlayError')
                    : voice.currentQuestionIndex !== null &&
                      t('speech.autoPlayNowPlaying', {
                        current: voice.currentQuestionIndex + 1,
                        total: currentChapterQuestions.length,
                      })}
                </div>

                {questionsQuery.isLoadingError ? (
                  <div role="alert">
                    <p className="mb-4 text-error">
                      {t('explorer.loadFailed')}
                    </p>
                    <Button onClick={() => void questionsQuery.refetch()}>
                      {t('common.retry')}
                    </Button>
                  </div>
                ) : questionsQuery.isPending ? (
                  <p className="text-on-surface-variant">
                    {t('common.loading')}
                  </p>
                ) : currentChapterQuestions.length > 0 ? (
                  <div className="space-y-8">
                    {currentChapterQuestions.map((question, index) => (
                      <div
                        key={question.id}
                        ref={(el) => {
                          if (el) questionElementsRef.current.set(index, el);
                          else questionElementsRef.current.delete(index);
                        }}
                        aria-current={
                          voice.currentQuestionIndex === index
                            ? 'true'
                            : undefined
                        }
                        className={`${
                          index > 0 ? 'pt-8 border-t border-gray-200' : ''
                        } ${
                          voice.currentQuestionIndex === index
                            ? 'rounded-lg ring-2 ring-primary-300 bg-primary-50/40'
                            : ''
                        }`.trim()}
                      >
                        {index > 0 && (
                          <h2 className="mb-4 text-2xl font-bold wrap-anywhere text-on-background hyphens-auto">
                            {question.question}
                          </h2>
                        )}
                        {question.answer ? (
                          <div className="prose prose-lg dark:prose-invert max-w-none wrap-anywhere hyphens-auto">
                            <ReactMarkdown>{question.answer}</ReactMarkdown>
                          </div>
                        ) : (
                          <p className="text-on-surface-variant italic">
                            {t('lectureTrain.noAnswerYet')}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-on-surface-variant italic">
                    {t('lectureTrain.noContentYet')}
                  </p>
                )}

                <LectureNavigation
                  onPrev={() => goToChapter(selectedChapterIndex - 1)}
                  onNext={() => goToChapter(selectedChapterIndex + 1)}
                  disablePrev={selectedChapterIndex === 0}
                  disableNext={selectedChapterIndex === chapters.length - 1}
                />
              </>
            ) : (
              <p className="text-on-surface-variant">
                {t('lectureTrain.selectAChapter')}
              </p>
            )}
          </div>
        </div>
      )}
    </main>
  );
};
