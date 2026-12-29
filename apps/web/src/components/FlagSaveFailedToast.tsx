import { useTranslation } from 'react-i18next';

import { useEffect, useState } from 'react';

import { matchMutation, useQueryClient } from '@tanstack/react-query';
import { getMutationKey } from '@trpc/react-query';

import { trpc } from '../utils/trpc';
import { Toast } from './Toast';

/**
 * On every page: says that a flag or rating from the training or the recall step
 * of Explorer was not saved. The learner may have left the page it was made on,
 * also by "Shuffle". The chapter editor saves without a mutation, so its failures
 * do not show here.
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
          matchMutation(
            { mutationKey: getMutationKey(trpc.questions.updateQuestion) },
            event.mutation,
          )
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
