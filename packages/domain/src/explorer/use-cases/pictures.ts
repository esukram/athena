import { QuestionNotFoundError } from '../../curriculum/errors.js';
import type { QuestionRepository } from '../../curriculum/ports.js';
import type { UnitOfWork } from '../../shared/unit-of-work.js';
import { LessonNotFoundError, PictureNotFoundError } from '../errors.js';
import { isPictureMissing } from '../missing-pictures.js';
import type {
  ExplorerLessonRepository,
  IllustrationRepository,
  PictureFiles,
  PictureProposalRepository,
} from '../ports.js';
import type {
  PictureLabel,
  PicturePlace,
  PictureProposal,
  PictureView,
  PlacePictureView,
} from '../types.js';

export interface PictureDeps {
  questionRepository: QuestionRepository;
  lessonRepository: ExplorerLessonRepository;
  illustrationRepository: IllustrationRepository;
  proposalRepository: PictureProposalRepository;
  pictureFiles: PictureFiles;
  unitOfWork: UnitOfWork;
}

export const newProposal = (
  { chapterId, questionId }: PicturePlace,
  now: number,
  {
    isNewWanted = false,
    isBulk = false,
    previous,
  }: {
    isNewWanted?: boolean;
    isBulk?: boolean;
    /** The proposal that this one replaces. */
    previous?: PictureProposal;
  } = {},
): PictureProposal => ({
  chapterId,
  questionId,
  dueAt: now,
  isNewWanted,
  isBulk,
  plan: null,
  // Without it, the same cards lead to the same picture, refused again.
  blockedPrompt:
    (previous?.error === 'refused' && previous.plan?.prompt) ||
    (previous?.blockedPrompt ?? null),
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

type ShownDeps = Pick<
  PictureDeps,
  'lessonRepository' | 'illustrationRepository'
>;

const getShownId = (
  { lessonRepository, illustrationRepository }: ShownDeps,
  { chapterId, questionId }: PicturePlace,
): string | null =>
  questionId === null
    ? (lessonRepository.getByChapterId(chapterId)?.illustrationId ?? null)
    : illustrationRepository.getIdForQuestion(questionId);

function setShownId(
  { lessonRepository, illustrationRepository }: ShownDeps,
  { chapterId, questionId }: PicturePlace,
  illustrationId: string | null,
): void {
  if (questionId !== null) {
    illustrationRepository.setForQuestion(questionId, illustrationId);
    return;
  }
  const lesson = lessonRepository.getByChapterId(chapterId);
  if (lesson) lessonRepository.save({ ...lesson, illustrationId });
}

/** A Chapter shows a picture only with a lesson, a Question always can. */
function assertPlace(
  {
    lessonRepository,
    questionRepository,
  }: Pick<PictureDeps, 'lessonRepository' | 'questionRepository'>,
  { chapterId, questionId }: PicturePlace,
): void {
  if (questionId === null) {
    if (!lessonRepository.getByChapterId(chapterId)) {
      throw new LessonNotFoundError(chapterId);
    }
  } else if (questionRepository.getById(questionId)?.chapterId !== chapterId) {
    throw new QuestionNotFoundError(questionId);
  }
}

export function getPicture(
  deps: ShownDeps & Pick<PictureDeps, 'proposalRepository'>,
  place: PicturePlace,
): PlacePictureView {
  const { illustrationRepository, proposalRepository } = deps;
  const current = viewPicture(illustrationRepository, getShownId(deps, place));
  const proposal = proposalRepository.getByPlace(place);
  if (!proposal) {
    return {
      current,
      proposal: null,
      placeCount: current ? illustrationRepository.countPlaces(current.id) : 0,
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
      isBulk: proposal.isBulk,
      picture,
      error: proposal.error,
    },
    placeCount: picture ? illustrationRepository.countPlaces(picture.id) : 0,
  };
}

/** By Question id, for the Questions that have a picture or a proposal. */
export function getQuestionPictures(
  deps: ShownDeps &
    Pick<PictureDeps, 'proposalRepository' | 'questionRepository'>,
  { chapterId }: { chapterId: string },
): Record<string, PlacePictureView> {
  return Object.fromEntries(
    deps.questionRepository
      .getByChapterId(chapterId)
      .map(({ id }): [string, PlacePictureView] => [
        id,
        getPicture(deps, { chapterId, questionId: id }),
      ])
      .filter(([, { current, proposal }]) => current || proposal),
  );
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
  place: PicturePlace,
): string | null {
  const id = proposalRepository.getByPlace(place)?.illustrationId;
  proposalRepository.delete(place);
  if (!id || illustrationRepository.getById(id)?.isAccepted) return null;
  illustrationRepository.delete(id);
  return id;
}

/**
 * Asks for a picture. Unless a new one is wanted, one that is on its way or
 * awaits the author stays: asking twice must not pay twice.
 */
export async function requestPicture(
  deps: PictureDeps,
  {
    isNewWanted,
    now,
    ...place
  }: PicturePlace & { isNewWanted: boolean; now: number },
): Promise<void> {
  const unwantedId = deps.unitOfWork.run(() => {
    assertPlace(deps, place);
    const existing = deps.proposalRepository.getByPlace(place);
    if (!isNewWanted && existing && !existing.error) return null;
    const id = dropProposal(deps, place);
    deps.proposalRepository.save(
      newProposal(place, now, { isNewWanted, previous: existing }),
    );
    return id;
  });
  if (unwantedId) await deps.pictureFiles.delete(unwantedId);
}

/**
 * Asks for a picture for each of these Questions that has none, all or nothing.
 * The author names them, so that it costs no more than they have confirmed.
 */
export function requestMissingPictures(
  deps: PictureDeps,
  {
    chapterId,
    questionIds,
    now,
  }: { chapterId: string; questionIds: string[]; now: number },
): void {
  deps.unitOfWork.run(() => {
    for (const questionId of questionIds) {
      const place = { chapterId, questionId };
      assertPlace(deps, place);
      if (!isPictureMissing(getPicture(deps, place))) continue;
      const previous = deps.proposalRepository.getByPlace(place);
      deps.proposalRepository.save(
        newProposal(place, now, { isBulk: true, previous }),
      );
    }
  });
}

export async function discardPicture(
  deps: PictureDeps,
  place: PicturePlace,
): Promise<void> {
  const unwantedId = deps.unitOfWork.run(() => dropProposal(deps, place));
  if (unwantedId) await deps.pictureFiles.delete(unwantedId);
}

/**
 * Accepts the proposed picture for this place, or corrects the current one.
 * Its description and labels belong to the picture, so they change wherever it
 * is shown.
 */
export function savePicture(
  deps: PictureDeps,
  {
    illustrationId,
    alt,
    labels,
    ...place
  }: PicturePlace & {
    illustrationId: string;
    alt: string;
    labels: PictureLabel[];
  },
): void {
  const { illustrationRepository, proposalRepository } = deps;
  deps.unitOfWork.run(() => {
    assertPlace(deps, place);
    const proposal = proposalRepository.getByPlace(place);
    const isProposed =
      proposal?.dueAt === null && proposal.illustrationId === illustrationId;
    const illustration = illustrationRepository.getById(illustrationId);
    if (
      !illustration ||
      (!isProposed && getShownId(deps, place) !== illustrationId)
    ) {
      throw new PictureNotFoundError(illustrationId);
    }
    illustrationRepository.save({
      ...illustration,
      alt,
      labels,
      isAccepted: true,
    });
    setShownId(deps, place, illustrationId);
    if (isProposed) proposalRepository.delete(place);
  });
}

/** Takes the picture off this place. Others may still show it. */
export function removePicture(deps: ShownDeps, place: PicturePlace): void {
  setShownId(deps, place, null);
}

/**
 * Without its lesson, a Chapter has no place for a picture either. The pictures
 * of its Questions stay.
 */
export async function deleteLesson(
  deps: PictureDeps,
  { chapterId }: { chapterId: string },
): Promise<void> {
  const unwantedId = deps.unitOfWork.run(() => {
    deps.lessonRepository.delete(chapterId);
    return dropProposal(deps, { chapterId, questionId: null });
  });
  if (unwantedId) await deps.pictureFiles.delete(unwantedId);
}
