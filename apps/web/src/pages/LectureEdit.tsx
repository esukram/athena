import { ChevronDown, ChevronUp } from 'lucide-react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { useEffect, useEffectEvent, useRef, useState } from 'react';

import type { Chapter, Question } from '@athena/api';
import {
  type OrderUpdate,
  planNormalization,
  planReorder,
} from '@athena/domain/curriculum';

import { Accordion } from '../components/Accordion';
import { Card } from '../components/Card';
import { ChapterOpeningToasts } from '../components/ChapterOpeningToasts';
import { EditChapterModal } from '../components/EditChapterModal';
import { ErrorState } from '../components/ErrorState';
import { LoadingState } from '../components/LoadingState';
import { MoveChapterModal } from '../components/MoveChapterModal';
import { Toast } from '../components/Toast';
import { Button } from '../components/buttons/Button';
import { IconButtonDelete } from '../components/buttons/IconButtonDelete';
import { IconButtonEdit } from '../components/buttons/IconButtonEdit';
import { IconButtonMove } from '../components/buttons/IconButtonMove';
import { useChapterEditor } from '../hooks/useChapterEditor';
import { trpc } from '../utils/trpc';

/** Like the server, which returns the Chapters in their order. */
const withOrders = (chapters: Chapter[], updates: OrderUpdate[]) => {
  const orders = new Map(updates.map(({ id, order }) => [id, order]));
  return chapters
    .map((c) => ({ ...c, order: orders.get(c.id) ?? c.order }))
    .sort((a, b) => a.order - b.order);
};

export const EditLecture = () => {
  const { id } = useParams<{ id: string }>();
  // The changes on the page belong to one Lecture.
  return <LectureEditor key={id} />;
};

