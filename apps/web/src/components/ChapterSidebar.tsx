import { ListFilter, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import React, {
  RefObject,
  useEffectEvent,
  useLayoutEffect,
  useRef,
} from 'react';

import { scrollBelowHeader } from '../utils/scrollBelowHeader';

export interface ChapterItem {
  id: string;
  order: number;
}

interface ChapterSidebarProps<T extends ChapterItem> {
  /** Title for the sidebar header */
  title: string;
  /** All chapters to display */
  chapters: T[];
  /** Chapters after filtering (for search) */
  filteredChapters: T[];
  /** Currently selected chapter index */
  selectedIndex: number;
  /** Handler for chapter selection */
  onSelect: (chapter: T, event: React.MouseEvent) => void;
  /** Whether search input is open */
  isSearchOpen: boolean;
  /** Handler to toggle search open/closed */
  onSearchToggle: (event: React.MouseEvent) => void;
  /** Current search query */
  searchQuery: string;
  /** Handler for search query changes */
  onSearchChange: (value: string) => void;
  /** Function to get display text for each chapter */
  getDisplayText: (chapter: T) => React.ReactNode;
  /** Whether `getDisplayText` knows the titles; not while they load */
  hasTitles?: boolean;
  /** Optional set of chapter IDs to highlight (e.g., annotated chapters) */
  highlightedChapterIds?: Set<string>;
  /** Optional ref for search input */
  searchInputRef?: React.Ref<HTMLInputElement>;
  /** Optional ref map for chapter buttons (for scroll-into-view) */
  chapterButtonsRef?: RefObject<Map<number, HTMLButtonElement> | null>;
  /** Optional entry above the chapters; neither scrolled nor filtered */
  pinnedEntry?: React.ReactNode;
}

/**
 * A reusable chapter navigation sidebar with search functionality.
 */
export function ChapterSidebar<T extends ChapterItem>({
  title,
  chapters,
  filteredChapters,
  selectedIndex,
  onSelect,
  isSearchOpen,
  onSearchToggle,
  searchQuery,
  onSearchChange,
  getDisplayText,
  hasTitles = true,
  highlightedChapterIds,
  searchInputRef,
  chapterButtonsRef,
  pinnedEntry,
}: ChapterSidebarProps<T>) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLElement>(null);
  const focusAtBlurRef = useRef<Element>(null);
  const scrolledAwayFromRef = useRef<number>(null);

  // `scrollIntoView` would also scroll the page, which can be somewhere else.
  const scrollListToActiveEntry = useEffectEvent(() => {
    const list = listRef.current;
    const entry = chapterButtonsRef?.current?.get(selectedIndex);
    if (!list || !entry) return;
    const listBox = list.getBoundingClientRect();
    const entryBox = entry.getBoundingClientRect();
    if (entryBox.top < listBox.top) {
      list.scrollTop += entryBox.top - listBox.top;
    } else if (entryBox.bottom > listBox.bottom) {
      list.scrollTop += entryBox.bottom - listBox.bottom;
    }
  });

  // Without the filter, the list has all entries again and is at its start.
  const isFiltered = searchQuery !== '';
  useLayoutEffect(() => {
    if (!isFiltered) scrollListToActiveEntry();
  }, [isFiltered]);

  // Titles that arrive late make the rows higher, which can push the active
  // entry out of the list. If the user has scrolled away from it, it stays out.
  const handleTitles = useEffectEvent(() => {
    if (!isFiltered && scrolledAwayFromRef.current !== selectedIndex) {
      scrollListToActiveEntry();
    }
  });
  useLayoutEffect(() => {
    if (hasTitles) handleTitles();
  }, [hasTitles]);

  // Not `scroll`: the entry is also out of view while the list scrolls to it.
  const handleScrollEnd = ({ currentTarget }: React.UIEvent<HTMLElement>) => {
    const entry = chapterButtonsRef?.current?.get(selectedIndex);
    if (!entry) return;
    const listBox = currentTarget.getBoundingClientRect();
    const entryBox = entry.getBoundingClientRect();
    const isOutside =
      entryBox.bottom <= listBox.top || entryBox.top >= listBox.bottom;
    scrolledAwayFromRef.current = isOutside ? selectedIndex : null;
  };

  // The browser takes a control behind the sticky app header for visible, and
  // does not scroll to it when it gets the focus with the keyboard.
  const handleFocus = ({ target }: React.FocusEvent<HTMLElement>) => {
    // Coming back to the window focuses the same element again. The page can be
    // scrolled somewhere else by then and has to stay there.
    const isWindowFocus = target === focusAtBlurRef.current;
    if (!isWindowFocus && target.matches(':focus-visible')) {
      scrollBelowHeader(target);
    }
  };
  // Only if the window loses the focus, its element is still the active one.
  const handleBlur = () => {
    focusAtBlurRef.current = document.activeElement;
  };

  return (
    <div
      onFocus={handleFocus}
      onBlur={handleBlur}
      className="min-w-0 overflow-hidden bg-surface-container-low border border-border rounded-xl shadow-sm p-4 h-fit lg:sticky lg:top-below-app-header lg:flex lg:flex-col lg:max-h-[calc(100dvh-var(--spacing-below-app-header)-1rem)]"
    >
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-on-surface-variant uppercase tracking-wide">
          {title}
        </h3>
        <button
          onClick={(event) => {
            onSearchToggle(event);
            if (isSearchOpen) {
              onSearchChange('');
            }
          }}
          className="p-1 rounded-lg hover:bg-bg-tint transition-colors text-on-surface-variant hover:text-on-surface"
          aria-label={
            isSearchOpen
              ? t('globalSearch.closeSearch')
              : t('globalSearch.openSearch')
          }
        >
          {isSearchOpen ? <X size={18} /> : <ListFilter size={18} />}
        </button>
      </div>

      {pinnedEntry}

      {isSearchOpen && (
        <div className="mb-3">
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('lectureTrain.searchChapters')}
            className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent bg-surface text-on-surface"
          />
        </div>
      )}

      <nav
        ref={listRef}
        onScrollEnd={handleScrollEnd}
        className={`space-y-1 max-h-40 md:max-h-48 lg:max-h-96 overflow-y-auto`}
      >
        {filteredChapters.length === 0 ? (
          <p className="text-sm text-on-surface-variant italic px-3 py-2">
            {t('lectureTrain.noChaptersFound')}
          </p>
        ) : (
          filteredChapters.map((chapter) => {
            const originalIndex = chapters.findIndex(
              (c) => c.id === chapter.id,
            );
            const isHighlighted = highlightedChapterIds?.has(chapter.id);

            return (
              <button
                key={chapter.id}
                ref={(el) => {
                  if (chapterButtonsRef?.current) {
                    if (el) {
                      chapterButtonsRef.current.set(originalIndex, el);
                    } else {
                      chapterButtonsRef.current.delete(originalIndex);
                    }
                  }
                }}
                onClick={(event) => onSelect(chapter, event)}
                className={`w-full text-left px-3 py-2 rounded-lg transition-all duration-200 ${
                  isHighlighted
                    ? 'border-l-4 border-amber-400 bg-linear-to-r from-amber-50 to-transparent'
                    : ''
                } ${
                  selectedIndex === originalIndex
                    ? 'bg-primary-100 text-primary-700 shadow-sm'
                    : 'text-on-surface hover:bg-bg-tint'
                }`}
              >
                <span className="text-sm wrap-anywhere hyphens-auto flex items-center gap-2">
                  <span className="flex-1">
                    {originalIndex + 1}. {getDisplayText(chapter)}
                  </span>
                </span>
              </button>
            );
          })
        )}
      </nav>
    </div>
  );
}
