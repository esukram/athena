import { APICallError, NoObjectGeneratedError } from 'ai';
import { z } from 'zod';

import { GenerationError } from '@athena/domain';

import { parseRetryAfter } from './retry-after.js';

/** The request never reached OpenAI, so nothing was begun or charged. */
const NOT_SENT =
  /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT)$/;
const isNotSent = ({ cause }: APICallError) =>
  cause instanceof Error &&
  'code' in cause &&
  NOT_SENT.test(String(cause.code));

/** What a failed call means for the draft it was made for. */
export function toGenerationError(cause: unknown): GenerationError {
  if (APICallError.isInstance(cause)) {
    const { statusCode } = cause;
    if (statusCode === 401 || statusCode === 403) {
      return new GenerationError('denied', undefined, { cause });
    }
    if (
      statusCode === undefined
        ? // A connection that broke later may have been charged: `failed`.
          isNotSent(cause)
        : statusCode === 429 || statusCode >= 500
    ) {
      return new GenerationError(
        'unavailable',
        parseRetryAfter(cause.responseHeaders?.['retry-after']),
        { cause },
      );
    }
    if (/safety system|moderation_blocked/.test(cause.responseBody ?? '')) {
      return new GenerationError('refused', undefined, { cause });
    }
  }
  if (
    NoObjectGeneratedError.isInstance(cause) &&
    cause.finishReason === 'content-filter'
  ) {
    return new GenerationError('refused', undefined, { cause });
  }
  return new GenerationError('failed', undefined, { cause });
}

const refusalSchema = z.object({
  error: z.object({
    moderation_details: z.object({
      /** `input`: the prompt was blocked, `output`: the finished picture. */
      moderation_stage: z.string().optional(),
      categories: z.array(z.string()).optional(),
    }),
  }),
});

/** Why the safety filter said no, if OpenAI tells. */
function refusalDetails({ responseBody }: APICallError) {
  try {
    const { error } = refusalSchema.parse(JSON.parse(responseBody ?? ''));
    return {
      stage: error.moderation_details.moderation_stage,
      categories: error.moderation_details.categories,
    };
  } catch {
    return {};
  }
}

/**
 * The part of an error that is safe to log. Provider messages can quote the key
 * or the cards, so they are left out.
 */
export function loggableCause(error: GenerationError) {
  const { cause } = error;
  return {
    reason: error.reason,
    cause: cause instanceof Error ? cause.name : undefined,
    ...(APICallError.isInstance(cause) && {
      status: cause.statusCode,
      requestId: cause.responseHeaders?.['x-request-id'],
      ...refusalDetails(cause),
    }),
  };
}
