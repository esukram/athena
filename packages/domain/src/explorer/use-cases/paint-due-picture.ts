import { GenerationError } from '../errors.js';
import type { GenerationBudget, Illustrator } from '../ports.js';
import type { PictureProposal } from '../types.js';
import type { PictureDeps } from './pictures.js';
import type { WorkResult } from './work-result.js';

export interface PaintDuePictureDeps extends PictureDeps {
  budget: GenerationBudget;
  illustrator: Illustrator;
}

interface PaintOptions {
  now: () => number;
  newId: () => string;
  isStopped: () => boolean;
}

/**
 * Finds or paints the picture that has been due the longest, and names what can
 * be seen on it. Every step is stored at once, because a picture is paid for as
 * soon as the provider starts on it. For the same reason only the author can
 * ask for another try.
 */
export async function paintDuePicture(
  deps: PaintDuePictureDeps,
  options: PaintOptions,
): Promise<WorkResult> {
  const next = deps.proposalRepository.getNextDue(options.now());
  if (!next) return { result: 'idle' };
  if (next.isBulk || deps.budget.take('picture')) {
    return paint(deps, next, options);
  }
  // Those whose cost is confirmed go on while the others wait for tomorrow.
  const bulk = deps.proposalRepository.getNextDue(options.now(), true);
  if (!bulk) return { result: 'daily-limit' };
  return { ...(await paint(deps, bulk, options)), isLimitReached: true };
}

async function paint(
  deps: PaintDuePictureDeps,
  due: PictureProposal,
  { now, newId, isStopped }: PaintOptions,
): Promise<WorkResult> {
  const { proposalRepository, illustrationRepository, illustrator } = deps;

  /** Stores progress; false if the author has dropped or renewed the request. */
  const update = (changes: Partial<PictureProposal>): boolean =>
    deps.unitOfWork.run(() => {
      const current = proposalRepository.getByPlace(due);
      if (current?.dueAt !== due.dueAt) return false;
      proposalRepository.save({ ...current, ...changes });
      return true;
    });

  try {
    const questions = deps.questionRepository
      .getByChapterId(due.chapterId)
      .filter(({ id }) => due.questionId === null || due.questionId === id);
    let { plan } = due;
    if (!plan) {
      const library = due.isNewWanted
        ? []
        : illustrationRepository.getAccepted();
      const found = await illustrator.plan(
        questions,
        library,
        due.isBulk,
        due.blockedPrompt,
      );
      if (isStopped()) return { result: 'idle' };
      if (!found) {
        update({ dueAt: null, error: 'unsuitable' });
        return { result: 'done' };
      }
      if ('reuseId' in found) {
        update({ dueAt: null, illustrationId: found.reuseId });
        return { result: 'done' };
      }
      plan = found;
    }
    if (!update({ plan, isPainting: true })) return { result: 'done' };

    const image = await illustrator.paint(plan.prompt);
    if (isStopped()) return { result: 'idle' };
    const id = newId();
    await deps.pictureFiles.save(id, image);
    const illustration = { id, ...plan, labels: [], isAccepted: false };
    const isWanted = deps.unitOfWork.run(() => {
      illustrationRepository.save(illustration);
      if (update({ illustrationId: id })) return true;
      illustrationRepository.delete(id);
      return false;
    });
    if (!isWanted) {
      await deps.pictureFiles.delete(id);
      return { result: 'done' };
    }

    // A picture without labels is still a picture; the author can add them.
    const labels = await illustrator
      .label(questions, image, plan.alt)
      .catch(() => []);
    if (isStopped()) return { result: 'idle' };
    deps.unitOfWork.run(() => {
      if (!update({ dueAt: null, isPainting: false })) return;
      illustrationRepository.save({ ...illustration, labels });
    });
    return { result: 'done' };
  } catch (cause) {
    if (isStopped()) return { result: 'idle' };
    const error =
      cause instanceof GenerationError
        ? cause
        : new GenerationError('failed', undefined, { cause });
    if (error.reason === 'unavailable') {
      if (!due.isBulk) deps.budget.giveBack('picture');
      update({ isPainting: false, dueAt: now() });
    } else {
      update({ dueAt: null, isPainting: false, error: error.reason });
    }
    return { result: 'failed', error };
  }
}

/**
 * After a start: what was being painted when the server stopped is lost, and
 * pictures that no longer belong to anything are deleted.
 */
export async function tidyUpPictures({
  proposalRepository,
  illustrationRepository,
  pictureFiles,
}: Pick<
  PictureDeps,
  'proposalRepository' | 'illustrationRepository' | 'pictureFiles'
>): Promise<void> {
  for (const proposal of proposalRepository.getPainting()) {
    proposalRepository.save({
      ...proposal,
      dueAt: null,
      isPainting: false,
      // With an illustration, only its labels are missing.
      error: proposal.illustrationId ? null : 'interrupted',
    });
  }
  for (const id of illustrationRepository.getOrphanedIds()) {
    await pictureFiles.delete(id);
    illustrationRepository.delete(id);
  }
}
