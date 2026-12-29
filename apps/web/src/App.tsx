import {
  Outlet,
  Route,
  RouterProvider,
  createHashRouter,
  createRoutesFromElements,
} from 'react-router-dom';

import { useState } from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { httpLink } from '@trpc/client';

import { FlagSaveFailedToast } from './components/FlagSaveFailedToast';
import { ToastRegion } from './components/ToastRegion';
import { UnsavedChapterNotice } from './components/UnsavedChapterNotice';
import { AddLecture } from './pages/LectureAdd';
import { EditLecture } from './pages/LectureEdit';
import { LectureExplore } from './pages/LectureExplore';
import { LectureLearn } from './pages/LectureLearn';
import { LectureTrain } from './pages/LectureTrain';
import { LectureTrainRandomized } from './pages/LectureTrainRandomized';
import { LessonEdit } from './pages/LessonEdit';
import { Overview } from './pages/Overview';
import { trpc } from './utils/trpc';

const router = createHashRouter(
  createRoutesFromElements(
    <Route
      element={
        <>
          <Outlet />
          <ToastRegion>
            <UnsavedChapterNotice />
          </ToastRegion>
          <FlagSaveFailedToast />
        </>
      }
    >
      <Route path="/" element={<Overview />} />
      <Route path="/add-lecture" element={<AddLecture />} />
      <Route path="/edit/:id" element={<EditLecture />} />
      <Route
        path="/train/:id/:chapterId?/:questionId?"
        element={<LectureTrain />}
      />
      <Route
        path="/train-random/:id/:chapterId?/:questionId?"
        element={<LectureTrainRandomized />}
      />
      <Route path="/explore/:id/:chapterId?" element={<LectureExplore />} />
      <Route path="/explore/:id/:chapterId/edit" element={<LessonEdit />} />
      <Route path="/learn/:id/:chapterId?" element={<LectureLearn />} />
    </Route>,
  ),
);

export default function App() {
  const [queryClient] = useState(() => new QueryClient());
  const [trpcClient] = useState(() =>
    trpc.createClient({
      links: [
        httpLink({
          url: 'api/trpc',
        }),
      ],
    }),
  );

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </trpc.Provider>
  );
}
