import type { FastifyBaseLogger } from 'fastify';
import fs from 'node:fs';

import type { ExplorerAccess, ExplorerStatus } from '@athena/domain';

export const TEXT_MODEL = 'gpt-6.3-astra';
export const IMAGE_MODEL = 'gpt-image-2.6-sunburst';

const LOOKUP_TIMEOUT_MS = 5_000;
const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 15 * 60_000;

type Log = Pick<FastifyBaseLogger, 'info' | 'warn'>;

type Lookup =
  | { result: 'ok' }
  /** The provider answered and said no. Trying again will not change that. */
  | { result: 'rejected'; model: string; status: number; reason?: string }
  | {
      result: 'unreachable';
      model: string;
      status?: number;
      reason?: string;
      retryAfterMs?: number;
    };

function readApiKey(log: Log): string | undefined {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (key) return key;

  const file = process.env.OPENAI_API_KEY_FILE;
  if (!file) return undefined;
  try {
    return fs.readFileSync(file, 'utf8').trim() || undefined;
  } catch (err) {
    log.warn({ err }, 'Failed to read OPENAI_API_KEY_FILE');
    return undefined;
  }
}

/**
 * The cause in a form that is safe to log. OpenAI's messages can quote parts of
 * the key, so only the error code and the names of missing scopes are used.
 */
async function safeReason(response: Response): Promise<string | undefined> {
  const body = (await response.json().catch(() => undefined)) as
    { error?: string | { message?: string; code?: string | null } } | undefined;
  const error = body?.error;
  const message = typeof error === 'string' ? error : error?.message;
  const scopes = /Missing scopes: ([\w.]+(?:, [\w.]+)*)/.exec(message ?? '');
  if (scopes) return `missing permission ${scopes[1].replace(/\.$/, '')}`;
  return (typeof error === 'object' && error?.code) || undefined;
}

function retryAfterMs(response: Response): number | undefined {
  const seconds = Number(response.headers.get('retry-after') ?? NaN);
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

/** Looks a model up. This checks the key and costs nothing. */
async function lookUp(
  model: string,
  apiKey: string,
  stopped: AbortSignal,
): Promise<Lookup> {
  try {
    const response = await fetch(`https://api.openai.com/v1/models/${model}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.any([
        stopped,
        AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      ]),
    });
    if (response.ok) return { result: 'ok' };

    const { status } = response;
    const reason = await safeReason(response);
    return [401, 403, 404].includes(status)
      ? { result: 'rejected', model, status, reason }
      : {
          result: 'unreachable',
          model,
          status,
          reason,
          retryAfterMs: retryAfterMs(response),
        };
  } catch (err) {
    const reason = err instanceof Error ? err.name : undefined;
    return { result: 'unreachable', model, reason };
  }
}

/** Doubles from 30 seconds to 15 minutes, with up to half of it random. */
export function retryDelayMs(attempt: number, random = Math.random): number {
  const delay = Math.min(FIRST_RETRY_MS * 2 ** attempt, MAX_RETRY_MS);
  return delay / 2 + (delay / 2) * random();
}

/**
 * Decides from the OpenAI API key whether Explorer is offered. `start` checks
 * the key and repeats the check while OpenAI cannot be reached. Until the first
 * answer Explorer is off, so that a rejected key never shows it.
 */
export function createOpenAiAccess(
  log: Log,
): ExplorerAccess & { start(): Promise<void>; stop(): void } {
  const stopped = new AbortController();
  let status: ExplorerStatus = 'off';
  let attempt = 0;
  let timer: NodeJS.Timeout | undefined;

  const check = async (key: string): Promise<void> => {
    const lookups = await Promise.all(
      [TEXT_MODEL, IMAGE_MODEL].map((m) => lookUp(m, key, stopped.signal)),
    );
    if (stopped.signal.aborted) return;

    const rejected = lookups.find((l) => l.result === 'rejected');
    if (rejected) {
      status = 'off';
      log.warn(rejected, 'Explorer is off: OpenAI rejected the API key');
      return;
    }

    const unreachable = lookups.filter((l) => l.result === 'unreachable');
    if (unreachable.length > 0) {
      status = 'paused';
      const delay = Math.max(
        retryDelayMs(attempt++),
        ...unreachable.map((l) => l.retryAfterMs ?? 0),
      );
      log.warn(
        { ...unreachable[0], retryInSeconds: Math.round(delay / 1000) },
        'Explorer is on, but its AI is paused: the OpenAI API key could not be checked',
      );
      timer = setTimeout(() => void check(key), delay);
      return;
    }

    status = 'ready';
    log.info(
      { textModel: TEXT_MODEL, imageModel: IMAGE_MODEL },
      'Explorer is on: the OpenAI API key is valid',
    );
  };

  return {
    status: () => status,
    start: async () => {
      const apiKey = readApiKey(log);
      if (!apiKey) {
        log.info(
          'Explorer is off: no OpenAI API key. Set OPENAI_API_KEY or OPENAI_API_KEY_FILE to use it.',
        );
        return;
      }
      await check(apiKey);
    },
    stop: () => {
      clearTimeout(timer);
      stopped.abort();
    },
  };
}
