import { ChevronDown } from 'lucide-react';

import { useCallback, useEffect, useRef, useState } from 'react';

import { Button, type ButtonVariant } from './Button';

export interface ExpandableButtonAction {
  /** Label text for the action */
  label: string;
  /** Callback when action is clicked */
  onClick: () => void;
  /** Whether the action is disabled */
  disabled?: boolean;
}

export interface ExpandableButtonProps {
  /** Main button content */
  children: React.ReactNode;
  /** Primary action when main button is clicked */
  onClick: () => void;
  /** Alternative actions shown in dropdown */
  actions: ExpandableButtonAction[];
  /** Visual variant */
  variant?: ButtonVariant;
  /** Whether the entire button is disabled */
  disabled?: boolean;
  /** Accessible label for the dropdown trigger */
  dropdownLabel?: string;
  /** Additional CSS classes for the container */
  className?: string;
  /** Additional CSS classes for the inner button (use for sizing like py-2.5) */
  buttonClassName?: string;
}

/**
 * A split button component with a main action and dropdown for alternatives.
 * Click the main button area to execute the primary action.
 * Click the chevron to open a menu with alternative actions.
 */
export const ExpandableButton = ({
  children,
  onClick,
  actions,
  variant = 'primary',
  disabled = false,
  dropdownLabel = 'Show more options',
  className = '',
  buttonClassName = '',
}: ExpandableButtonProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click
  const handleClickOutside = useCallback((event: MouseEvent) => {
    if (
      containerRef.current &&
      !containerRef.current.contains(event.target as Node)
    ) {
      setIsOpen(false);
    }
  }, []);

  // Close dropdown on Escape key
  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      setIsOpen(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
        document.removeEventListener('keydown', handleKeyDown);
      };
    }
  }, [isOpen, handleClickOutside, handleKeyDown]);

  const handleMainClick = () => {
    if (!disabled) {
      onClick();
    }
  };

  const handleToggleDropdown = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!disabled) {
      setIsOpen((prev) => !prev);
    }
  };

  const handleActionClick = (action: ExpandableButtonAction) => {
    if (!action.disabled) {
      action.onClick();
      setIsOpen(false);
    }
  };

  // Divider between the two halves: a tint of the variant's own ink, so it stays
  // visible but quiet on that variant's fill in both themes. The primary-* scale
  // can't do this, as most of it resolves to the accent fill itself.
  const dividerClasses: Record<ButtonVariant, string> = {
    primary: 'border-accent-ink/30',
    secondary: 'border-accent-soft-ink/25',
    ghost: 'border-border',
    'ghost-danger': 'border-border',
    danger: 'border-danger-ink/30',
  };

  // Hovering either half highlights both. These reuse each variant's main-button
  // hover token (Button.tsx) so the two halves share one highlight; suppressed
  // when disabled so a dead button doesn't react to hover.
  const splitHoverClasses: Record<ButtonVariant, string> = {
    primary: 'group-hover/split:bg-accent-press',
    secondary: 'group-hover/split:bg-accent-soft-hover',
    ghost: 'group-hover/split:bg-surface-2',
    'ghost-danger': 'group-hover/split:bg-surface-2',
    danger: 'group-hover/split:bg-danger-press',
  };
  const splitHover = disabled ? '' : splitHoverClasses[variant];

  // The primary main button carries an elevation shadow (Button.tsx, via the
  // shared shadow-elevate token). Lift it onto the whole split wrapper so it
  // spans both halves and grows on hovering either; the inner button's own
  // shadow is suppressed below to avoid doubling it. Dropped when disabled so the
  // dead button reads flat (and never casts a full-strength shadow under its
  // dimmed halves, since the wrapper has no disabled:opacity of its own).
  const splitShadowClasses: Record<ButtonVariant, string> = {
    primary:
      'shadow-elevate group-hover/split:shadow-elevate-raised transition-shadow duration-200',
    secondary: '',
    ghost: '',
    'ghost-danger': '',
    danger: '',
  };
  const splitShadow = disabled ? '' : splitShadowClasses[variant];

  return (
    <div ref={containerRef} className={`relative flex ${className}`}>
      {/* Button row — hovering either half highlights both (group/split); the
          shadow lives here so it spans both halves and grows on either hover. */}
      <div
        className={`group/split flex flex-1 rounded-lg ${splitShadow}`}
        data-testid="expandable-button-split"
      >
        {/* Main button — own shadow suppressed; the wrapper carries it instead */}
        <Button
          variant={variant}
          disabled={disabled}
          onClick={handleMainClick}
          className={`rounded-r-none! pr-3! flex-1 shadow-none! ${splitHover} ${buttonClassName}`}
          data-testid="expandable-button-main"
        >
          {children}
        </Button>

        {/* Dropdown trigger */}
        <button
          type="button"
          disabled={disabled}
          onClick={handleToggleDropdown}
          aria-label={dropdownLabel}
          aria-haspopup="true"
          aria-expanded={isOpen}
          className={`
            flex items-center justify-center px-2
            border-l-2 ${dividerClasses[variant]}
            rounded-r-lg transition-all duration-200
            ${splitHover}
            ${
              variant === 'primary'
                ? 'bg-accent text-accent-ink active:translate-y-px'
                : ''
            }
            ${variant === 'secondary' ? 'bg-primary-50 text-primary-600 active:bg-primary-300' : ''}
            ${variant === 'ghost' ? 'text-primary-600 active:bg-primary-200' : ''}
            ${variant === 'danger' ? 'bg-red-600 text-on-primary active:bg-red-800' : ''}
            disabled:opacity-50 disabled:cursor-not-allowed
          `}
          data-testid="expandable-button-dropdown"
        >
          <ChevronDown
            size={16}
            className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
          />
        </button>
      </div>

      {/* Dropdown menu */}
      {isOpen && actions.length > 0 && (
        <div
          ref={menuRef}
          role="menu"
          className={`
            absolute top-full left-0 mt-0.5 z-50
            w-full font-semibold
            rounded-lg shadow-sm
            animate-in fade-in slide-in-from-top-1 duration-150
            ${variant === 'primary' ? 'bg-accent border border-accent-press' : ''}
            ${variant === 'secondary' ? 'bg-primary-50 border border-primary-200' : ''}
            ${variant === 'ghost' ? 'bg-surface border border-border' : ''}
            ${variant === 'danger' ? 'bg-red-600 border border-red-500' : ''}
          `}
          data-testid="expandable-button-menu"
        >
          {actions.map((action, index) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              onClick={() => handleActionClick(action)}
              className={`
                w-full px-4 py-2 text-left text-sm
                first:rounded-t-lg last:rounded-b-lg
                disabled:opacity-50 disabled:cursor-not-allowed
                transition-colors duration-150
                ${variant === 'primary' ? 'text-accent-ink hover:bg-accent-press' : ''}
                ${variant === 'secondary' ? 'text-primary-700 hover:bg-primary-100' : ''}
                ${variant === 'ghost' ? 'text-ink-soft hover:bg-primary-50' : ''}
                ${variant === 'danger' ? 'text-on-primary hover:bg-red-700' : ''}
              `}
              data-testid={`expandable-button-action-${index}`}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

ExpandableButton.displayName = 'ExpandableButton';
