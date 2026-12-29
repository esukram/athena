import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { TRPCClientError } from '@trpc/client';

import type { AppRouter, Chapter, Question } from '@athena/api';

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
type QuestionText = Pick<DraftQuestion, 'question' | 'answer'>;

/**
 * What another tab or device has done to a Question that was changed or deleted
 * here. After `changedButDeletedHere`, the draft has the Question again.
 */
type QuestionConflict = 'changed' | 'deleted' | 'changedButDeletedHere';

interface PersistedQuestion extends QuestionContent {
  /**
   * The last write that was sent and has not succeeded. The server may or may
   * not have applied it, so the Question counts as changed.
   */
  unconfirmed?: 'create' | 'update' | 'delete';
  /**
   * The texts that the server can hold if nobody else has changed the Question:
   * the last confirmed one, and those sent since. A write replaces only these.
   */
  known: QuestionText[];
  /** The server kept what another tab did, and the user has not chosen yet. */
  conflict?: QuestionConflict;
}

/** What another tab or device has done, where the draft differs from it. */
interface NewerContent {
  tag?: string;
  /** By draft key. The text of a deleted Question is the one sent last. */
  questions: ReadonlyMap<string, QuestionText & { conflict: QuestionConflict }>;
}

/**
 * What another tab or device has deleted. Without its Chapter, a draft can still
 * be saved as a new one. Without the Lecture, it can no longer be saved.
 */
type Deleted = 'chapter' | 'lecture';

interface EditorView {
  draft: ChapterDraft;
  /** The draft differs from what this session knows is persisted. */
  isDirty: boolean;
  canSave: boolean;
  /** The first Question that needs a text; it blocks `save`. */
  missingTextKey: string | undefined;
  /** The user has to choose between it and the draft; it blocks `save`. */
  newer: NewerContent;
  /**
   * It blocks `save`: for good, or until the user has chosen to keep the Chapter.
   */
  deleted: Deleted | null;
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
  /** The last save has succeeded, but without what was changed while it ran. */
  isChangedSinceSave: boolean;
  /** The draft comes from an earlier opening. */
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
  /**
   * False until the server has confirmed that it stored a new Chapter, and again
   * once the Chapter is found to be deleted.
   */
  isChapterCreated: boolean;
  /** Found by a write. `keepChapter` settles a deleted Chapter. */
  deleted: Deleted | null;
  /** Null while it is not known which Tag the server holds. */
  persistedTag: string | null;
  /** Like `known` and `conflict` of a Question. */
  knownTags: string[];
  isTagNewer: boolean;
  /** Questions that the server holds, or may hold, by draft key. */
  persisted: Map<string, PersistedQuestion>;
  /** Writes run one at a time. Resolves when the last one has ended. */
  queue: Promise<void>;
  /** Ends the running write and those waiting for it. */
  abort: AbortController;
  isSlow: boolean;
  /** Runs from the first write in the queue until the queue is empty. */
  slowTimer?: ReturnType<typeof setTimeout>;
  /**
   * Closed while a write ran, or removed by the page, so nobody has decided to
   * drop the draft.
   */
  isLeft: boolean;
  /** Left because the page has removed the open editor. */
  isRemoved: boolean;
  /** Set by a later opening that waits for the writes of this one. */
  onSlow?: () => void;
  /** Number of auto-saves that are queued or running. */
  autoSaves: number;
  /** See `refreshOnceClosed`. */
  isRefreshDue: boolean;
  /** Null while the Chapter's Questions load. */
  view: EditorView | null;
  /** Renders the view. Not set once the editor is closed or replaced. */
  render?: (view: EditorView | 'loading' | 'loadFailed' | null) => void;
}

/**
 * Sessions with unfinished writes, by Chapter id. If the user left during a
 * write and it did not save the whole draft, or if the page removed the editor
 * with an unsaved draft, the session stays here until the Chapter is opened
 * again. That can be on another page.
 */
const writingSessions = new Map<string, Session>();

