import { APICallError, NoObjectGeneratedError } from 'ai';

import { GenerationError } from '@athena/domain';

function retryAfterMs(error: APICallError): number | undefined {
  const seconds = Number(error.responseHeaders?.['retry-after'] ?? NaN);
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

/** What a failed call means for the draft it was made for. */
export function toGenerationError(cause: unknown): GenerationError {
  if (APICallError.isInstance(cause)) {
    const { statusCode } = cause;
    if (statusCode === 401 || statusCode === 403) {
      return new GenerationError('denied', undefined, { cause });
    }
    // Without a status the request never got an answer.
    if (statusCode === undefined || statusCode === 429 || statusCode >= 500) {
      return new GenerationError('unavailable', retryAfterMs(cause), { cause });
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
