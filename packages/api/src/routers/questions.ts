import { z } from 'zod';

import { createQuestion, deleteQuestion, updateQuestion } from '@athena/domain';

import { publicProcedure, router } from '../trpc.js';
import { orderedWriteProcedure } from '../write-order.js';

/** A Question to create, without its Chapter. */
export const newQuestionInput = z.object({
  id: z.uuid().optional(),
  question: z.string().min(1),
  answer: z.string().default(''),
  order: z.number().int().min(0),
});

/** The texts that a write may replace. Any other one stays. */
const replacesInput = z
  .array(z.object({ question: z.string(), answer: z.string() }))
  .optional();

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
  getAnnotatedQuestionsByLecture: publicProcedure
    .input(z.object({ lectureId: z.string() }))
    .query(({ ctx, input }) => {
      return ctx.questionStatsQuery.getAnnotatedByLectureId(input.lectureId);
    }),
  createQuestion: orderedWriteProcedure
    .input(newQuestionInput.extend({ chapterId: z.string() }))
    .mutation(({ ctx, input: { writeOrder, ...question } }) => {
      return createQuestion(ctx, { ...question, isAnnotated: false });
    }),
  updateQuestion: orderedWriteProcedure
    .input(
      z.object({
        id: z.string(),
        question: z.string().min(1).optional(),
        answer: z.string().optional(),
        order: z.number().int().min(0).optional(),
        isAnnotated: z.boolean().optional(),
        replaces: replacesInput,
      }),
    )
    .mutation(({ ctx, input: { writeOrder, ...changes } }) => {
      return updateQuestion(ctx, changes);
    }),
  deleteQuestion: orderedWriteProcedure
    .input(z.object({ id: z.string(), replaces: replacesInput }))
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
