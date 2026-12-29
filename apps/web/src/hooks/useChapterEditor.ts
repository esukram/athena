import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { Chapter, Question } from '@athena/api';

import { newId } from '../utils/clientKey';
import { trpc } from '../utils/trpc';

/**
 * After this time, the editor says that a write takes long, and offers a retry.
 * Loading the Questions fails after it.
 */
export const SLOW_AFTER_MS = 10_000;

/** Most loads are faster, so that the message about them does not flash. */
const SHOW_LOADING_AFTER_MS = 500;

/**
 * A Question in the Chapter editor. `key` is also its persisted id. A new
 * Question gets it here, so that a retry cannot create the Question twice.
 */
export interface DraftQuestion {
  key: string;
  question: string;
  answer: string;
  order: number;
}

export interface ChapterDraft {
  tag: string;
  questions: DraftQuestion[];
}

type QuestionContent = Omit<DraftQuestion, 'key'>;

interface PersistedQuestion extends QuestionContent {
  /**
   * The last write that was sent and has not succeeded. The server may or may
   * not have applied it, so the Question counts as changed.
   */
  unconfirmed?: 'create' | 'update' | 'delete';
}

interface EditorView {
  draft: ChapterDraft;
  /** The draft differs from what this session knows is persisted. */
  isDirty: boolean;
  /** Persisted Questions are missing from the draft; `save` deletes them. */
  hasRemoved: boolean;
  /** The first Question that needs a text; it blocks `save`. */
  missingTextKey: string | undefined;
  isSaving: boolean;
  /**
   * An auto-save is pending: the server may already hold more than this
   * session knows, and closing the editor would not stop it.
   */
  isAutoSaving: boolean;
  /** The writes take so long that they may never end. */
  isSlow: boolean;
  /** A write failed, and no later one has made up for it. */
  saveFailed: boolean;
  /**
   * The draft comes from an earlier opening. Until the editor closes, it is not
   * compared with the server, which may hold newer text by now.
   */
  isRestored: boolean;
}

/** Tells the server which writes to a Chapter are older than others. */
interface Writer {
  id: string;
  /**
   * Goes up after a write without an answer. The server then refuses that write
   * if it still arrives after newer ones.
   */
  attempt: number;
}

/** One opening of the editor, and what it knows the server holds. */
interface Session {
  writer: Writer;
  lectureId: string;
  chapterId: string;
  /** False until the server has confirmed that it stored a new Chapter. */
  isChapterCreated: boolean;
  order: number;
  /** Null while it is not known which Tag the server holds. */
  persistedTag: string | null;
  /** Questions that the server holds, or may hold, by draft key. */
  persisted: Map<string, PersistedQuestion>;
  /** Writes run one at a time. Resolves when the last one has ended. */
  queue: Promise<void>;
  /** Ends the running write and those waiting for it. */
  abort: AbortController;
  isSlow: boolean;
  /** Runs from the first write in the queue until the queue is empty. */
  slowTimer?: ReturnType<typeof setTimeout>;
  /** Closed while a write ran, so nobody has decided to drop the draft. */
  isLeft: boolean;
  /** Set by a later opening that waits for the writes of this one. */
  onSlow?: () => void;
  /** Number of auto-saves that are queued or running. */
  autoSaves: number;
  /** Null while the Chapter's Questions load. */
  view: EditorView | null;
  /** Renders the view. Not set once the editor is closed or replaced. */
  render?: (view: EditorView | 'loading' | 'loadFailed' | null) => void;
}

/**
 * Sessions with unfinished writes, by Chapter id. If the user left during a
 * write and it did not save the whole draft, the session stays here until the
 * Chapter is opened again. That can be on another page.
 */
const writingSessions = new Map<string, Session>();

const unsavedListeners = new Set<() => void>();
const subscribeToUnsaved = (listener: () => void) => {
  unsavedListeners.add(listener);
  return () => void unsavedListeners.delete(listener);
};
/** Call it when the result of `findUnsavedNew` may have changed. */
const notifyUnsaved = () => unsavedListeners.forEach((listener) => listener());

/**
 * A left session whose new Chapter is not stored, as far as this session knows:
 * its write has failed or is slow. No list may have the Chapter to open it.
 */
