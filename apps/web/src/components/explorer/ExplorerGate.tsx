import { Navigate, useParams } from 'react-router-dom';

import { type ReactNode, useState } from 'react';

import { useExplorerStatus } from '../../hooks/useExplorerStatus';
import { LoadingState } from '../LoadingState';

/** Without Explorer, its pages are the Learn page of the same Chapter. */
export const ExplorerGate = ({ children }: { children: ReactNode }) => {
  const { id, chapterId } = useParams<{ id: string; chapterId?: string }>();
  const { status, isAvailable } = useExplorerStatus();
  // The server checks its key again after a restart. That must not take an
  // open page away, with all that was typed into it.
  const [wasOpen, setWasOpen] = useState(false);
  if (isAvailable && !wasOpen) setWasOpen(true);

  if (status === 'checking' && !wasOpen) return <LoadingState />;
  if (status === 'off') {
    const learn = ['/learn', id, chapterId].filter(Boolean).join('/');
    return <Navigate to={learn} replace />;
  }
  return children;
};
