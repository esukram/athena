import { Shuffle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useLayoutEffect, useRef } from 'react';

import { ignoreHeldEnter } from '../utils/ignoreHeldEnter';

interface ShuffleToggleProps {
  checked: boolean;
  onChange: (checked: boolean, event: React.MouseEvent) => void;
  /** Take the focus on appearing, unless something else has it by then. */
  autoFocus: boolean;
}

/**
 * Toggle switching the training session between sequential and randomized
 * (shuffled) order. Renders as a pill-shaped switch consistent with the Dusk
 * design language; the enabled state is conveyed via `aria-pressed`, an accent
 * tint, and a sliding knob. The mode change itself is handled by the parent.
 */
export const ShuffleToggle = ({
  checked,
  onChange,
  autoFocus,
}: ShuffleToggleProps) => {
  const { t } = useTranslation();
  const label = t('lectureTrain.shuffle');
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Not the attribute of the same name: that would also take the focus from the
  // header, where the learner can be typing while the cards load.
  useLayoutEffect(() => {
    if (autoFocus && document.activeElement === document.body) {
      buttonRef.current?.focus();
    }
  }, [autoFocus]);

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-pressed={checked}
      title={label}
      aria-label={label}
      onClick={(event) => onChange(!checked, event)}
      onKeyDown={ignoreHeldEnter}
      className={
        'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold whitespace-nowrap transition-all ' +
        (checked
          ? 'border-transparent bg-accent-soft text-accent-soft-ink'
          : 'border-border bg-surface text-ink-soft')
      }
    >
      <span
        className={
          'relative h-[19px] w-[34px] shrink-0 rounded-full transition-colors ' +
          (checked ? 'bg-accent' : 'bg-border')
        }
      >
        <span
          className={
            'absolute top-0.5 left-0.5 h-[15px] w-[15px] rounded-full bg-surface transition-transform ' +
            (checked ? 'translate-x-[15px]' : '')
          }
        />
      </span>
      <Shuffle size={15} className="shrink-0" />
      {label}
    </button>
  );
};
