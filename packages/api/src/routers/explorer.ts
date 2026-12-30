import { z } from 'zod';

import { TRPCError } from '@trpc/server';

import {
  deleteLesson,
  discardPicture,
  getDraft,
  getLesson,
  getPicture,
  getQuestionPictures,
  getReviewList,
  removePicture,
  requestDraft,
  requestMissingPictures,
  requestPicture,
  saveLesson,
  savePicture,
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
/** Without a question, the picture is for the chapter. */
const pictureInput = chapterInput.extend({
  questionId: z.string().nullable().default(null),
});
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
    .mutation(({ ctx, input }) => {
      saveLesson(ctx, { ...input, now: Date.now() });
      ctx.explorerWorker.wake();
    }),
  getDraft: explorerProcedure.input(chapterInput).query(({ ctx, input }) => ({
    draft: getDraft(ctx, { ...input, now: Date.now() }),
    pauseReason: ctx.explorerWorker.pauseReason('text'),
  })),
  getReviewList: explorerProcedure
    .input(lectureInput)
    .query(({ ctx, input }) => getReviewList(ctx, input)),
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
    .mutation(({ ctx, input }) => deleteLesson(ctx, input)),
  getPicture: explorerProcedure.input(chapterInput).query(({ ctx, input }) => ({
    ...getPicture(ctx, { ...input, questionId: null }),
    pauseReason: ctx.explorerWorker.pauseReason('picture'),
  })),
  getQuestionPictures: explorerProcedure
    .input(chapterInput)
    .query(({ ctx, input }) => ({
      pictures: getQuestionPictures(ctx, input),
      pauseReason: ctx.explorerWorker.pauseReason('picture'),
    })),
  requestPicture: explorerProcedure
    .input(pictureInput.extend({ isNewWanted: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await requestPicture(ctx, { ...input, now: Date.now() });
      ctx.explorerWorker.wake();
    }),
  requestMissingPictures: explorerProcedure
    .input(chapterInput.extend({ questionIds: z.array(z.string()) }))
    .mutation(({ ctx, input }) => {
      requestMissingPictures(ctx, { ...input, now: Date.now() });
      ctx.explorerWorker.wake();
    }),
  discardPicture: explorerProcedure
    .input(pictureInput)
    .mutation(({ ctx, input }) => discardPicture(ctx, input)),
  savePicture: explorerProcedure
    .input(
      pictureInput.extend({
        illustrationId: z.string(),
        alt: z.string().trim().min(1).max(300),
        labels: z
          .array(
            z.object({
              x: z.number().min(0).max(100),
              y: z.number().min(0).max(100),
              name: z.string().trim().min(1).max(40),
              text: z.string().trim().max(300),
            }),
          )
          .max(8),
      }),
    )
    .mutation(({ ctx, input }) => savePicture(ctx, input)),
  removePicture: explorerProcedure
    .input(pictureInput)
    .mutation(({ ctx, input }) => removePicture(ctx, input)),
});
