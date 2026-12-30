/**
 * Explorer bounded context — the guided way through one Chapter: discover it,
 * read the exam content, recall it. The exam content always comes live from the
 * Questions; Explorer only adds to it.
 */

/**
 * - `checking`: the app has just started, the answer follows within seconds.
 * - `off`: no API key, or the provider rejected it. Explorer does not exist for
 *   the user.
 * - `paused`: the key could not be checked right now. Explorer works, AI waits.
 * - `ready`: the key is valid.
 */
export type ExplorerStatus = 'checking' | 'off' | 'paused' | 'ready';

/** Access to the AI provider, which decides whether Explorer is offered. */
export interface ExplorerAccess {
  status(): ExplorerStatus;
}

/** What an author accepted as the way into one Chapter. */
export interface ExplorerLesson {
  chapterId: string;
  title: string;
  intro: string;
  /** The exam content the intro was accepted for, see `sourceTextOf`. */
  sourceText: string;
  illustrationId: string | null;
}

export interface ExplorerLessonView {
  title: string;
  intro: string;
  /** The Questions changed since. Learners must not see the intro. */
  isStale: boolean;
  picture: PictureView | null;
}

/** One sentence of a drafted intro and the words on the cards it rests on. */
export interface DraftSentence {
  text: string;
  /**
   * Verbatim from the cards, or null if no such passage was found. Missing for
   * an imported intro, which names no sources.
   */
  quote?: string | null;
}

/** What the AI proposes. Learners never see it before an author accepts it. */
export interface DraftedText {
  title: string;
  sentences: DraftSentence[];
}

/**
 * The draft of one Chapter. It is due at `dueAt` until the worker has written
 * or given up on it; then `dueAt` is null and `text` or `error` is set.
 */
export interface LessonDraft {
  chapterId: string;
  dueAt: number | null;
  /** The author asked for it, so write it even if the lesson is up to date. */
  isRequested: boolean;
  attempts: number;
  text: DraftedText | null;
  /** The exam content the text was written from, see `sourceTextOf`. */
  sourceText: string | null;
  error: GenerationFailure | null;
}

/**
 * Why the AI delivered nothing:
 * - `denied`: the key lacks a permission.
 * - `unavailable`: rate limit, no credit left, or the provider is down. Nothing
 *   was produced or charged, so waiting is free.
 * - `refused`: the provider's safety filter said no.
 * - `failed`: anything else, such as a timeout or an unusable answer.
 */
export type GenerationFailure = 'denied' | 'unavailable' | 'refused' | 'failed';

export interface DraftView {
  /** `scheduled` is due later, `waiting` is due now. */
  state: 'scheduled' | 'waiting' | 'ready' | 'failed';
  text: DraftedText | null;
  /** The Questions changed after the draft was written. */
  isStale: boolean;
  error: GenerationFailure | null;
}

/** What the daily limits count: a drafted text, or a picture with its labels. */
export type PaidWork = 'text' | 'picture';

/** Why waiting work is not being done right now. */
export type PauseReason = 'daily-limit' | 'provider';

/** Does the paid work in the background, one job at a time. */
export interface ExplorerWorker {
  /** Something is due now; do not wait for the next look. */
  wake(): void;
  pauseReason(kind: PaidWork): PauseReason | null;
}

/** A named point on an illustration, in percent of its width and height. */
export interface PictureLabel {
  x: number;
  y: number;
  name: string;
  text: string;
}

/** A picture may serve several places; its labels are the same in all. */
export interface Illustration {
  id: string;
  alt: string;
  labels: PictureLabel[];
  prompt: string;
  /** An author has checked it, so it may be proposed for other places. */
  isAccepted: boolean;
}

export interface PicturePlan {
  prompt: string;
  alt: string;
}

/** Where a picture is shown: with one Question, or for the Chapter if null. */
export interface PicturePlace {
  chapterId: string;
  questionId: string | null;
}

/**
 * A picture on its way to one place. It is due at `dueAt` until the worker is
 * done with it; then `dueAt` is null and `illustrationId` or `error` is set.
 * Learners see it only once it is accepted for this place.
 */
export interface PictureProposal extends PicturePlace {
  dueAt: number | null;
  /** The author wants a new picture, not one that exists. */
  isNewWanted: boolean;
  /**
   * Asked for with all missing ones of a Chapter: the author has confirmed the
   * cost, so no daily limit applies, and the AI may find that none is needed.
   */
  isBulk: boolean;
  /** What to paint. Kept, so that waiting for the provider costs nothing. */
  plan: PicturePlan | null;
  /** What the safety filter refused before. The next plan has to differ. */
  blockedPrompt: string | null;
  /** A paid call is running. If the server dies now, nobody has its answer. */
  isPainting: boolean;
  illustrationId: string | null;
  error: PictureFailure | null;
}

/** `unsuitable`: nothing went wrong, but there is nothing to show in a picture. */
export type PictureFailure = GenerationFailure | 'interrupted' | 'unsuitable';

export interface PictureView {
  id: string;
  alt: string;
  labels: PictureLabel[];
}

export interface PictureProposalView {
  state: 'waiting' | 'ready' | 'failed';
  isNewWanted: boolean;
  isBulk: boolean;
  picture: PictureView | null;
  error: PictureFailure | null;
}

export interface PlacePictureView {
  /** What learners see. */
  current: PictureView | null;
  proposal: PictureProposalView | null;
  /** How many places show the picture at issue, so its labels too. */
  placeCount: number;
}
