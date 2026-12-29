import { useRef, useState } from 'react';

import type { Chapter, Question } from '@athena/api';

import { newId } from '../utils/clientKey';
import { trpc } from '../utils/trpc';

/** After this time, the editor says that a write takes long, and offers a retry. */
export const SLOW_AFTER_MS = 10_000;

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
  render?: (view: EditorView | 'loadFailed' | null) => void;
}

/**
 * Sessions with unfinished writes, by Chapter id. If the user left during a
 * write and it did not save the whole draft, the session stays here until the
 * Chapter is opened again. That can be on another page.
 */
const writingSessions = new Map<string, Session>();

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

const newSession = (
  chapter: Pick<
    Session,
    'chapterId' | 'isChapterCreated' | 'order' | 'persistedTag'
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
  onAutoSaved,
}: {
  lectureId: string;
  onAutoSaved?: () => void;
}) {
  const utils = trpc.useUtils();
  const sessionRef = useRef<Session | null>(null);
  const [view, setView] = useState<
    EditorView | 'reopening' | 'loadFailed' | null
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
      if (s.queue !== ended || (s.isLeft && isUnsaved(s))) return;
      writingSessions.delete(s.chapterId);
    });
    return run;
  };

  const refresh = (chapterId: string) => {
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

    const { chapterId } = s;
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
          void refresh(chapterId);
          throw error;
        });
      s.isChapterCreated = true;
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
    if (hasWritten) void refresh(chapterId);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    return hasWritten;
  };

  const openNew = (order: number, firstQuestion: string) => {
    const s = newSession({
      chapterId: newId(),
      isChapterCreated: false,
      order,
      persistedTag: '',
    });
    begin(s);
    show(s, { tag: '', questions: [blankQuestion(0, firstQuestion)] });
  };

  const openExisting = (chapter: Chapter) => {
    const s = newSession({
      chapterId: chapter.id,
      isChapterCreated: true,
      order: chapter.order,
      persistedTag: chapter.association,
    });
    begin(s);
    const previous = writingSessions.get(chapter.id);
    // Go on with the unsaved draft, which has the message and a way to retry.
    const giveBack = () => {
      if (sessionRef.current !== s || !previous?.view) return;
      begin(previous);
      commit(previous, { ...previous.view, isRestored: true });
    };
    if (previous) {
      setView('reopening');
      // Do not wait for something that may never end.
      previous.onSlow = giveBack;
      if (previous.isSlow) return giveBack();
    }
    void (async () => {
      // A reopened Chapter must observe writes from its previous opening.
      await previous?.queue;
      if (sessionRef.current !== s) return;
      // Its writes have ended, but it is still there: not all is saved.
      if (previous && writingSessions.get(chapter.id) === previous) {
        writingSessions.delete(chapter.id);
        return giveBack();
      }
      // Reload the Tag too: the caller's Chapter may predate that write.
      // If that fails, the supplied Tag is good enough.
      const chaptersLoaded = utils.chapters.getChapters
        .fetch({ lectureId }, { networkMode: 'always' })
        .catch(() => [chapter]);
      let loaded: Question[];
      try {
        // Not through the query cache: offline, that waits instead of failing.
        loaded = await utils.client.questions.getQuestions.query({
          chapterId: chapter.id,
        });
        // A later opening may have saved newer ones since.
        if (sessionRef.current !== s) return;
        // The page behind the editor must not show older ones.
        utils.questions.getQuestions.setData({ chapterId: chapter.id }, loaded);
      } catch {
        // No draft: it would look as if the Chapter had no Questions.
        s.render?.('loadFailed');
        return;
      }
      const chapters = await chaptersLoaded;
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
  };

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
    /** `openExisting` waits for the writes of the Chapter's last opening. */
    isReopening: view === 'reopening',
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

export type ChapterEdit = NonNullable<
  ReturnType<typeof useChapterEditor>['edit']
>;
