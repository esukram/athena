import { Check, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useEffect, useRef, useState } from 'react';

import { ToastRegion } from '../ToastRegion';

export interface LearningPathChapter {
  id: string;
  title: string;
  isExplored: boolean;
  /** A text or picture awaits the author. */
  isToReview: boolean;
}

interface LearningPathProps {
  lectureTitle: string;
  chapters: LearningPathChapter[];
  currentId: string;
  onSelect: (chapterId: string) => void;
  onClose: () => void;
}

/** All Chapters of the Lecture, in a drawer. Mount it to open it. */
export const LearningPath = ({
  lectureTitle,
  chapters,
  currentId,
  onSelect,
  onClose,
}: LearningPathProps) => {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const currentRef = useRef<HTMLButtonElement>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    dialogRef.current?.showModal();
    currentRef.current?.scrollIntoView({ block: 'center' });
  }, []);

  const tokens = search.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = chapters
    .map((chapter, index) => ({ ...chapter, number: index + 1 }))
    .filter(({ title }) =>
      tokens.every((token) => title.toLowerCase().includes(token)),
    );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="learning-path-title"
      onClose={onClose}
      // The dialog itself is only hit outside its content: on the backdrop.
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="my-0 mr-0 ml-auto h-dvh max-h-none w-full max-w-sm border-l border-border bg-surface text-ink backdrop:bg-black/30"
    >
      <div className="flex h-full flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="learning-path-title" className="text-xl">
              {t('explorer.learningPath')}
            </h2>
            <p className="mt-1 text-sm text-ink-soft">{lectureTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('explorer.closeLearningPath')}
            className="grid size-10 place-items-center rounded-lg text-ink-soft hover:bg-surface-2 hover:text-ink"
          >
            <X size={20} />
          </button>
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('lectureTrain.searchChapters')}
          aria-label={t('globalSearch.searchChapters')}
          className="mt-4 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm"
        />
        <ol className="-mx-2 mt-3 flex-1 space-y-1 overflow-y-auto px-2 py-1">
          {visible.length === 0 && (
            <li className="px-3 py-2 text-sm text-ink-soft italic">
              {t('lectureTrain.noChaptersFound')}
            </li>
          )}
          {visible.map((chapter) => {
            const isCurrent = chapter.id === currentId;
            return (
              <li key={chapter.id}>
                <button
                  type="button"
                  ref={isCurrent ? currentRef : undefined}
                  aria-current={isCurrent ? 'true' : undefined}
                  onClick={() => onSelect(chapter.id)}
                  className={`flex w-full items-baseline gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium ${
                    isCurrent
                      ? 'bg-accent-soft text-accent-soft-ink'
                      : 'hover:bg-surface-2'
                  }`}
                >
                  <span className="w-7 shrink-0 text-right text-ink-soft tabular-nums">
                    {chapter.number}
                  </span>
                  <span className="min-w-0 flex-1 wrap-break-word">
                    {chapter.title}
                  </span>
                  {chapter.isToReview && (
                    <Sparkles
                      size={16}
                      className="shrink-0 self-center text-accent-soft-ink"
                      aria-label={t('explorer.chapterToReview')}
                    />
                  )}
                  {chapter.isExplored && (
                    <Check
                      size={17}
                      className="shrink-0 self-center text-success"
                      aria-label={t('explorer.explored')}
                    />
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      <ToastRegion />
    </dialog>
  );
};
