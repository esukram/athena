import { APICallError, NoObjectGeneratedError } from 'ai';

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

/**
 * The part of an error that is safe to log. Provider messages can quote the key
 * or the cards, so they are left out.
 */
export function loggableCause(error: GenerationError) {
  const { cause } = error;
  return {
    reason: error.reason,
    cause: cause instanceof Error ? cause.name : undefined,
    status: APICallError.isInstance(cause) ? cause.statusCode : undefined,
  };
}
