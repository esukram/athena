import type { ReactNode } from 'react';

interface NewerTextProps {
  /** What another tab or device has done, and the names of the two choices. */
  message: string;
  keepMine: string;
  takeNewer: string;
  /** What another tab or device has written. */
  children?: ReactNode;
  onResolve: (keep: 'mine' | 'newer') => void;
}

/** Lets the user choose between the draft and what another tab has done. */
export const NewerText = ({
  message,
  keepMine,
  takeNewer,
  children,
  onResolve,
}: NewerTextProps) => {
  const buttonClass =
    'min-h-11 px-4 py-2 rounded-lg bg-surface border border-border text-sm text-on-surface hover:bg-bg-tint transition-colors';
  return (
    <div className="p-4 space-y-3 bg-amber-50">
      <p className="text-sm font-medium text-amber-700">{message}</p>
      {children && (
        <div className="max-h-48 overflow-y-auto px-4 py-2 rounded-lg bg-surface text-sm text-on-surface whitespace-pre-wrap break-words">
          {children}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onResolve('mine')}
          className={buttonClass}
        >
          {keepMine}
        </button>
        <button
          type="button"
          onClick={() => onResolve('newer')}
          className={buttonClass}
        >
          {takeNewer}
        </button>
      </div>
    </div>
  );
};
