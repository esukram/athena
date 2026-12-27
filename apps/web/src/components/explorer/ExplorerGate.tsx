import { Navigate, useParams } from 'react-router-dom';

import type { ReactNode } from 'react';

import { useExplorerStatus } from '../../hooks/useExplorerStatus';
import { LoadingState } from '../LoadingState';

/** Without Explorer, its pages are the Learn page of the same Chapter. */
export const ExplorerGate = ({ children }: { children: ReactNode }) => {
  const { id, chapterId } = useParams<{ id: string; chapterId?: string }>();
  const { status } = useExplorerStatus();

  if (status === 'checking') return <LoadingState />;
  if (status === 'off') {
    const learn = ['/learn', id, chapterId].filter(Boolean).join('/');
    return <Navigate to={learn} replace />;
  }
  return children;
};
