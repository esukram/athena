import { useTranslation } from 'react-i18next';

import type { ReactNode } from 'react';

interface NewerTextProps {
  /** What another tab or device has written. */
  children: ReactNode;
  onResolve: (keep: 'mine' | 'newer') => void;
}

/** Lets the user choose between the newer text of another tab and the draft. */
export const NewerText = ({ children, onResolve }: NewerTextProps) => {
  const { t } = useTranslation();
  const buttonClass =
    'min-h-11 px-4 py-2 rounded-lg bg-surface border border-border text-sm text-on-surface hover:bg-bg-tint transition-colors';
  return (
    <div className="p-4 space-y-3 bg-amber-50">
      <p className="text-sm font-medium text-amber-700">
        {t('editChapterModal.newerText')}
      </p>
      <div className="max-h-48 overflow-y-auto px-4 py-2 rounded-lg bg-surface text-sm text-on-surface whitespace-pre-wrap break-words">
        {children}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onResolve('mine')}
          className={buttonClass}
        >
          {t('editChapterModal.keepMine')}
        </button>
        <button
          type="button"
          onClick={() => onResolve('newer')}
          className={buttonClass}
        >
          {t('editChapterModal.takeNewer')}
        </button>
      </div>
    </div>
  );
};
