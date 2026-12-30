import type { Question } from '../curriculum/types.js';
import type {
  DraftedText,
  ExplorerLesson,
  Illustration,
  LessonDraft,
  PaidWork,
  PictureLabel,
  PicturePlace,
  PicturePlan,
  PictureProposal,
} from './types.js';

export interface ExplorerLessonRepository {
  getByChapterId: (chapterId: string) => ExplorerLesson | undefined;
  /** Titles by Chapter id, for the Chapters of a Lecture that have a lesson. */
  getTitlesByLectureId: (lectureId: string) => Record<string, string>;
  save: (lesson: ExplorerLesson) => void;
  delete: (chapterId: string) => boolean;
}

export interface LessonDraftRepository {
  getByChapterId: (chapterId: string) => LessonDraft | undefined;
  getByLectureId: (lectureId: string) => LessonDraft[];
  /** The draft that has been due the longest at `now`. */
  getNextDue: (now: number) => LessonDraft | undefined;
  save: (draft: LessonDraft) => void;
  delete: (chapterId: string) => boolean;
}

/** Counts paid work per day, so that a mistake cannot become expensive. */
export interface GenerationBudget {
  /** Takes one piece of work from today's budget; false if it is used up. */
  take: (kind: PaidWork) => boolean;
  /** Gives it back if the provider turned it down without charging it. */
  giveBack: (kind: PaidWork) => void;
}

/** Writes a draft from the Questions alone. Throws `GenerationError`. */
export interface LessonDrafter {
  draft: (questions: readonly Question[]) => Promise<DraftedText>;
}

export interface IllustrationRepository {
  getById: (id: string) => Illustration | undefined;
  /** The pictures that may be proposed for further places. */
  getAccepted: () => Illustration[];
  /** Pictures nobody accepted whose proposal has gone, e.g. with its Chapter. */
  getOrphanedIds: () => string[];
  /** How many Chapters and Questions show it. */
  countPlaces: (id: string) => number;
  getIdForQuestion: (questionId: string) => string | null;
  setForQuestion: (questionId: string, id: string | null) => void;
  save: (illustration: Illustration) => void;
  delete: (id: string) => boolean;
}

export interface PictureProposalRepository {
  getByPlace: (place: PicturePlace) => PictureProposal | undefined;
  getByLectureId: (lectureId: string) => PictureProposal[];
  /** The one due the longest at `now`, if wanted among the bulk ones only. */
  getNextDue: (
    now: number,
    isBulkOnly?: boolean,
  ) => PictureProposal | undefined;
  getPainting: () => PictureProposal[];
  save: (proposal: PictureProposal) => void;
  delete: (place: PicturePlace) => boolean;
}

/** The image files of the illustrations, stored on the instance. */
export interface PictureFiles {
  save: (illustrationId: string, image: Uint8Array) => Promise<void>;
  delete: (illustrationId: string) => Promise<void>;
}

/** All methods throw `GenerationError`. */
export interface Illustrator {
  /**
   * Picks a fitting picture from the library, or describes a new one. With
   * `canDecline`, null if the Questions have nothing to show in a picture.
   * `blockedPrompt` is a description that was refused: it avoids what it shows.
   */
  plan: (
    questions: readonly Question[],
    library: readonly Illustration[],
    canDecline: boolean,
    blockedPrompt: string | null,
  ) => Promise<{ reuseId: string } | PicturePlan | null>;
  /** Paints one object on a transparent background. */
  paint: (prompt: string) => Promise<Uint8Array>;
  /**
   * Names what can be seen on the finished picture. `alt` says what it shows:
   * by its looks alone, a tumour can pass for healthy tissue.
   */
  label: (
    questions: readonly Question[],
    image: Uint8Array,
    alt: string,
  ) => Promise<PictureLabel[]>;
}
