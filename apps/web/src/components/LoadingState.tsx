import { useTranslation } from 'react-i18next';

import React from 'react';

interface LoadingStateProps {
  /** Custom message to display, defaults to 'common.loading' translation */
  message?: string;
}

/**
 * The content of a page that is loading.
 */
export const LoadingState: React.FC<LoadingStateProps> = ({ message }) => {
  const { t } = useTranslation();

  return (
    <main className="container mx-auto px-4 py-8">
      <p className="text-on-surface-variant">
        {message || t('common.loading')}
      </p>
    </main>
  );
};
