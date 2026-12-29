import { type ComponentProps, useLayoutEffect, useRef } from 'react';

/**
 * A dialog over the page, which cannot be used until the dialog closes. Mount
 * it to open it; when it is unmounted, the focus goes back to where it was.
 */
export const Modal = ({
  className = '',
  ...props
}: Omit<ComponentProps<'dialog'>, 'ref'>) => {
  const dialogRef = useRef<HTMLDialogElement>(null);

  // A layout effect, because its cleanup runs while the dialog is still in the
  // page: only `close` gives the focus back.
  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    // Not its first field, which could open a list or the keyboard of a phone.
    // Chromium ignores `autofocus` on the dialog itself.
    dialog.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className={`m-auto flex max-h-[90vh] w-[calc(100%-2rem)] flex-col rounded-xl border border-border bg-surface text-ink shadow-sm outline-none backdrop:bg-ink/40 ${className}`}
      {...props}
    />
  );
};
