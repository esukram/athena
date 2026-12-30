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

import { AppHeader, type BackLinkHandle } from './components/AppHeader';
import { FlagSaveFailedToast } from './components/FlagSaveFailedToast';
import { ToastRegion } from './components/ToastRegion';
import { UnsavedChapterNotice } from './components/UnsavedChapterNotice';
import { pathFromEditor } from './components/explorer/steps';
import { AddLecture } from './pages/LectureAdd';
import { EditLecture } from './pages/LectureEdit';
import { LectureExplore } from './pages/LectureExplore';
import { LectureLearn } from './pages/LectureLearn';
import { LectureTrain } from './pages/LectureTrain';
import { LectureTrainRandomized } from './pages/LectureTrainRandomized';
import { LessonEdit } from './pages/LessonEdit';
import { Overview } from './pages/Overview';
import { trpc } from './utils/trpc';

const backToLectures: BackLinkHandle = {
  back: { link: () => ({ to: '/' }), label: 'lectureTrain.backToLectures' },
};
const backToChapter: BackLinkHandle = {
  back: {
    link: ({ id, chapterId }, { search, state }) => ({
      to: pathFromEditor(id!, chapterId!, new URLSearchParams(search)),
      state,
    }),
    label: 'lessonEdit.back',
  },
};

const router = createHashRouter(
  createRoutesFromElements(
    <Route
      element={
        <>
          <div className="flex min-h-dvh flex-col bg-background">
            <AppHeader />
            <Outlet />
          </div>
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
        handle={backToLectures}
      />
      <Route
        path="/train-random/:id/:chapterId?/:questionId?"
        element={<LectureTrainRandomized />}
        handle={backToLectures}
      />
      <Route
        path="/explore/:id/:chapterId?"
        element={<LectureExplore />}
        handle={backToLectures}
      />
      <Route
        path="/explore/:id/:chapterId/edit"
        element={<LessonEdit />}
        handle={backToChapter}
      />
      <Route
        path="/learn/:id/:chapterId?"
        element={<LectureLearn />}
        handle={backToLectures}
      />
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
        {/* As a transition, a clicked link would render later than an update of
            the old page, whose redirect would then replace the new entry. The
            training also relies on it: a second click finds the new card. */}
        <RouterProvider router={router} useTransitions={false} />
      </QueryClientProvider>
    </trpc.Provider>
  );
}
