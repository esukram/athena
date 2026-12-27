import type { FastifyBaseLogger } from 'fastify';

import {
  type ExplorerWorker,
  type PauseReason,
  type WriteDueDraftDeps,
  writeDueDraft,
} from '@athena/domain';

import { type OpenAiAccess, retryDelayMs } from './openai-access.js';
import { loggableCause } from './openai-errors.js';

const LOOK_EVERY_MS = 60_000;

/**
 * Works off due drafts, one paid call at a time. What is due lives in the
 * database, so a restart loses nothing.
 */
export function createExplorerWorker(
  access: Pick<OpenAiAccess, 'status' | 'recheck'>,
  log: Pick<FastifyBaseLogger, 'warn' | 'error'>,
  deps: WriteDueDraftDeps,
  stopped: AbortSignal,
): ExplorerWorker & { start(): void } {
  let isRunning = false;
  let pause: PauseReason | null = null;
  let waitUntil = 0;
  let unavailableCount = 0;

  const workOff = async (): Promise<void> => {
    while (
      !stopped.aborted &&
      access.status() === 'ready' &&
      Date.now() >= waitUntil
    ) {
      const step = await writeDueDraft(deps, {
        now: Date.now,
        isStopped: () => stopped.aborted,
      });
      pause = step.result === 'daily-limit' ? 'daily-limit' : null;
      if (step.result === 'done') unavailableCount = 0;
      if (step.result === 'idle' || step.result === 'daily-limit') return;

      if (step.result === 'failed') {
        log.warn(loggableCause(step.error), 'Explorer draft failed');
        if (step.error.reason === 'unavailable') {
          pause = 'provider';
          const delay = Math.max(
            retryDelayMs(unavailableCount++),
            step.error.retryAfterMs ?? 0,
          );
          waitUntil = Date.now() + delay;
        }
        // The key may have been revoked, or OpenAI may be down altogether.
        if (['denied', 'unavailable'].includes(step.error.reason)) {
          await access.recheck();
        }
      }
    }
  };

  const wake = () => {
    if (isRunning) return;
    isRunning = true;
    workOff()
      .catch((err: unknown) => log.error({ err }, 'Explorer worker failed'))
      .finally(() => {
        isRunning = false;
      });
  };

  return {
    wake,
    pauseReason: () => (access.status() === 'paused' ? 'provider' : pause),
    start: () => {
      if (stopped.aborted) return;
      const timer = setInterval(wake, LOOK_EVERY_MS);
      stopped.addEventListener('abort', () => clearInterval(timer));
      wake();
    },
  };
}
