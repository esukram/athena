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
      picture,
      error: proposal.error,
    },
    usedInChapters: picture
      ? illustrationRepository.countLessons(picture.id)
      : 0,
  };
}

/** Removes a proposal, and its picture if no author ever accepted that. */
async function dropProposal(
  deps: PictureDeps,
  chapterId: string,
): Promise<void> {
  const unwantedId = deps.unitOfWork.run(() => {
    const id =
      deps.proposalRepository.getByChapterId(chapterId)?.illustrationId;
    deps.proposalRepository.delete(chapterId);
    if (!id || deps.illustrationRepository.getById(id)?.isAccepted) return null;
    deps.illustrationRepository.delete(id);
    return id;
  });
  if (unwantedId) await deps.pictureFiles.delete(unwantedId);
}

export async function requestPicture(
  deps: PictureDeps,
  {
    chapterId,
    isNewWanted,
    now,
  }: { chapterId: string; isNewWanted: boolean; now: number },
): Promise<void> {
  if (!deps.lessonRepository.getByChapterId(chapterId)) {
    throw new LessonNotFoundError(chapterId);
  }
  await dropProposal(deps, chapterId);
  deps.proposalRepository.save(newProposal(chapterId, now, isNewWanted));
}

export const discardPicture = (
  deps: PictureDeps,
  { chapterId }: { chapterId: string },
): Promise<void> => dropProposal(deps, chapterId);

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
  await dropProposal(deps, chapterId);
  deps.lessonRepository.delete(chapterId);
}
