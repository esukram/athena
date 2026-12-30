import { type ComponentProps, useLayoutEffect, useRef } from 'react';

import { ToastRegion } from './ToastRegion';

const open = (dialog: HTMLDialogElement) => {
  dialog.showModal();
  // Not its first field, which could open a list or the keyboard of a phone.
  // Chromium ignores `autofocus` on the dialog itself.
  dialog.focus();
};

/**
 * A dialog over the page, which cannot be used until the dialog closes. Mount
 * it to open it; when it is unmounted, the focus goes back to where it was.
 */
export const Modal = ({
  className = '',
  children,
  ...props
}: Omit<ComponentProps<'dialog'>, 'ref'>) => {
  const dialogRef = useRef<HTMLDialogElement>(null);

  // A layout effect, because its cleanup runs while the dialog is still in the
  // page: only `close` gives the focus back.
  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    open(dialog);
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      // Chrome before 134 does not know `closedby`, and closes the dialog on the
      // second Escape or Back even if `cancel` is prevented.
      // Strict Mode mounts twice, so the event can also come once it is open again.
      onClose={() => {
        const dialog = dialogRef.current;
        if (dialog && !dialog.open) open(dialog);
      }}
      className={`m-auto flex max-h-[90vh] w-[calc(100%-2rem)] flex-col rounded-xl border border-border bg-surface text-ink shadow-sm outline-none backdrop:bg-black/30 ${className}`}
      {...props}
    >
      {children}
      <ToastRegion />
    </dialog>
  );
};
