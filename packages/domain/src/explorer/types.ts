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
}

export interface ExplorerLessonView {
  title: string;
  intro: string;
  /** The Questions changed since. Learners must not see the intro. */
  isStale: boolean;
}
