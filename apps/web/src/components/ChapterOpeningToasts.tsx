import { useTranslation } from 'react-i18next';

import type { ChapterEditor } from '../hooks/useChapterEditor';
import { Toast } from './Toast';

/** Says why the Chapter editor is not open yet, or that it could not open. */
export const ChapterOpeningToasts = ({
  editor: { isReopening, isLoading, hasLoadFailed, dismissLoadFailed },
}: {
  editor: ChapterEditor;
}) => {
  const { t } = useTranslation();
  return (
    <>
      <Toast
        message={t('editChapterModal.reopening')}
        visible={isReopening}
        duration={Infinity}
        onDismiss={() => {}}
      />
      <Toast
        message={t('editChapterModal.loading')}
        visible={isLoading}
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
