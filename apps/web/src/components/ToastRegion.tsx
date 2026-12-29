import type { ReactNode } from 'react';

import { registerToastRegion } from '../hooks/useToastRegion';

/**
 * Stacks all toasts, the newest one last. The page needs one, and each modal
 * dialog. Taps go through it to the page, so a toast does not block a button.
 */
export const ToastRegion = ({
  children,
}: {
  /** Stays below the toasts, so that they do not move it. */
  children?: ReactNode;
}) => (
  <div className="pointer-events-none fixed inset-x-4 bottom-6 z-50 flex flex-col items-center gap-2">
    <div ref={registerToastRegion} className="contents" />
    {children}
  </div>
);
