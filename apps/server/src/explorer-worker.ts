import type { FastifyBaseLogger } from 'fastify';
import { randomUUID } from 'node:crypto';

import {
  type ExplorerWorker,
  type PaidWork,
  type PaintDuePictureDeps,
  type PauseReason,
  type WriteDueDraftDeps,
  paintDuePicture,
  tidyUpPictures,
  writeDueDraft,
} from '@athena/domain';

import { type OpenAiAccess, retryDelayMs } from './openai-access.js';
import { loggableCause } from './openai-errors.js';

const LOOK_EVERY_MS = 60_000;

/**
 * Works off due drafts and pictures, one paid call at a time. What is due lives in the
 * database, so a restart loses nothing.
 */
export function createExplorerWorker(
  access: Pick<OpenAiAccess, 'status' | 'recheck'>,
  log: Pick<FastifyBaseLogger, 'warn' | 'error'>,
  deps: WriteDueDraftDeps & PaintDuePictureDeps,
  stopped: AbortSignal,
): ExplorerWorker & { start(): void } {
  let isRunning = false;
  const pause: Record<PaidWork, PauseReason | null> = {
    text: null,
    picture: null,
  };
  const waitUntil: Record<PaidWork, number> = { text: 0, picture: 0 };
  const unavailableCount: Record<PaidWork, number> = { text: 0, picture: 0 };

  const isStopped = () => stopped.aborted;
  const steps = {
    text: () => writeDueDraft(deps, { now: Date.now, isStopped }),
    picture: () =>
      paintDuePicture(deps, { now: Date.now, newId: randomUUID, isStopped }),
  };

  /** Does one piece of work. False if there is nothing (left) to do. */
  const doNext = async (kind: PaidWork): Promise<boolean> => {
    const step = await steps[kind]();
    pause[kind] =
      step.result === 'daily-limit' || step.isLimitReached
        ? 'daily-limit'
        : null;
    if (step.result === 'done') unavailableCount[kind] = 0;
    if (step.result !== 'failed') return step.result === 'done';

    log.warn({ kind, ...loggableCause(step.error) }, 'Explorer AI work failed');
    if (step.error.reason === 'unavailable') {
      pause[kind] = 'provider';
      const delay = Math.max(
        retryDelayMs(unavailableCount[kind]++),
        step.error.retryAfterMs ?? 0,
      );
      waitUntil[kind] = Date.now() + delay;
    }
    // The key may have been revoked, or OpenAI may be down altogether.
    if (['denied', 'unavailable'].includes(step.error.reason)) {
      await access.recheck();
    }
    return true;
  };

  const canDo = (kind: PaidWork) =>
    !isStopped() &&
    access.status() === 'ready' &&
    Date.now() >= waitUntil[kind];

  const workOff = async (): Promise<void> => {
    // Texts first: they are quick, and a picture needs an accepted one.
    while (
      (canDo('text') && (await doNext('text'))) ||
      (canDo('picture') && (await doNext('picture')))
    );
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
    pauseReason: (kind) =>
      access.status() === 'paused' ? 'provider' : pause[kind],
    start: () => {
      if (isStopped()) return;
      tidyUpPictures(deps).catch((err: unknown) =>
        log.error({ err }, 'Tidying up Explorer pictures failed'),
      );
      const timer = setInterval(wake, LOOK_EVERY_MS);
      stopped.addEventListener('abort', () => clearInterval(timer));
      wake();
    },
  };
}
