import { useTranslation } from 'react-i18next';

import { useEffect, useState } from 'react';

import { useQueryClient } from '@tanstack/react-query';

import { SAVE_FLAG_SCOPE } from '../hooks/useTrainingSession';
import { Toast } from './Toast';

/**
 * On every page: says that a flag or rating from the training was not saved.
 * The learner may have left the page it was made on, also by "Shuffle".
 */
export const FlagSaveFailedToast = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(
    () =>
      queryClient.getMutationCache().subscribe((event) => {
        if (
          event.type === 'updated' &&
          event.action.type === 'error' &&
          event.mutation.options.scope?.id === SAVE_FLAG_SCOPE
        ) {
          setHasFailed(true);
        }
      }),
    [queryClient],
  );

  return (
    <Toast
      variant="error"
      message={t('lectureTrain.saveFailed')}
      visible={hasFailed}
      onDismiss={() => setHasFailed(false)}
    />
  );
};