const findUnsavedNew = () =>
  [...writingSessions.values()].find(
    (s) => s.isLeft && !s.isChapterCreated && (s.isSlow || !s.slowTimer),
  );

/**
 * One writer for all openings of a Chapter: a write without an answer can still
 * arrive when the Chapter is edited again.
 */
const writers = new Map<string, Writer>();

const writerOf = (chapterId: string): Writer => {
  const writer = writers.get(chapterId) ?? { id: newId(), attempt: 0 };
  writers.set(chapterId, writer);
  return writer;
};

const blankQuestion = (order: number, question = ''): DraftQuestion => ({
  key: newId(),
  question,
  answer: '',
  order,
});

const hasText = (q: QuestionContent) => q.question.trim() !== '';

/** A Question that was never persisted can be dropped if it is blank. */
const isBlank = (q: QuestionContent) => !hasText(q) && q.answer.trim() === '';

const isChanged = (saved: PersistedQuestion, q: QuestionContent) =>
  saved.unconfirmed !== undefined ||
  saved.question.trim() !== q.question.trim() ||
  saved.answer !== q.answer ||
  saved.order !== q.order;

const canSave = ({ draft, hasRemoved, missingTextKey }: EditorView) =>
  !missingTextKey && (hasRemoved || draft.questions.some(hasText));

const discardUnsaved = (s: Session) => {
  s.isLeft = false;
  // The server may still store the Chapter. It is then in the list.
  s.abort.abort();
  writingSessions.delete(s.chapterId);
  notifyUnsaved();
};

const newSession = (
  chapter: Pick<
    Session,
    'lectureId' | 'chapterId' | 'isChapterCreated' | 'order' | 'persistedTag'
  >,
): Session => ({
  ...chapter,
  writer: writerOf(chapter.chapterId),
  persisted: new Map(),
  queue: Promise.resolve(),
  abort: new AbortController(),
  isSlow: false,
  isLeft: false,
  autoSaves: 0,
  view: null,
});

/**
 * Keys of the persisted Questions that are no longer in the draft. None before
 * a new Chapter is confirmed: deleting its Questions could leave it empty.
 */
const removedKeys = (s: Session, draft: ChapterDraft) =>
  s.isChapterCreated
    ? [...s.persisted.keys()].filter(
        (key) => !draft.questions.some((q) => q.key === key),
      )
    : [];

/** Key of the first Question without text that `save` must not skip. */
const findMissingTextKey = (s: Session, draft: ChapterDraft) =>
  draft.questions.find(
    (q) =>
      !hasText(q) &&
      ((s.isChapterCreated && s.persisted.has(q.key)) || !isBlank(q)),
  )?.key;

/** Ignores removed Questions; `removedKeys` finds them. */
const differsFromPersisted = (s: Session, draft: ChapterDraft) =>
  draft.tag !== s.persistedTag ||
  draft.questions.some((q) => {
    const saved = s.persisted.get(q.key);
    return saved ? isChanged(saved, q) : !isBlank(q);
  });

/** Between writes: one has failed, and no later one has made up for it. */
const hasFailedWrites = (s: Session) =>
  s.persistedTag === null ||
  [...s.persisted.values()].some((q) => q.unconfirmed);

/** Like `isDirty`, but also up to date while a write runs. */
const isUnsaved = (s: Session) =>
  s.view !== null &&
  (differsFromPersisted(s, s.view.draft) ||
    removedKeys(s, s.view.draft).length > 0);

/**
 * The Chapter editing lifecycle: opening a new or existing Chapter, the
 * draft, auto-save and manual save as one serialized write path, and what to
 * do about a write that never ends.
 *
 * Auto-save runs when a Question is added; manual save writes, deletes the
 * Questions removed from the draft, and closes.
 * Both write only what differs from what this session knows is persisted, so
 * overlapping saves never create a Chapter or Question twice.
 */
