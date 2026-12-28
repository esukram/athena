import { useTranslation } from 'react-i18next';

import type { MouseEventHandler, Ref } from 'react';

interface ReviewEntryProps {
  ref?: Ref<HTMLButtonElement>;
  /** How many Questions are flagged right now; undefined if unknown. */
  count: number | undefined;
  isActive: boolean;
  onSelect: MouseEventHandler;
}

/** The Review as the first entry of the training sidebar. */
export const ReviewEntry = ({
  ref,
  count,
  isActive,
  onSelect,
}: ReviewEntryProps) => {
  const { t } = useTranslation();

  return (
    <div className="mb-3 border-b border-border pb-3">
      <button
        ref={ref}
        type="button"
        onClick={onSelect}
        aria-current={isActive ? 'true' : undefined}
        className={`flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition-colors ${
          isActive
            ? 'bg-primary-100 text-primary-700 shadow-sm'
            : 'text-on-surface hover:bg-bg-tint'
        }`}
      >
        <span aria-hidden className="text-lg leading-none">
          🦉
        </span>
        <span className="flex-1">{t('lectureTrain.review')}</span>
        <span className="min-w-6 rounded-full bg-accent px-2 py-0.5 text-center text-xs text-accent-ink">
          {count ?? '?'}
        </span>
      </button>
    </div>
  );
};
