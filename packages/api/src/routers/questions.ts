import { z } from 'zod';

import { createQuestion, deleteQuestion, updateQuestion } from '@athena/domain';

import { publicProcedure, router } from '../trpc.js';

export const questionsRouter = router({
  getQuestions: publicProcedure
    .input(z.object({ chapterId: z.string() }))
    .query(({ ctx, input }) => {
      return ctx.questionRepository.getByChapterId(input.chapterId);
    }),
  getFirstQuestion: publicProcedure
    .input(z.object({ chapterId: z.string() }))
    .query(({ ctx, input }) => {
      return ctx.questionRepository.getFirstByChapterId(input.chapterId);
    }),
  getFirstQuestionsByLecture: publicProcedure
    .input(z.object({ lectureId: z.string() }))
    .query(({ ctx, input }) => {
      return ctx.questionStatsQuery.getFirstByLectureId(input.lectureId);
    }),
  getAnnotatedChapterIdsByLecture: publicProcedure
    .input(z.object({ lectureId: z.string() }))
    .query(({ ctx, input }) => {
      return ctx.questionStatsQuery.getAnnotatedChapterIdsByLecture(
        input.lectureId,
      );
    }),
  createQuestion: publicProcedure
    .input(
      z.object({
        chapterId: z.string(),
        question: z.string().min(1),
        answer: z.string().default(''),
        order: z.number().int().min(0),
      }),
    )
    .mutation(({ ctx, input }) => {
      return createQuestion(ctx, { ...input, isAnnotated: false });
    }),
  updateQuestion: publicProcedure
    .input(
      z.object({
        id: z.string(),
        question: z.string().min(1).optional(),
        answer: z.string().optional(),
        order: z.number().int().min(0).optional(),
        isAnnotated: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      return updateQuestion(ctx, input);
    }),
  deleteQuestion: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) => {
      return deleteQuestion(ctx, input);
    }),
  getQuestionCountsByLecture: publicProcedure
    .input(z.object({ lectureId: z.string() }))
    .query(({ ctx, input }) => {
      return ctx.questionStatsQuery.getQuestionCountsByLecture(input.lectureId);
    }),
  getQuestionCountsPerChapter: publicProcedure
    .input(z.object({ lectureId: z.string() }))
    .query(({ ctx, input }) => {
      return ctx.questionStatsQuery.getQuestionCountsPerChapter(
        input.lectureId,
      );
    }),
});
