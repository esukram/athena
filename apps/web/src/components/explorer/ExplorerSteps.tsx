import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { EXPLORER_STEPS, type ExplorerStep } from './steps';

interface ExplorerStepsProps {
  current: ExplorerStep;
  onSelect: (step: ExplorerStep) => void;
}

export const ExplorerSteps = ({ current, onSelect }: ExplorerStepsProps) => {
  const { t } = useTranslation();
  const currentIndex = EXPLORER_STEPS.indexOf(current);

  return (
    <nav aria-label={t('explorer.steps')}>
      <ol className="flex items-center gap-2 sm:gap-4">
        {EXPLORER_STEPS.map((step, index) => {
          const isCurrent = index === currentIndex;
          const isPast = index < currentIndex;
          return (
            <li
              key={step}
              className="flex flex-1 items-center gap-4 last:flex-none max-sm:last:flex-1"
            >
              <button
                type="button"
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => onSelect(step)}
                className={`flex min-h-11 items-center gap-2.5 rounded-lg text-xs font-semibold transition-colors hover:text-ink max-sm:flex-1 max-sm:flex-col max-sm:gap-1 sm:text-sm ${
                  isCurrent ? 'text-ink' : 'text-ink-soft'
                }`}
              >
                <span
                  aria-hidden
                  className={`grid size-8 shrink-0 place-items-center rounded-full border ${
                    isCurrent
                      ? 'border-transparent bg-accent text-accent-ink'
                      : isPast
                        ? 'border-transparent bg-accent-soft text-accent-soft-ink'
                        : 'border-border bg-surface'
                  }`}
                >
                  {isPast ? <Check size={16} /> : index + 1}
                </span>
                {t(`explorer.step.${step}`)}
              </button>
              {index < EXPLORER_STEPS.length - 1 && (
                <span
                  aria-hidden
                  className="h-px flex-1 bg-border max-sm:hidden"
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
};
