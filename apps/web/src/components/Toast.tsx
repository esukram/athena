import { createPortal } from 'react-dom';

import { useEffect, useRef, useState } from 'react';

import { useToastRegion } from '../hooks/useToastRegion';

interface ToastProps {
  message: string;
  visible: boolean;
  /** In milliseconds. With `Infinity`, it stays until `visible` is false. */
  duration?: number;
  variant?: 'success' | 'error';
  onDismiss: () => void;
}

export const Toast = ({
  message,
  visible,
  duration,
  variant = 'success',
  onDismiss,
}: ToastProps) => {
  duration ??= variant === 'error' ? 4000 : 2000;
  const region = useToastRegion();
  const [isShowing, setIsShowing] = useState(false);
  const onDismissRef = useRef(onDismiss);

  // Keep ref updated
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    // Also reset when the parent hides early, otherwise the toast stays mounted (#296)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsShowing(visible);
    if (!visible || duration === Infinity) return;

    let dismissTimer: ReturnType<typeof setTimeout> | undefined;
    // Hide after duration, then wait for the fade-out animation before dismissing
    const hideTimer = setTimeout(() => {
      setIsShowing(false);
      dismissTimer = setTimeout(() => {
        onDismissRef.current();
      }, 300);
    }, duration);

    return () => {
      clearTimeout(hideTimer);
      clearTimeout(dismissTimer);
    };
  }, [visible, duration]);

  if (!region || (!visible && !isShowing)) return null;

  return createPortal(
    <div
      className={`transition-all duration-300 ${
        isShowing
          ? 'opacity-100 translate-y-0 starting:opacity-0 starting:translate-y-2'
          : 'opacity-0 translate-y-2'
      }`}
      role={variant === 'error' ? 'alert' : 'status'}
      aria-live={variant === 'error' ? 'assertive' : 'polite'}
    >
      <div
        className={`border px-4 py-2 rounded-lg shadow-sm text-sm font-medium ${
          variant === 'error'
            ? 'bg-red-100 text-red-800 border-red-200'
            : 'bg-emerald-100 text-emerald-800 border-emerald-200'
        }`}
      >
        {message}
      </div>
    </div>,
    region,
  );
};
