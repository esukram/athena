import { z } from 'zod';

import {
  createChapter,
  deleteChapter,
  moveChapter,
  reorderChapter,
  updateChapter,
} from '@athena/domain';

import { publicProcedure, router } from '../trpc.js';
import { orderedWriteProcedure } from '../write-order.js';
import { newQuestionInput } from './questions.js';

export const chaptersRouter = router({
  getChapters: publicProcedure
    .input(z.object({ lectureId: z.string() }))
    .query(({ ctx, input }) => {
      return ctx.chapterRepository.getByLectureId(input.lectureId);
    }),
  getChapter: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) => {
      // `undefined` has no JSON form.
      return ctx.chapterRepository.getById(input.id) ?? null;
    }),
  getDistinctAssociations: publicProcedure.query(({ ctx }) => {
    return ctx.chapterSearchQuery.getDistinctAssociations();
  }),
  searchChapters: publicProcedure
    .input(z.object({ query: z.string().max(200) }))
    .query(({ ctx, input }) => {
      return ctx.chapterSearchQuery.search(input.query);
    }),
  createChapter: orderedWriteProcedure
    .input(
      z.object({
        id: z.uuid().optional(),
        lectureId: z.string(),
        association: z.string().default(''),
        questions: z.array(newQuestionInput).default([]),
      }),
    )
    .mutation(({ ctx, input: { writeOrder, questions, ...chapter } }) => {
      return createChapter(ctx, {
        ...chapter,
        questions: questions.map((q) => ({ ...q, isAnnotated: false })),
      });
    }),
  updateChapter: orderedWriteProcedure
    .input(
      z.object({
        id: z.string(),
        association: z.string().optional(),
        /** The Tags that may be replaced. Any other one stays. */
        replaces: z.array(z.string()).optional(),
        order: z.number().int().min(0).optional(),
      }),
    )
    .mutation(({ ctx, input: { writeOrder, ...changes } }) => {
      return updateChapter(ctx, changes);
    }),
  deleteChapter: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) => {
      return deleteChapter(
        {
          chapterRepository: ctx.chapterRepository,
          unitOfWork: ctx.unitOfWork,
        },
        input,
      );
    }),
  moveChapter: publicProcedure
    .input(
      z.object({
        chapterId: z.string(),
        targetLectureId: z.string(),
      }),
    )
    .mutation(({ ctx, input }) => {
      return moveChapter(
        {
          chapterRepository: ctx.chapterRepository,
          unitOfWork: ctx.unitOfWork,
        },
        input,
      );
    }),
  reorderChapter: publicProcedure
    .input(
      z.object({
        chapterId: z.string(),
        lectureId: z.string(),
        newOrder: z.number().int().min(0),
      }),
    )
    .mutation(({ ctx, input }) => {
      return reorderChapter(
        {
          chapterRepository: ctx.chapterRepository,
          unitOfWork: ctx.unitOfWork,
        },
        input,
      );
    }),
});
