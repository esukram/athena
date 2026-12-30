import { NotebookPen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { useEffect } from 'react';

import type { Chapter } from '@athena/api';

import { useChapterEditor } from '../hooks/useChapterEditor';
import { useExplorerStatus } from '../hooks/useExplorerStatus';
import { trpc } from '../utils/trpc';
import { ChapterOpeningToasts } from './ChapterOpeningToasts';
import { EditChapterModal } from './EditChapterModal';
import { IconButton } from './buttons/IconButton';
import { IconButtonEdit } from './buttons/IconButtonEdit';

interface ChapterMenuProps {
  chapter: Chapter;
  lectureId: string;
  /** Where the learner is in Explorer. The lesson editor leads back there. */
  explorerPosition?: { search: string; state: unknown };
}

export const ChapterMenu = ({
  chapter,
  lectureId,
  explorerPosition,
}: ChapterMenuProps) => {
  const { t } = useTranslation();
  const editor = useChapterEditor({ lectureId, chapterId: chapter.id });
  const { edit, openExisting } = editor;
  const isEditing = edit !== null;
  const navigate = useNavigate();
  const { isAvailable: hasExplorer } = useExplorerStatus();

  // Fetch distinct associations for autocomplete
  const associationsQuery = trpc.chapters.getDistinctAssociations.useQuery();
  const existingAssociations = associationsQuery.data || [];

  // Prevent keyboard navigation when modal is open
  useEffect(() => {
    if (isEditing) {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.stopPropagation();
        }
      };
      window.addEventListener('keydown', handleKeyDown, true);
      return () => window.removeEventListener('keydown', handleKeyDown, true);
    }
  }, [isEditing]);

  return (
    <>
      <IconButtonEdit
        onClick={(e) => {
          e.stopPropagation();
          openExisting(chapter);
        }}
        aria-label={t('chapterMenu.editChapter')}
        data-testid="chapter-edit-button"
      />

      {hasExplorer && (
        <IconButton
          icon={NotebookPen}
          onClick={() =>
            navigate(
              `/explore/${lectureId}/${chapter.id}/edit${explorerPosition?.search ?? ''}`,
              { state: explorerPosition?.state },
            )
          }
          aria-label={t('chapterMenu.editLesson')}
        />
      )}

      {/* Chapter Edit Modal */}
      {edit && (
        <EditChapterModal
          edit={edit}
          existingAssociations={existingAssociations}
        />
      )}
      <ChapterOpeningToasts editor={editor} />
    </>
  );
};
