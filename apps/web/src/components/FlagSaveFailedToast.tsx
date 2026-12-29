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
  const [failedId, setFailedId] = useState<number>();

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
          setFailedId(event.mutation.mutationId);
        }
      }),
    [queryClient],
  );

  return (
    <Toast
      // A failed retry shows it anew, for the full time.
      key={failedId}
      variant="error"
      message={t('lectureTrain.saveFailed')}
      visible={failedId !== undefined}
      onDismiss={() => setFailedId(undefined)}
    />
  );
};
