import { z } from 'zod';

import { TRPCError } from '@trpc/server';

import { publicProcedure } from './trpc.js';

/**
 * The highest attempt of each writer that had to retry. In memory is enough: a
 * restart of the server also ends the connections of the requests to refuse.
 */
const latestAttempts = new Map<string, number>();

/**
 * A write that its writer can retry after a request without an answer. That
 * request can still arrive later, even if the browser has aborted it. It must
 * not undo what a newer attempt has written, so it is refused.
 */
export const orderedWriteProcedure = publicProcedure
  .input(
    z.object({
      writeOrder: z
        .object({ writer: z.uuid(), attempt: z.number().int().min(0) })
        .optional(),
    }),
  )
  .use(({ input: { writeOrder }, next }) => {
    if (writeOrder) {
      const { writer, attempt } = writeOrder;
      const latest = latestAttempts.get(writer) ?? 0;
      if (attempt < latest) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'A newer attempt has replaced this write',
        });
      }
      if (attempt > latest) latestAttempts.set(writer, attempt);
    }
    return next();
  });
