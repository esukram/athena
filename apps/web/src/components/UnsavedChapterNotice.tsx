import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';

import { useUnsavedChapter } from '../hooks/useChapterEditor';
import { useConfirmUnload } from '../hooks/useConfirmLeave';
import { Button } from './buttons/Button';

/**
 * On every page: says that a Chapter was not saved after the user has left its
 * editor, or the page has removed it. Maybe no list has that Chapter, so this is
 * the way back to its draft.
 */
export const UnsavedChapterNotice = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const unsaved = useUnsavedChapter();
  // The draft is only in memory.
  useConfirmUnload(unsaved !== null);
  if (!unsaved) return null;

  const { lectureId, chapterId, title, discard } = unsaved;
  const lecturePath = `/edit/${lectureId}`;
  return (
    <div
      role="alert"
      // It stays, so it must not cover the steps of Explorer on a phone.
      className="pointer-events-auto mb-14 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-red-200 bg-red-100 px-4 py-3 text-sm font-medium text-red-800 shadow-sm"
    >
      <p className="mr-auto line-clamp-3 max-w-md min-w-0 break-words">
        {t('unsavedChapter.message', {
          title: title || t('common.untitled'),
        })}
      </p>
      <Button
        size="sm"
        onClick={() =>
          navigate(lecturePath, {
            state: { draftId: chapterId },
            replace: pathname === lecturePath,
          })
        }
      >
        {t('unsavedChapter.open')}
      </Button>
      <Button
        size="sm"
        variant="danger"
        onClick={() => {
          if (confirm(t('unsavedChapter.confirmDiscard'))) discard();
        }}
      >
        {t('unsavedChapter.discard')}
      </Button>
    </div>
  );
};
