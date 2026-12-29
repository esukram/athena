import { NotebookPen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { useEffect } from 'react';

import type { Chapter } from '@athena/api';

import { useChapterEditor } from '../hooks/useChapterEditor';
import { useExplorerStatus } from '../hooks/useExplorerStatus';
import { trpc } from '../utils/trpc';
import { EditChapterModal } from './EditChapterModal';
import { Toast } from './Toast';
import { IconButton } from './buttons/IconButton';
import { IconButtonEdit } from './buttons/IconButtonEdit';

interface ChapterMenuProps {
  chapter: Chapter;
  lectureId: string;
}

export const ChapterMenu = ({ chapter, lectureId }: ChapterMenuProps) => {
  const { t } = useTranslation();
  const { edit, isReopening, hasLoadFailed, dismissLoadFailed, openExisting } =
    useChapterEditor({ lectureId });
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
          onClick={() => navigate(`/explore/${lectureId}/${chapter.id}/edit`)}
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
      <Toast
        message={t('editChapterModal.reopening')}
        visible={isReopening}
        duration={Infinity}
        onDismiss={() => {}}
      />
      <Toast
        message={t('editChapterModal.loadFailed')}
        variant="error"
        visible={hasLoadFailed}
        onDismiss={dismissLoadFailed}
      />
    </>
  );
};
