import { z } from 'zod';

import { TRPCError } from '@trpc/server';

import {
  getDraft,
  getLesson,
  listDrafts,
  requestDraft,
  saveLesson,
} from '@athena/domain';

import { publicProcedure, router } from '../trpc.js';

/** Everything but the status: without a valid key Explorer does not exist. */
const explorerProcedure = publicProcedure.use(({ ctx, next }) => {
  const status = ctx.explorerAccess.status();
  if (status === 'off' || status === 'checking') {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'Explorer is not available',
    });
  }
  return next();
});

const chapterInput = z.object({ chapterId: z.string() });
const lectureInput = z.object({ lectureId: z.string() });

export const explorerRouter = router({
  getStatus: publicProcedure.query(({ ctx }) => ctx.explorerAccess.status()),
  getLesson: explorerProcedure
    .input(chapterInput)
    .query(({ ctx, input }) => getLesson(ctx, input)),
  getLessonTitles: explorerProcedure
    .input(lectureInput)
    .query(({ ctx, input }) =>
      ctx.lessonRepository.getTitlesByLectureId(input.lectureId),
    ),
  saveLesson: explorerProcedure
    .input(
      z.object({
        chapterId: z.string(),
        title: z.string().trim().min(1).max(80),
        intro: z.string().trim().min(1).max(600),
        sourceText: z.string(),
      }),
    )
    .mutation(({ ctx, input }) => saveLesson(ctx, input)),
  getDraft: explorerProcedure.input(chapterInput).query(({ ctx, input }) => ({
    draft: getDraft(ctx, { ...input, now: Date.now() }),
    pauseReason: ctx.explorerWorker.pauseReason(),
  })),
  listDrafts: explorerProcedure
    .input(lectureInput)
    .query(({ ctx, input }) => listDrafts(ctx, { ...input, now: Date.now() })),
  requestDraft: explorerProcedure
    .input(chapterInput)
    .mutation(({ ctx, input }) => {
      requestDraft(ctx, { ...input, now: Date.now() });
      ctx.explorerWorker.wake();
    }),
  discardDraft: explorerProcedure
    .input(chapterInput)
    .mutation(({ ctx, input }) => ctx.draftRepository.delete(input.chapterId)),
  deleteLesson: explorerProcedure
    .input(chapterInput)
    .mutation(({ ctx, input }) => ctx.lessonRepository.delete(input.chapterId)),
});