export function useChapterEditor({
  lectureId,
  chapterId: shownChapterId,
  onAutoSaved,
}: {
  lectureId: string;
  /**
   * The Chapter on the page. If it changes, an editor that is not open yet does
   * not open any more. An open one stays.
   */
  chapterId?: string;
  onAutoSaved?: () => void;
}) {
  const utils = trpc.useUtils();
  const sessionRef = useRef<Session | null>(null);
  const [view, setView] = useState<
    EditorView | 'reopening' | 'loading' | 'loadFailed' | null
  >(null);

  // A closed (or replaced) session keeps writing, but no longer renders.
  const commit = (
    s: Session,
    next: Pick<EditorView, 'draft' | 'isSaving' | 'saveFailed' | 'isRestored'>,
  ) => {
    const hasRemoved = removedKeys(s, next.draft).length > 0;
    s.view = {
      ...next,
      isDirty: hasRemoved || differsFromPersisted(s, next.draft),
      isAutoSaving: s.autoSaves > 0,
      hasRemoved,
      missingTextKey: findMissingTextKey(s, next.draft),
      isSlow: s.isSlow,
    };
    s.render?.(s.view);
  };

  const end = (s: Session | null) => {
    s?.render?.(null);
    if (s) s.render = undefined;
  };

  const begin = (s: Session) => {
    end(sessionRef.current);
    sessionRef.current = s;
    s.isLeft = false;
    s.render = setView;
    notifyUnsaved();
  };

  const show = (s: Session, draft: ChapterDraft) =>
    commit(s, {
      draft,
      isSaving: false,
      saveFailed: false,
      isRestored: false,
    });

  const showSlow = (s: Session) => {
    s.isSlow = true;
    if (s.view) commit(s, s.view);
    s.onSlow?.();
    notifyUnsaved();
  };

  const stopSlowTimer = (s: Session) => {
    clearTimeout(s.slowTimer);
    s.slowTimer = undefined;
    s.isSlow = false;
  };

  const enqueue = <T>(
    s: Session,
    job: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    const { signal } = s.abort;
    s.slowTimer ??= setTimeout(() => showSlow(s), SLOW_AFTER_MS);
    const run = s.queue.then(async () => {
      signal.throwIfAborted();
      try {
        return await job(signal);
      } catch (error) {
        s.writer.attempt++;
        throw error;
      }
    });
    const settle = () => {
      if (s.queue === ended) stopSlowTimer(s);
    };
    const ended: Promise<void> = run.then(settle, settle);
    s.queue = ended;
    writingSessions.set(s.chapterId, s);
    void ended.then(() => {
      if (s.queue !== ended) return;
      if (!s.isLeft || !isUnsaved(s)) writingSessions.delete(s.chapterId);
      notifyUnsaved();
    });
    return run;
  };

  const refresh = ({ lectureId, chapterId }: Session) => {
    // Explorer must not show or read out an intro for the old cards from its
    // cache. The server's answer brings it back if it still fits.
    utils.explorer.getLesson.setData(
      { chapterId },
      (lesson) => lesson && { ...lesson, isStale: true },
    );
    return Promise.all([
      utils.chapters.getChapters.invalidate({ lectureId }),
      utils.chapters.getDistinctAssociations.invalidate(),
      utils.questions.getQuestions.invalidate({ chapterId }),
      utils.explorer.getLesson.invalidate({ chapterId }),
      utils.explorer.getDraft.invalidate({ chapterId }),
      utils.explorer.getReviewList.invalidate({ lectureId }),
      utils.questions.getFirstQuestionsByLecture.invalidate({ lectureId }),
      // Dropped, not only outdated: training would skip a Chapter that just
      // got its first Question until the refetch is done.
      utils.questions.getQuestionCountsPerChapter.reset({ lectureId }),
    ]);
  };

  /**
   * Writes the current draft: creates the Chapter with its Questions if needed,
   * then writes the Tag and every new or changed Question with text. Only
   * `deleteRemoved` also deletes the persisted Questions that are no longer in
   * the draft, once everything else is written. Returns whether anything needed
   * writing. Throws if any write failed; the ones that succeeded are remembered,
   * so the next write only retries the rest.
   */
  const write = async (
    s: Session,
    signal: AbortSignal,
    { deleteRemoved }: { deleteRemoved: boolean },
  ): Promise<boolean> => {
    if (!s.view) return false;
    const { draft } = s.view;
    const questions = draft.questions.filter(hasText).map((q) => ({
      id: q.key,
      question: q.question.trim(),
      answer: q.answer,
      order: q.order,
    }));
    const findRemoved = () => (deleteRemoved ? removedKeys(s, draft) : []);
    if (questions.length === 0 && findRemoved().length === 0) return false;

    const { lectureId, chapterId } = s;
    const writeOrder = { writer: s.writer.id, attempt: s.writer.attempt };
    let created = false;
    if (!s.isChapterCreated) {
      for (const { id, ...content } of questions) {
        s.persisted.set(id, { ...content, unconfirmed: 'create' });
      }
      s.persistedTag = null;
      const stored = await utils.client.chapters.createChapter
        .mutate(
          {
            id: chapterId,
            lectureId,
            order: s.order,
            association: draft.tag,
            questions,
            writeOrder,
          },
          { signal },
        )
        .catch((error: unknown) => {
          // Only the answer may be lost: then the Chapter is in the list.
          void refresh(s);
          throw error;
        });
      s.isChapterCreated = true;
      notifyUnsaved();
      // Not the draft: an earlier attempt may have created the Chapter.
      s.persistedTag = stored.association;
      // Another tab may have added Questions since; `save` must not delete them.
      s.persisted = new Map(
        stored.questions
          .filter(({ id }) => s.persisted.has(id))
          .map(({ id, question, answer, order }) => [
            id,
            { question, answer, order },
          ]),
      );
      created = true;
    }
    const removed = findRemoved();

    const update = async (id: string, content: QuestionContent) => {
      s.persisted.set(id, { ...content, unconfirmed: 'update' });
      await utils.client.questions.updateQuestion.mutate(
        { id, ...content, writeOrder },
        { signal },
      );
      s.persisted.set(id, content);
    };
    const create = async (id: string, content: QuestionContent) => {
      s.persisted.set(id, { ...content, unconfirmed: 'create' });
      const { question, answer, order } =
        await utils.client.questions.createQuestion.mutate(
          { id, chapterId, ...content, writeOrder },
          { signal },
        );
      const stored = { question, answer, order };
      s.persisted.set(id, stored);
      // An earlier attempt has created it, with the text of that time.
      if (isChanged(stored, content)) await update(id, content);
    };

    const writes: Promise<unknown>[] = [];
    if (draft.tag !== s.persistedTag) {
      s.persistedTag = null;
      writes.push(
        utils.client.chapters.updateChapter
          .mutate(
            { id: chapterId, association: draft.tag, writeOrder },
            { signal },
          )
          .then(() => {
            s.persistedTag = draft.tag;
          }),
      );
    }
    for (const { id, ...content } of questions) {
      const saved = s.persisted.get(id);
      if (!saved || saved.unconfirmed === 'create') {
        writes.push(create(id, content));
      } else if (isChanged(saved, content)) {
        writes.push(update(id, content));
      }
    }

    // Settle every write before the next job starts, even if one fails.
    let results = await Promise.allSettled(writes);
    // A delete cannot be undone: a save that fails must not have done it.
    if (results.every((r) => r.status === 'fulfilled')) {
      results = await Promise.allSettled(
        removed.map(async (id) => {
          const saved = s.persisted.get(id);
          if (saved) s.persisted.set(id, { ...saved, unconfirmed: 'delete' });
          await utils.client.questions.deleteQuestion.mutate(
            { id, writeOrder },
            { signal },
          );
          s.persisted.delete(id);
        }),
      );
    }
    const hasWritten = created || writes.length > 0 || removed.length > 0;
    if (hasWritten) void refresh(s);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    return hasWritten;
  };

  const openNew = (order: number, firstQuestion: string) => {
    const s = newSession({
      lectureId,
      chapterId: newId(),
      isChapterCreated: false,
      order,
      persistedTag: '',
    });
    begin(s);
    show(s, { tag: '', questions: [blankQuestion(0, firstQuestion)] });
  };

  /** Goes on with a draft that was left, with its message and way to retry. */
  const giveBack = (s: Session) => {
    if (!s.view) return;
    // Once its writes have ended, closing it again drops the draft.
    if (!s.slowTimer) writingSessions.delete(s.chapterId);
    // The Chapter may have been moved since.
    s.lectureId = lectureId;
    begin(s);
    commit(s, { ...s.view, isRestored: true });
  };

  /**
   * Opens the draft of `useUnsavedChapter` again, if it still exists. Another
   * Chapter may have taken its place in the meantime, so it moves to `nextOrder`.
   */
  const openUnsaved = (chapterId: string, nextOrder: number) => {
    const s = writingSessions.get(chapterId);
    if (!s) return;
    s.order = Math.max(s.order, nextOrder);
    giveBack(s);
  };

  const openExisting = (chapter: Chapter) => {
    const s = newSession({
      lectureId,
      chapterId: chapter.id,
      isChapterCreated: true,
      order: chapter.order,
      persistedTag: chapter.association,
    });
    begin(s);
    const previous = writingSessions.get(chapter.id);
    if (previous) {
      setView('reopening');
      // Do not wait for something that may never end.
      previous.onSlow = () => {
        if (sessionRef.current === s) giveBack(previous);
      };
      if (previous.isSlow) return giveBack(previous);
    }
    void (async () => {
      // A reopened Chapter must observe writes from its previous opening.
      await previous?.queue;
      if (sessionRef.current !== s) return;
      // Its writes have ended, but it is still there: not all is saved.
      if (previous && writingSessions.get(chapter.id) === previous) {
        return giveBack(previous);
      }
      // The save has ended, and with it the message about it.
      s.render?.(null);
      const loadingTimer = setTimeout(
        () => s.render?.('loading'),
        SHOW_LOADING_AFTER_MS,
      );
      const timeout = new AbortController();
      const { signal } = timeout;
      const timeoutTimer = setTimeout(() => timeout.abort(), SLOW_AFTER_MS);
      // Otherwise, the next opening would wait for the same request.
      const cancelTimer = setTimeout(
        () => void utils.chapters.getChapters.cancel({ lectureId }),
        SLOW_AFTER_MS,
      );
      // Reload the Tag too: the caller's Chapter may predate that write.
      // If that fails or never ends, the supplied Tag is good enough.
      const chaptersLoaded = utils.chapters.getChapters
        .fetch({ lectureId }, { networkMode: 'always' })
        .catch(() => [chapter])
        .finally(() => clearTimeout(cancelTimer));
      let loaded: Question[];
      let chapters: Chapter[];
      try {
        // Not through the query cache: offline, that waits instead of failing.
        loaded = await utils.client.questions.getQuestions.query(
          { chapterId: chapter.id },
          { signal },
        );
        chapters = await chaptersLoaded;
      } catch {
        // No draft: it would look as if the Chapter had no Questions.
        s.render?.('loadFailed');
        return;
      } finally {
        clearTimeout(loadingTimer);
        clearTimeout(timeoutTimer);
      }
      // A later opening may have saved newer ones since.
      if (sessionRef.current !== s) return;
      // The page behind the editor must not show older ones.
      utils.questions.getQuestions.setData({ chapterId: chapter.id }, loaded);
      s.persistedTag =
        chapters.find((c) => c.id === chapter.id)?.association ??
        chapter.association;
      const questions = loaded.map(({ id, question, answer, order }) => {
        s.persisted.set(id, { question, answer, order });
        return { key: id, question, answer, order };
      });
      show(s, {
        tag: s.persistedTag,
        questions: questions.length > 0 ? questions : [blankQuestion(0)],
      });
    })();
  };

  const close = () => {
    const s = sessionRef.current;
    if (s?.view) s.isLeft = s.view.isSaving || s.autoSaves > 0;
    end(s);
    sessionRef.current = null;
    notifyUnsaved();
  };

  // Also when the page is left: nobody would see the editor, and a draft that is
  // given back to it would be lost.
  const cancelOpening = useEffectEvent(() => {
    if (!sessionRef.current?.view) close();
  });
  useEffect(() => () => cancelOpening(), [shownChapterId]);

  const editDraft = (change: (draft: ChapterDraft) => ChapterDraft) => {
    const s = sessionRef.current;
    if (s?.view) commit(s, { ...s.view, draft: change(s.view.draft) });
  };

  const setTag = (tag: string) => editDraft((d) => ({ ...d, tag }));

  const updateQuestion = (
    key: string,
    patch: Partial<Pick<DraftQuestion, 'question' | 'answer'>>,
  ) =>
    editDraft((d) => ({
      ...d,
      questions: d.questions.map((q) =>
        q.key === key ? { ...q, ...patch } : q,
      ),
    }));

  /** Appends a blank Question, auto-saves, and returns the new key. */
  const addQuestion = (): string | undefined => {
    const s = sessionRef.current;
    if (!s?.view) return undefined;
    const { draft } = s.view;
    // Removed Questions still hold their order on the server until a save.
    const orders = [...draft.questions, ...s.persisted.values()].map(
      (q) => q.order,
    );
    const added = blankQuestion(Math.max(-1, ...orders) + 1);
    s.autoSaves++;
    commit(s, {
      ...s.view,
      draft: { ...draft, questions: [...draft.questions, added] },
    });
    enqueue(s, (signal) => write(s, signal, { deleteRemoved: false })).then(
      (written) => {
        s.autoSaves--;
        if (!s.view) return;
        commit(s, {
          ...s.view,
          saveFailed: s.view.saveFailed && hasFailedWrites(s),
        });
        if (!written) return;
        // Not everything is saved while a Question still needs a text.
        if (s.render && !s.view.missingTextKey && !s.view.saveFailed) {
          onAutoSaved?.();
        }
      },
      // The next write retries whatever is still missing. Some Questions may be
      // persisted now.
      () => {
        s.autoSaves--;
        if (!s.view) return;
        // A save that waits for this, or has given up on it, has its own result.
        commit(s, { ...s.view, saveFailed: !s.view.isSaving });
      },
    );
    return added.key;
  };

  /** Removes a Question from the draft; `save` deletes it on the server. */
  const deleteQuestion = (key: string) =>
    editDraft((d) => ({
      ...d,
      questions: d.questions.filter((q) => q.key !== key),
    }));

  /**
   * Writes the draft after any pending writes, then closes. Stays open on
   * failure, if a Question still needs a text, and if the draft has changed
   * since the write started. If a write is slow, this
   * gives up on it and all that wait for it, and writes the draft now.
   */
  const save = async () => {
    const s = sessionRef.current;
    if (!s?.view || !canSave(s.view)) return;
    if (s.isSlow) {
      s.abort.abort();
      s.abort = new AbortController();
      stopSlowTimer(s);
    } else if (s.view.isSaving) return;
    const { signal } = s.abort;
    commit(s, { ...s.view, isSaving: true, saveFailed: false });
    try {
      const isBlocked = await enqueue(s, async () => {
        // An auto-save may have persisted a Question after its text was cleared.
        if (s.view && findMissingTextKey(s, s.view.draft)) return true;
        await write(s, signal, { deleteRemoved: true });
        return false;
      });
      // A retry has taken over.
      if (signal.aborted) return;
      // If it was blocked, an auto-save before it may have failed.
      commit(s, {
        ...s.view,
        isSaving: false,
        saveFailed: hasFailedWrites(s),
      });
      if (!isBlocked && !isUnsaved(s)) end(s);
    } catch {
      if (signal.aborted) return;
      if (s.view) commit(s, { ...s.view, isSaving: false, saveFailed: true });
    }
  };

  return {
    openNew,
    openExisting,
    openUnsaved,
    /** `openExisting` waits for the writes of the Chapter's last opening. */
    isReopening: view === 'reopening',
    /** `openExisting` loads the Questions, and that takes a moment. */
    isLoading: view === 'loading',
    /** The Questions could not be loaded, so `openExisting` opened no editor. */
    hasLoadFailed: view === 'loadFailed',
    dismissLoadFailed: close,
    /** The open editor, or null when closed or still loading. */
    edit:
      view !== null && typeof view !== 'string'
        ? {
            draft: view.draft,
            isDirty: view.isDirty,
            canSave: canSave(view),
            missingTextKey: view.missingTextKey,
            isSaving: view.isSaving,
            isAutoSaving: view.isAutoSaving,
            isSlow: view.isSlow,
            saveFailed: view.saveFailed,
            isRestored: view.isRestored,
            setTag,
            updateQuestion,
            addQuestion,
            deleteQuestion,
            save,
            close,
          }
        : null,
  };
}

export type ChapterEditor = ReturnType<typeof useChapterEditor>;
export type ChapterEdit = NonNullable<ChapterEditor['edit']>;

/**
 * A new Chapter whose first save failed or is slow after the user has left the
 * editor. `openUnsaved` opens its draft again. Null if there is none.
 */
export function useUnsavedChapter() {
  const s = useSyncExternalStore(subscribeToUnsaved, findUnsavedNew);
  if (!s) return null;
  return {
    lectureId: s.lectureId,
    chapterId: s.chapterId,
    title: s.view?.draft.questions.find(hasText)?.question.trim() ?? '',
    discard: () => discardUnsaved(s),
  };
}
