import type { UnitOfWork } from '../../shared/unit-of-work.js';
import { LessonNotFoundError, PictureNotFoundError } from '../errors.js';
import type {
  ExplorerLessonRepository,
  IllustrationRepository,
  PictureFiles,
  PictureProposalRepository,
} from '../ports.js';
import type {
  ChapterPictureView,
  PictureLabel,
  PictureProposal,
  PictureView,
} from '../types.js';

export interface PictureDeps {
  lessonRepository: ExplorerLessonRepository;
  illustrationRepository: IllustrationRepository;
  proposalRepository: PictureProposalRepository;
  pictureFiles: PictureFiles;
  unitOfWork: UnitOfWork;
}

export const newProposal = (
  chapterId: string,
  now: number,
  isNewWanted = false,
): PictureProposal => ({
  chapterId,
  dueAt: now,
  isNewWanted,
  plan: null,
  isPainting: false,
  illustrationId: null,
  error: null,
});

export function viewPicture(
  repository: IllustrationRepository,
  id: string | null,
): PictureView | null {
  const found = id ? repository.getById(id) : undefined;
  return found ? { id: found.id, alt: found.alt, labels: found.labels } : null;
}

export function getChapterPicture(
  {
    lessonRepository,
    illustrationRepository,
    proposalRepository,
  }: Omit<PictureDeps, 'pictureFiles' | 'unitOfWork'>,
  { chapterId }: { chapterId: string },
): ChapterPictureView {
  const current = viewPicture(
    illustrationRepository,
    lessonRepository.getByChapterId(chapterId)?.illustrationId ?? null,
  );
  const proposal = proposalRepository.getByChapterId(chapterId);
  if (!proposal) {
    return {
      current,
      proposal: null,
      usedInChapters: current
        ? illustrationRepository.countLessons(current.id)
        : 0,
    };
  }
  const isDone = proposal.dueAt === null;
  const picture = isDone
    ? viewPicture(illustrationRepository, proposal.illustrationId)
    : null;
  return {
    current,
    proposal: {
      state: !isDone ? 'waiting' : picture ? 'ready' : 'failed',
      isNewWanted: proposal.isNewWanted,
      picture,
      error: proposal.error,
    },
    usedInChapters: picture
      ? illustrationRepository.countLessons(picture.id)
      : 0,
  };
}

/**
 * Removes a proposal, and its picture if no author ever accepted that. Returns
 * the id of a picture whose file is to be deleted once the change is stored.
 */
function dropProposal(
  {
    proposalRepository,
    illustrationRepository,
  }: Pick<PictureDeps, 'proposalRepository' | 'illustrationRepository'>,
  chapterId: string,
): string | null {
  const id = proposalRepository.getByChapterId(chapterId)?.illustrationId;
  proposalRepository.delete(chapterId);
  if (!id || illustrationRepository.getById(id)?.isAccepted) return null;
  illustrationRepository.delete(id);
  return id;
}

export async function requestPicture(
  deps: PictureDeps,
  {
    chapterId,
    isNewWanted,
    now,
  }: { chapterId: string; isNewWanted: boolean; now: number },
): Promise<void> {
  const unwantedId = deps.unitOfWork.run(() => {
    if (!deps.lessonRepository.getByChapterId(chapterId)) {
      throw new LessonNotFoundError(chapterId);
    }
    const id = dropProposal(deps, chapterId);
    deps.proposalRepository.save(newProposal(chapterId, now, isNewWanted));
    return id;
  });
  if (unwantedId) await deps.pictureFiles.delete(unwantedId);
}

export async function discardPicture(
  deps: PictureDeps,
  { chapterId }: { chapterId: string },
): Promise<void> {
  const unwantedId = deps.unitOfWork.run(() => dropProposal(deps, chapterId));
  if (unwantedId) await deps.pictureFiles.delete(unwantedId);
}

/**
 * Accepts the proposed picture for this Chapter, or corrects the current one.
 * Its description and labels belong to the picture, so they change wherever it
 * is shown.
 */
export function savePicture(
  {
    lessonRepository,
    illustrationRepository,
    proposalRepository,
    unitOfWork,
  }: PictureDeps,
  {
    chapterId,
    illustrationId,
    alt,
    labels,
  }: {
    chapterId: string;
    illustrationId: string;
    alt: string;
    labels: PictureLabel[];
  },
): void {
  unitOfWork.run(() => {
    const lesson = lessonRepository.getByChapterId(chapterId);
    if (!lesson) throw new LessonNotFoundError(chapterId);
    const proposal = proposalRepository.getByChapterId(chapterId);
    const isProposed =
      proposal?.dueAt === null && proposal.illustrationId === illustrationId;
    const illustration = illustrationRepository.getById(illustrationId);
    if (
      !illustration ||
      (!isProposed && lesson.illustrationId !== illustrationId)
    ) {
      throw new PictureNotFoundError(illustrationId);
    }
    illustrationRepository.save({
      ...illustration,
      alt,
      labels,
      isAccepted: true,
    });
    lessonRepository.save({ ...lesson, illustrationId });
    if (isProposed) proposalRepository.delete(chapterId);
  });
}

/** Takes the picture off this Chapter. Others may still show it. */
export function removePicture(
  { lessonRepository }: Pick<PictureDeps, 'lessonRepository'>,
  { chapterId }: { chapterId: string },
): void {
  const lesson = lessonRepository.getByChapterId(chapterId);
  if (lesson) lessonRepository.save({ ...lesson, illustrationId: null });
}

/** Without its lesson, a Chapter has no place for a picture either. */
export async function deleteLesson(
  deps: PictureDeps,
  { chapterId }: { chapterId: string },
): Promise<void> {
  const unwantedId = deps.unitOfWork.run(() => {
    deps.lessonRepository.delete(chapterId);
    return dropProposal(deps, chapterId);
  });
  if (unwantedId) await deps.pictureFiles.delete(unwantedId);
}