const unsavedListeners = new Set<() => void>();
const subscribeToUnsaved = (listener: () => void) => {
  unsavedListeners.add(listener);
  return () => void unsavedListeners.delete(listener);
};
/** Call it when the result of `findUnlistedUnsaved` may have changed. */
const notifyUnsaved = () => unsavedListeners.forEach((listener) => listener());

/**
 * A left session whose Chapter no list may have to open it: its first write has
 * failed or is slow, another tab has deleted it, or the page has removed its
 * editor, which happens when the Chapter disappears from the list.
 */
const findUnlistedUnsaved = () =>
  [...writingSessions.values()].find(
    (s) =>
      // The user did not choose to leave, so it does not wait for a write.
      s.isRemoved ||
      (s.isLeft && !s.isChapterCreated && (s.isSlow || !s.slowTimer)),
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

/** Not the position: the server may have chosen another one. */
const isChanged = (
  saved: QuestionText & Pick<PersistedQuestion, 'unconfirmed' | 'conflict'>,
  q: QuestionText,
) =>
  saved.unconfirmed !== undefined ||
  saved.conflict === 'deleted' ||
  saved.conflict === 'changedButDeletedHere' ||
  saved.question.trim() !== q.question.trim() ||
  saved.answer !== q.answer;

/** Remembers a write that is about to be sent: its answer can get lost. */
const setSent = (
  s: Session,
  id: string,
  content: QuestionContent,
  unconfirmed: 'create' | 'update',
) => {
  const { question, answer } = content;
  const known = [...(s.persisted.get(id)?.known ?? []), { question, answer }];
  s.persisted.set(id, { ...content, unconfirmed, known });
  return known;
};

/** Remembers what the server holds. */
const setStored = (
  s: Session,
  id: string,
  { question, answer, order }: QuestionContent,
  conflict?: QuestionConflict,
) =>
  s.persisted.set(id, {
    question,
    answer,
    order,
    known: [{ question, answer }],
    conflict,
  });

/** The editor always shows a Question. */
const withoutQuestion = (draft: ChapterDraft, key: string): ChapterDraft => {
  const questions = draft.questions.filter((q) => q.key !== key);
  return {
    ...draft,
    questions: questions.length > 0 ? questions : [blankQuestion(0)],
  };
};

const discardUnsaved = (s: Session) => {
  s.isLeft = false;
  s.isRemoved = false;
  // The server may still store the Chapter. It is then in the list.
  s.abort.abort();
  writingSessions.delete(s.chapterId);
  notifyUnsaved();
};

const newSession = (
  chapter: Pick<
    Session,
    'lectureId' | 'chapterId' | 'isChapterCreated' | 'persistedTag'
  >,
): Session => ({
  ...chapter,
  writer: writerOf(chapter.chapterId),
  deleted: null,
  knownTags: [],
  isTagNewer: false,
  persisted: new Map(),
  queue: Promise.resolve(),
  abort: new AbortController(),
  isSlow: false,
  isLeft: false,
  isRemoved: false,
  autoSaves: 0,
  isRefreshDue: false,
  view: null,
});

/** The server's answer to a new Chapter whose Lecture does not exist. */
const isLectureMissing = (error: unknown) =>
  error instanceof TRPCClientError &&
  (error as TRPCClientError<AppRouter>).data?.code === 'NOT_FOUND';

/** From now on, the draft is one of a new Chapter: nothing of it is stored. */
const setDeleted = (s: Session, deleted: Deleted) => {
  s.deleted = deleted;
  s.isChapterCreated = false;
  s.persistedTag = '';
  s.knownTags = [];
  s.isTagNewer = false;
  s.persisted = new Map();
  // A write whose answer got lost must not arrive in the new Chapter.
  s.writer.attempt++;
};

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

const findNewer = (s: Session, draft: ChapterDraft): NewerContent => {
  const questions = new Map(
    draft.questions.flatMap((q) => {
      const saved = s.persisted.get(q.key);
      if (!saved?.conflict || !isChanged(saved, q)) return [];
      const { question, answer, conflict } = saved;
      return [[q.key, { question, answer, conflict }]];
    }),
  );
  const isTagNewer = s.isTagNewer && draft.tag !== s.persistedTag;
  return {
    tag: isTagNewer ? (s.persistedTag ?? undefined) : undefined,
    questions,
  };
};

const hasNewer = ({ tag, questions }: NewerContent) =>
  tag !== undefined || questions.size > 0;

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
    next: Pick<
      EditorView,
      'draft' | 'isSaving' | 'saveFailed' | 'isChangedSinceSave' | 'isRestored'
    >,
  ) => {
    const { draft } = next;
    const missingTextKey = findMissingTextKey(s, draft);
    const newer = findNewer(s, draft);
    const isDirty =
      removedKeys(s, draft).length > 0 || differsFromPersisted(s, draft);
    s.view = {
      ...next,
      isDirty,
      isChangedSinceSave:
        next.isChangedSinceSave && isDirty && !next.saveFailed,
      isAutoSaving: s.autoSaves > 0,
      // Only a new Chapter needs a Question.
      canSave:
        !missingTextKey &&
        !hasNewer(newer) &&
        !s.deleted &&
        (s.isChapterCreated || draft.questions.some(hasText)),
      missingTextKey,
      newer,
      deleted: s.deleted,
      isSlow: s.isSlow,
    };
    s.render?.(s.view);
  };

  const end = (s: Session | null) => {
    if (!s) return;
    s.render?.(null);
    s.render = undefined;
    if (s.isRefreshDue) void refresh(s);
    s.isRefreshDue = false;
  };

  const begin = (s: Session) => {
    end(sessionRef.current);
    sessionRef.current = s;
    s.isLeft = false;
    s.isRemoved = false;
    s.render = setView;
    notifyUnsaved();
  };

  const show = (s: Session, draft: ChapterDraft) =>
    commit(s, {
      draft,
      isSaving: false,
      saveFailed: false,
      isChangedSinceSave: false,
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
   * For a Chapter that may be gone: Learn and Explorer can remove the open editor
   * when the Chapter is no longer in their list.
   */
  const refreshOnceClosed = (s: Session) => {
    if (s.render) s.isRefreshDue = true;
    else void refresh(s);
  };

  /**
   * Writes the current draft: creates the Chapter with its Questions if needed,
   * then writes the Tag and every new or changed Question with text. What another
   * tab or device has changed or deleted since stays so, and the view shows it.
   * If that is the Chapter itself, nothing more is written until the user has
   * chosen to keep it, and nothing at all if its Lecture is gone as well.
   * Only `deleteRemoved` also deletes the persisted Questions that are no longer
   * in the draft, once everything else is written. Returns whether anything needed
   * writing. Throws if any write failed; the ones that succeeded are remembered,
   * so the next write only retries the rest.
   */
  const write = async (
    s: Session,
    signal: AbortSignal,
    { deleteRemoved }: { deleteRemoved: boolean },
  ): Promise<boolean> => {
    if (!s.view || s.deleted) return false;
    const { draft } = s.view;
    const questions = draft.questions.filter(hasText).map((q) => ({
      id: q.key,
      question: q.question.trim(),
      answer: q.answer,
      order: q.order,
    }));
    if (!s.isChapterCreated && questions.length === 0) return false;

    const { lectureId, chapterId } = s;
    const writeOrder = { writer: s.writer.id, attempt: s.writer.attempt };
    let created = false;
    if (!s.isChapterCreated) {
      for (const { id, ...content } of questions) {
        setSent(s, id, content, 'create');
      }
      s.persistedTag = null;
      s.knownTags = [...s.knownTags, draft.tag];
      const stored = await utils.client.chapters.createChapter
        .mutate(
          {
            id: chapterId,
            lectureId,
            association: draft.tag,
            questions,
            writeOrder,
          },
          { signal },
        )
        .catch((error: unknown) => {
          // Only the answer may be lost: then the Chapter is in the list.
          refreshOnceClosed(s);
          if (isLectureMissing(error)) return null;
          throw error;
        });
      if (!stored) {
        setDeleted(s, 'lecture');
        return false;
      }
      s.isChapterCreated = true;
      notifyUnsaved();
      // Not the draft: an earlier attempt may have created the Chapter.
      s.persistedTag = stored.association;
      // Of all attempts, only the one that was stored counts from now on.
      s.knownTags = s.knownTags.filter((tag) => tag === stored.association);
      // Another tab may have added Questions since; `save` must not delete them.
      s.persisted = new Map(
        stored.questions.flatMap(({ id, question, answer, order }) => {
          const sent = s.persisted.get(id);
          if (!sent) return [];
          const known = sent.known.filter(
            (text) => text.question === question && text.answer === answer,
          );
          return [[id, { question, answer, order, known }]];
        }),
      );
      created = true;
    }
    const removed = deleteRemoved ? removedKeys(s, draft) : [];
    /** A missing Question is no conflict yet: the Chapter may be gone as well. */
    const missing = {
      chapter: false,
      questions: new Map<string, QuestionContent>(),
    };

    const update = async (id: string, content: QuestionContent) => {
      const replaces = setSent(s, id, content, 'update');
      const { question, answer } = content;
      const stored = await utils.client.questions.updateQuestion.mutate(
        { id, question, answer, replaces, writeOrder },
        { signal },
      );
      if (!stored) missing.questions.set(id, content);
      else if (isChanged(stored, content)) setStored(s, id, stored, 'changed');
      else setStored(s, id, stored);
    };
    const create = async (id: string, content: QuestionContent) => {
      setSent(s, id, content, 'create');
      const stored = await utils.client.questions.createQuestion.mutate(
        { id, chapterId, ...content, writeOrder },
        { signal },
      );
      // An earlier attempt has created it, with the text of that time.
      if (isChanged(stored, content)) {
        await update(id, { ...content, order: stored.order });
      } else setStored(s, id, stored);
    };
    const isNew = (id: string) => {
      const saved = s.persisted.get(id);
      return !saved || saved.unconfirmed === 'create';
    };
    /**
     * One after the other, and none after a failed one: the server appends a
     * Question whose position another tab has taken, and the next ones must
     * still come after it.
     */
    const createAll = async () => {
      let next = 0;
      for (const { id, ...content } of questions) {
        if (isNew(id)) {
          const order = Math.max(next, content.order);
          await create(id, { ...content, order });
        }
        next = Math.max(next, (s.persisted.get(id)?.order ?? 0) + 1);
      }
    };
    const remove = async (id: string) => {
      const saved = s.persisted.get(id);
      if (!saved) return;
      s.persisted.set(id, { ...saved, unconfirmed: 'delete' });
      // Removed before the answer to its update: the user has not seen that text.
      const replaces = saved.conflict ? [] : saved.known;
      const kept = await utils.client.questions.deleteQuestion.mutate(
        { id, replaces, writeOrder },
        { signal },
      );
      if (!kept) {
        s.persisted.delete(id);
        return;
      }
      setStored(s, id, kept, 'changedButDeletedHere');
      if (!s.view) return;
      // Not `draft`: the user may have typed since.
      const current = s.view.draft;
      const { question, answer, order } = kept;
      const questions = [
        ...current.questions,
        { key: id, question, answer, order },
      ].sort((a, b) => a.order - b.order);
      commit(s, { ...s.view, draft: { ...current, questions } });
    };

    const writes: Promise<unknown>[] = [];
    if (draft.tag !== s.persistedTag && !s.isTagNewer) {
      s.persistedTag = null;
      s.knownTags = [...s.knownTags, draft.tag];
      writes.push(
        utils.client.chapters.updateChapter
          .mutate(
            {
              id: chapterId,
              association: draft.tag,
              replaces: s.knownTags,
              writeOrder,
            },
            { signal },
          )
          .then((stored) => {
            if (!stored) {
              missing.chapter = true;
              return;
            }
            const tag = stored.association;
            s.persistedTag = tag;
            s.knownTags = [tag];
            s.isTagNewer = tag !== draft.tag;
          }),
      );
    }
    const changed = questions.flatMap((q) => {
      const saved = s.persisted.get(q.id);
      return saved && !isNew(q.id) && !saved.conflict && isChanged(saved, q)
        ? [{ ...q, order: saved.order }]
        : [];
    });
    if (questions.some((q) => isNew(q.id))) writes.push(createAll());
    writes.push(...changed.map(({ id, ...content }) => update(id, content)));

    // Settle every write before the next job starts, even if one fails.
    let results = await Promise.allSettled(writes);
    // A delete cannot be undone: a save that is not complete must not do it.
    if (
      results.every((r) => r.status === 'fulfilled') &&
      missing.questions.size === 0 &&
      !hasNewer(findNewer(s, draft))
    ) {
      results = await Promise.allSettled(removed.map(remove));
    }
    const failed = results.find((r) => r.status === 'rejected');
    // Only a write that has stored something shows that the Chapter still exists.
    const isUnclear =
      writes.length > 0
        ? failed || missing.questions.size > 0
        : deleteRemoved && !created;
    try {
      if (isUnclear && !missing.chapter) {
        missing.chapter = !(await utils.client.chapters.getChapter.query(
          { id: chapterId },
          { signal },
        ));
      }
      if (missing.chapter) {
        const lecture = await utils.client.lectures.getLecture.query(
          { id: lectureId },
          { signal },
        );
        setDeleted(s, lecture ? 'chapter' : 'lecture');
        refreshOnceClosed(s);
        return false;
      }
    } catch (error) {
      refreshOnceClosed(s);
      throw error;
    }
    missing.questions.forEach((sent, id) => setStored(s, id, sent, 'deleted'));
    const hasWritten = created || writes.length > 0 || removed.length > 0;
    if (hasWritten) void refresh(s);
    if (failed) throw failed.reason;
    return hasWritten;
  };

  const openNew = (firstQuestion: string) => {
    const s = newSession({
      lectureId,
      chapterId: newId(),
      isChapterCreated: false,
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

  /** Opens the draft of `useUnsavedChapter` again, if it still exists. */
  const openUnsaved = (chapterId: string) => {
    const s = writingSessions.get(chapterId);
    if (s) giveBack(s);
  };

  const openExisting = (chapter: Chapter) => {
    const s = newSession({
      lectureId,
      chapterId: chapter.id,
      isChapterCreated: true,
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
      s.knownTags = [s.persistedTag];
      const questions = loaded.map(({ id, question, answer, order }) => {
        const content = { question, answer, order };
        setStored(s, id, content);
        return { key: id, ...content };
      });
      show(s, {
        tag: s.persistedTag,
        questions: questions.length > 0 ? questions : [blankQuestion(0)],
      });
    })();
  };

  const close = () => {
    const s = sessionRef.current;
    if (s?.view) {
      s.isLeft = !s.deleted && (s.view.isSaving || s.autoSaves > 0);
    }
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

  // The page has removed the open editor, for example because its Chapter is no
  // longer in the list. If the user leaves the page, `close` runs before.
  const keepUnsaved = useEffectEvent(() => {
    const s = sessionRef.current;
    if (!s?.render || !isUnsaved(s)) return;
    s.isLeft = true;
    s.isRemoved = true;
    writingSessions.set(s.chapterId, s);
    end(s);
    sessionRef.current = null;
    notifyUnsaved();
  });
  useEffect(() => () => keepUnsaved(), []);

  const editDraft = (change: (draft: ChapterDraft) => ChapterDraft) => {
    const s = sessionRef.current;
    if (s?.view) commit(s, { ...s.view, draft: change(s.view.draft) });
  };

  /** Settles a deleted Chapter: `save` creates it again. */
  const keepChapter = () => {
    const s = sessionRef.current;
    if (!s?.view) return;
    s.deleted = null;
    commit(s, s.view);
  };

  /** Settles `newer.tag`: `save` writes the kept one. */
  const resolveTag = (keep: 'mine' | 'newer') => {
    const s = sessionRef.current;
    if (!s) return;
    const newerTag = s.persistedTag;
    s.isTagNewer = false;
    editDraft((d) =>
      keep === 'newer' && newerTag !== null ? { ...d, tag: newerTag } : d,
    );
  };

  /**
   * Settles a Question of `newer.questions`, like `resolveTag`. Returns whether
   * that removes it from the draft.
   */
  const resolveQuestion = (key: string, keep: 'mine' | 'newer'): boolean => {
    const s = sessionRef.current;
    const saved = s?.persisted.get(key);
    if (!s || !saved?.conflict) return false;
    const { question, answer, conflict } = saved;
    saved.conflict = undefined;
    // `save` creates it again if it stays in the draft.
    if (conflict === 'deleted') s.persisted.delete(key);
    const isDeletion =
      conflict === 'deleted'
        ? keep === 'newer'
        : conflict === 'changedButDeletedHere' && keep === 'mine';
    editDraft((d) => {
      if (isDeletion) return withoutQuestion(d, key);
      // The user may have edited the Question that came back.
      if (keep === 'mine' || conflict !== 'changed') return d;
      return {
        ...d,
        questions: d.questions.map((q) =>
          q.key === key ? { ...q, question, answer } : q,
        ),
      };
    });
    return isDeletion;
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
        const { missingTextKey, newer, saveFailed } = s.view;
        if (s.render && !missingTextKey && !hasNewer(newer) && !saveFailed) {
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
  const deleteQuestion = (key: string) => {
    const s = sessionRef.current;
    const saved = s?.persisted.get(key);
    // Settles a conflict, but not one that the editor does not show yet.
    if (saved && s?.view?.newer.questions.has(key)) saved.conflict = undefined;
    editDraft((d) => ({
      ...d,
      questions: d.questions.filter((q) => q.key !== key),
    }));
  };

  /**
   * Writes the draft after any pending writes, then closes. Stays open on
   * failure, if a Question still needs a text, if another tab or device has
   * written newer text or deleted the Chapter or its Lecture, and if the draft
   * has changed since the write started.
   * If a write is slow, this gives up on it and all that wait for it, and writes
   * the draft now.
   */
  const save = async () => {
    const s = sessionRef.current;
    if (!s?.view?.canSave) return;
    if (s.isSlow) {
      s.abort.abort();
      s.abort = new AbortController();
      stopSlowTimer(s);
    } else if (s.view.isSaving) return;
    const { signal } = s.abort;
    commit(s, {
      ...s.view,
      isSaving: true,
      saveFailed: false,
      isChangedSinceSave: false,
    });
    try {
      const isBlocked = await enqueue(s, async () => {
        // An auto-save may have persisted a Question after its text was cleared,
        // or found something of another tab that the user has not seen yet.
        if (
          s.view &&
          (s.deleted ||
            findMissingTextKey(s, s.view.draft) ||
            hasNewer(findNewer(s, s.view.draft)))
        ) {
          return true;
        }
        await write(s, signal, { deleteRemoved: true });
        return false;
      });
      // A retry has taken over.
      if (signal.aborted) return;
      const isComplete =
        !isBlocked && !s.deleted && !hasNewer(findNewer(s, s.view.draft));
      commit(s, {
        ...s.view,
        isSaving: false,
        // If it was blocked, an auto-save before it may have failed.
        saveFailed: hasFailedWrites(s),
        isChangedSinceSave: isComplete,
      });
      if (isComplete && !isUnsaved(s)) end(s);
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
            canSave: view.canSave,
            missingTextKey: view.missingTextKey,
            newer: view.newer,
            deleted: view.deleted,
            isSaving: view.isSaving,
            isAutoSaving: view.isAutoSaving,
            isSlow: view.isSlow,
            saveFailed: view.saveFailed,
            isChangedSinceSave: view.isChangedSinceSave,
            isRestored: view.isRestored,
            setTag,
            keepChapter,
            resolveTag,
            resolveQuestion,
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
 * A Chapter whose first save failed or is slow after the user has left the
 * editor, that another tab had deleted by then, or whose editor the page has
 * removed with unsaved changes. `openUnsaved` opens its draft again. Null if
 * there is none.
 */
export function useUnsavedChapter() {
  const s = useSyncExternalStore(subscribeToUnsaved, findUnlistedUnsaved);
  if (!s) return null;
  return {
    lectureId: s.lectureId,
    chapterId: s.chapterId,
    title: s.view?.draft.questions.find(hasText)?.question.trim() ?? '',
    discard: () => discardUnsaved(s),
  };
}