const LectureEditor = () => {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const utils = trpc.useUtils();

  const [draftTitle, setDraftTitle] = useState<string | null>(null);
  const [draftDescription, setDraftDescription] = useState<string | null>(null);

  const [newChapterQuestion, setNewChapterQuestion] = useState('');
  const newChapterInputRef = useRef<HTMLInputElement>(null);
  const [movingChapter, setMovingChapter] = useState<Chapter | null>(null);
  const [showSavedToast, setShowSavedToast] = useState(false);
  const [showReorderErrorToast, setShowReorderErrorToast] = useState(false);
  const [showMoveErrorToast, setShowMoveErrorToast] = useState(false);
  const [showDeleteErrorToast, setShowDeleteErrorToast] = useState(false);
  const chapterEditor = useChapterEditor({
    lectureId: id!,
    onAutoSaved: () => setShowSavedToast(true),
  });

  const lectureQuery = trpc.lectures.getLecture.useQuery(
    { id: id! },
    {
      enabled: !!id,
    },
  );

  const title = draftTitle ?? lectureQuery.data?.title ?? '';
  const description = draftDescription ?? lectureQuery.data?.description ?? '';

  const chaptersQuery = trpc.chapters.getChapters.useQuery(
    { lectureId: id! },
    { enabled: !!id },
  );

  // Fetch distinct associations for autocomplete
  const associationsQuery = trpc.chapters.getDistinctAssociations.useQuery();
  const existingAssociations = associationsQuery.data || [];

  // Fetch all first questions for this lecture in a single call
  const firstQuestionsQuery =
    trpc.questions.getFirstQuestionsByLecture.useQuery(
      { lectureId: id! },
      { enabled: !!id },
    );

  const chapters = chaptersQuery.data || [];
  // Without its first question, a chapter has no name in the list.
  const chapterListQueries = [chaptersQuery, firstQuestionsQuery];
  const failedChapterListQueries = chapterListQueries.filter(
    (query) => query.isLoadingError,
  );

  // `UnsavedChapterNotice` leads here to open a draft again. Until the page can
  // show the editor, the notice stays.
  const { state, pathname } = useLocation();
  // Also if the Lecture was deleted: the text of the draft can still be copied.
  const isLoaded = lectureQuery.data !== undefined;
  const openDraft = useEffectEvent((draftId: string) => {
    if (!isLoaded) {
      // Another click on the notice after the page could not be loaded.
      if (lectureQuery.isError) void lectureQuery.refetch();
      return;
    }
    // The user may have started another Chapter while the page was loading.
    if (!chapterEditor.edit) chapterEditor.openUnsaved(draftId);
    // Back must not open it a second time.
    navigate(pathname, { replace: true, state: null });
  });
  useEffect(() => {
    const draftId = (state as { draftId?: string } | null)?.draftId;
    if (draftId) openDraft(draftId);
  }, [state, isLoaded]);

  // Build a map of chapterId -> firstQuestion
  const firstQuestionMap = new Map<string, Question | undefined>();
  if (firstQuestionsQuery.data) {
    for (const [chapterId, question] of Object.entries(
      firstQuestionsQuery.data,
    )) {
      firstQuestionMap.set(chapterId, question);
    }
  }

  const updateLecture = trpc.lectures.updateLecture.useMutation({
    onSuccess: () => {
      utils.lectures.getLectures.invalidate();
      utils.lectures.getLecture.invalidate({ id: id! });
    },
  });

  // The row of a moved or deleted Chapter disappears, and the focus with it.
  const moveFocusOutOfRow = (chapterId: string) => {
    const row =
      document.activeElement?.closest<HTMLElement>('[data-chapter-id]');
    if (row?.dataset.chapterId !== chapterId) return;
    const neighbor = row.nextElementSibling ?? row.previousElementSibling;
    const target =
      neighbor?.querySelector<HTMLElement>('[data-move-button]') ??
      newChapterInputRef.current;
    target?.focus();
  };

  // Also if the reload fails, the list shows what is saved. The orders have to
  // be those of the server, because the next reorder sends one of them.
  const removeFromList = (chapterId: string) => {
    moveFocusOutOfRow(chapterId);
    utils.chapters.getChapters.setData({ lectureId: id! }, (old) => {
      const remaining = old?.filter((chapter) => chapter.id !== chapterId);
      return remaining && withOrders(remaining, planNormalization(remaining));
    });
    utils.chapters.getChapters.invalidate({ lectureId: id! });
  };

  const deleteChapter = trpc.chapters.deleteChapter.useMutation({
    onMutate: () => setShowDeleteErrorToast(false),
    onError: () => setShowDeleteErrorToast(true),
    onSuccess: (_, { id: chapterId }) => removeFromList(chapterId),
  });

  const moveChapter = trpc.chapters.moveChapter.useMutation({
    onMutate: () => setShowMoveErrorToast(false),
    onError: () => setShowMoveErrorToast(true),
    onSuccess: (_, { chapterId }) => {
      // The user may have opened the dialog of another Chapter in the meantime.
      // Synchronous, because the dialog gives the focus back when it closes.
      // eslint-disable-next-line @eslint-react/dom-no-flush-sync
      flushSync(() =>
        setMovingChapter((open) => (open?.id === chapterId ? null : open)),
      );
      removeFromList(chapterId);
    },
  });

  const reorderChapter = trpc.chapters.reorderChapter.useMutation({
    onMutate: () => setShowReorderErrorToast(false),
    onError: () => setShowReorderErrorToast(true),
    onSuccess: (_, { chapterId, newOrder }) => {
      utils.chapters.getChapters.setData({ lectureId: id! }, (old) =>
        // A reload may have removed the Chapter in the meantime.
        old?.some((chapter) => chapter.id === chapterId)
          ? withOrders(old, planReorder(old, chapterId, newOrder))
          : old,
      );
      utils.chapters.getChapters.invalidate({ lectureId: id! });
    },
  });

  // Fetch all lectures for the move chapter modal
  const lecturesQuery = trpc.lectures.getLectures.useQuery();

  const handleUpdateLecture = (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    updateLecture.mutate({ id, title, description });
  };

  const handleAddChapter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !newChapterQuestion.trim()) return;

    // The editor gives the focus back to it. "Add" is disabled by then.
    newChapterInputRef.current?.focus();
    // A new Chapter is only persisted once the editor saves it.
    chapterEditor.openNew(newChapterQuestion);
    setNewChapterQuestion('');
  };

  const handleDeleteChapter = (chapterId: string) => {
    if (deleteChapter.isPending) return;
    if (confirm(t('lectureEdit.confirmDeleteChapter'))) {
      deleteChapter.mutate({ id: chapterId });
    }
  };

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

  const editorModal = chapterEditor.edit && (
    <EditChapterModal
      edit={chapterEditor.edit}
      existingAssociations={existingAssociations}
    />
  );

  // Another tab or device can delete the Lecture while the editor is open. Both
  // results have the editor in the same place, so that it stays mounted.
  if (!lectureQuery.data) {
    return (
      <>
        <ErrorState
          message={t('lectureEdit.lectureNotFound')}
          actionLabel={t('lectureEdit.backToOverview')}
          onAction={() => navigate('/')}
        />
        {editorModal}
      </>
    );
  }

  return (
    <>
      <main className="container mx-auto px-4 py-8 md:pb-12">
        <div className="mb-8">
          <Accordion title={title} description={description}>
            <form onSubmit={handleUpdateLecture} className="space-y-6">
              <div>
                <label
                  htmlFor="title"
                  className="block text-sm font-medium text-on-surface mb-2"
                >
                  {t('lectureAdd.titleLabel')}
                </label>
                <input
                  type="text"
                  id="title"
                  value={title}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  required
                  className="w-full px-4 py-3 rounded-lg bg-surface border border-border focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-colors"
                  placeholder={t('lectureAdd.titlePlaceholder')}
                />
              </div>

              <div>
                <label
                  htmlFor="description"
                  className="block text-sm font-medium text-on-surface mb-2"
                >
                  {t('lectureAdd.descriptionLabel')}
                </label>
                <textarea
                  id="description"
                  value={description}
                  onChange={(e) => setDraftDescription(e.target.value)}
                  required
                  rows={4}
                  className="w-full px-4 py-3 rounded-lg bg-surface border border-border focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-colors resize-none"
                  placeholder={t('lectureAdd.descriptionPlaceholder')}
                />
              </div>

              {updateLecture.error && (
                <div className="rounded-lg bg-red-50 px-4 py-3 border border-red-200">
                  <p className="text-sm text-error">
                    {t('lectureEdit.saveFailed')}
                  </p>
                </div>
              )}

              {updateLecture.isSuccess && (
                <div className="rounded-lg bg-green-50 px-4 py-3 border border-green-200">
                  <p className="text-sm text-green-700">
                    {t('lectureEdit.savedSuccessfully')}
                  </p>
                </div>
              )}

              <div className="flex gap-4">
                <button
                  type="submit"
                  disabled={updateLecture.isPending}
                  className="flex-1 bg-primary-600 hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed text-on-primary font-medium py-3 px-6 rounded-lg transition-colors"
                >
                  {updateLecture.isPending
                    ? t('lectureEdit.saving')
                    : t('lectureEdit.saveChanges')}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className="px-6 py-3 rounded-lg bg-surface border border-border text-on-surface hover:bg-bg-tint transition-colors"
                >
                  {t('common.back')}
                </button>
              </div>
            </form>
          </Accordion>
        </div>

        <div>
          {/* Chapters Section */}
          <Card className="space-y-6">
            <h3 className="text-xl font-semibold text-on-surface">
              {t('lectureEdit.chapters')}
            </h3>

            {/* Add Chapter Form */}
            <form onSubmit={handleAddChapter} className="flex flex-wrap gap-3">
              <input
                ref={newChapterInputRef}
                type="text"
                value={newChapterQuestion}
                onChange={(e) => setNewChapterQuestion(e.target.value)}
                placeholder={t('lectureEdit.newChapterQuestion')}
                className="flex-1 px-4 py-2 rounded-lg bg-surface border border-border focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-colors"
              />
              <button
                type="submit"
                disabled={!newChapterQuestion.trim()}
                className="px-4 py-2 bg-primary-600 hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed text-on-primary font-medium rounded-lg transition-colors"
              >
                {t('common.add')}
              </button>
            </form>

            {/* Chapters List */}
            <div className="space-y-3">
              {failedChapterListQueries.length > 0 ? (
                // Not the whole page: the user may already be typing in it.
                <div className="py-8 text-center">
                  <p className="mb-4 text-error">
                    {t('lectureEdit.chaptersLoadFailed')}
                  </p>
                  <Button
                    onClick={() =>
                      failedChapterListQueries.forEach(
                        (query) => void query.refetch(),
                      )
                    }
                  >
                    {t('common.retry')}
                  </Button>
                </div>
              ) : chapterListQueries.some((query) => query.isPending) ? (
                <p className="text-on-surface-variant">
                  {t('lectureEdit.loadingChapters')}
                </p>
              ) : chapters.length === 0 ? (
                <p className="text-on-surface-variant text-center py-8">
                  {t('lectureEdit.noChaptersYet')}
                </p>
              ) : (
                (() => {
                  const sortedChapters = [...chapters].sort(
                    (a, b) => a.order - b.order,
                  );

                  return sortedChapters.map((chapter, index) => {
                    const firstQuestion = firstQuestionMap.get(chapter.id);
                    const isFirst = index === 0;
                    const isLast = index === sortedChapters.length - 1;
                    const totalChapters = sortedChapters.length;

                    const handleReorderTo = (targetIndex: number) => {
                      const targetChapter = sortedChapters[targetIndex];
                      if (
                        reorderChapter.isPending ||
                        !targetChapter ||
                        targetIndex === index
                      )
                        return;
                      reorderChapter.mutate({
                        chapterId: chapter.id,
                        lectureId: id!,
                        newOrder: targetChapter.order,
                      });
                    };

                    const getPositionLabel = (order: number) => {
                      return String(order + 1);
                    };

                    return (
                      <div
                        key={chapter.id}
                        data-chapter-id={chapter.id}
                        className="p-3 sm:p-4 bg-bg-tint rounded-lg border border-border grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_auto_auto] items-center gap-2 sm:gap-4"
                      >
                        <div className="min-w-0 max-sm:col-span-2">
                          <div className="flex items-center gap-2 sm:gap-3">
                            {/* Position dropdown */}
                            <select
                              value={index}
                              onChange={(e) =>
                                handleReorderTo(Number(e.target.value))
                              }
                              aria-disabled={reorderChapter.isPending}
                              className="shrink-0 w-12 sm:w-14 px-1.5 sm:px-2 py-1 sm:py-1.5 text-sm bg-surface border border-border rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-colors aria-disabled:opacity-50"
                              aria-label={t('lectureEdit.chapterPosition')}
                            >
                              {Array.from({ length: totalChapters }, (_, i) => (
                                <option key={i} value={i}>
                                  {getPositionLabel(i)}
                                </option>
                              ))}
                            </select>

                            <span className="flex-1 text-on-surface font-medium text-sm sm:text-base wrap-anywhere hyphens-auto">
                              {firstQuestion?.question || t('common.untitled')}
                            </span>
                          </div>
                          {firstQuestion?.answer && (
                            <div className="mt-3 pl-11 text-sm text-ink-faint truncate hidden sm:block">
                              {firstQuestion.answer.substring(0, 100)}
                              {firstQuestion.answer.length > 100 && '...'}
                            </div>
                          )}
                        </div>

                        {/* Chapter action icons */}
                        <div className="flex gap-1 sm:gap-2 shrink-0">
                          <IconButtonEdit
                            onClick={() => chapterEditor.openExisting(chapter)}
                            aria-label={t('lectureEdit.editChapter')}
                          />
                          <IconButtonMove
                            data-move-button
                            onClick={() => setMovingChapter(chapter)}
                            aria-label={t('lectureEdit.moveChapterTooltip')}
                          />
                          <IconButtonDelete
                            onClick={() => handleDeleteChapter(chapter.id)}
                            aria-disabled={deleteChapter.isPending}
                            aria-label={t('lectureEdit.deleteChapter')}
                          />
                        </div>

                        {/* Reorder controls - Centered vertically.
                            Not `disabled`: that would drop the focus, also
                            when the Chapter arrives at the end of the list. */}
                        <div className="flex flex-col gap-0.5 shrink-0">
                          <button
                            onClick={() => handleReorderTo(index - 1)}
                            aria-disabled={isFirst || reorderChapter.isPending}
                            className="p-1 text-ink-faint hover:text-primary-600 hover:bg-primary-50 rounded aria-disabled:opacity-30 aria-disabled:cursor-not-allowed transition-colors"
                            aria-label={t('lectureEdit.moveUp')}
                          >
                            <ChevronUp size={16} />
                          </button>
                          <button
                            onClick={() => handleReorderTo(index + 1)}
                            aria-disabled={isLast || reorderChapter.isPending}
                            className="p-1 text-ink-faint hover:text-primary-600 hover:bg-primary-50 rounded aria-disabled:opacity-30 aria-disabled:cursor-not-allowed transition-colors"
                            aria-label={t('lectureEdit.moveDown')}
                          >
                            <ChevronDown size={16} />
                          </button>
                        </div>
                      </div>
                    );
                  });
                })()
              )}
            </div>
          </Card>
        </div>

        {/* Move Chapter Modal */}
        {movingChapter && (
          <MoveChapterModal
            currentLectureId={id!}
            lectures={lecturesQuery.data || []}
            isMoving={moveChapter.isPending}
            onMove={(targetLectureId) =>
              moveChapter.mutate({
                chapterId: movingChapter.id,
                targetLectureId,
              })
            }
            onCancel={() => setMovingChapter(null)}
          />
        )}

        <Toast
          message={t('editChapterModal.autoSaved')}
          visible={showSavedToast}
          onDismiss={() => setShowSavedToast(false)}
        />
        <Toast
          message={t('lectureEdit.reorderFailed')}
          variant="error"
          visible={showReorderErrorToast}
          onDismiss={() => setShowReorderErrorToast(false)}
        />
        <Toast
          message={t('lectureEdit.moveFailed')}
          variant="error"
          visible={showMoveErrorToast}
          onDismiss={() => setShowMoveErrorToast(false)}
        />
        <Toast
          message={t('lectureEdit.deleteFailed')}
          variant="error"
          visible={showDeleteErrorToast}
          onDismiss={() => setShowDeleteErrorToast(false)}
        />
        <ChapterOpeningToasts editor={chapterEditor} />
      </main>
      {editorModal}
    </>
  );
};
