import { useRef, useState } from 'react';

import type { Chapter } from '@athena/api';

import { newClientKey } from '../utils/clientKey';
import { trpc } from '../utils/trpc';

/**
 * A Question in the Chapter editor. `key` is its identity for the whole
 * editing session and survives the Question being persisted; the persisted
 * id stays inside the editor.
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

interface EditorView {
  draft: ChapterDraft;
  /** The draft as last loaded or auto-saved; `isDirty` compares against it. */
  baseline: ChapterDraft;
  /** Persisted Questions are missing from the draft; `save` deletes them. */
  hasRemoved: boolean;
  /** The first persisted Question without text; it blocks `save`. */
  clearedKey: string | undefined;
  isSaving: boolean;
  saveFailed: boolean;
}

/** One opening of the editor, and what it knows the server holds. */
interface Session {
  /** Null until a new Chapter is created. */
  chapterId: string | null;
  order: number;
  persistedTag: string;
  /** Persisted Questions, by draft key. */
  persisted: Map<string, QuestionContent & { id: string }>;
  /** Null while the Chapter's Questions load. */
  view: EditorView | null;
}

const blankQuestion = (order: number, question = ''): DraftQuestion => ({
  key: newClientKey(),
  question,
  answer: '',
  order,
});

const hasContent = (q: DraftQuestion) => q.question.trim() !== '';

const canSave = ({ draft, hasRemoved, clearedKey }: EditorView) =>
  !clearedKey && (hasRemoved || draft.questions.some(hasContent));

const isDirty = ({ draft, baseline, hasRemoved }: EditorView) =>
  hasRemoved ||
  draft.tag !== baseline.tag ||
  draft.questions.length !== baseline.questions.length ||
  draft.questions.some(
    (q, i) =>
      q.question !== baseline.questions[i].question ||
      q.answer !== baseline.questions[i].answer,
  );

const newSession = (
  chapterId: string | null,
  order: number,
  persistedTag: string,
  view: EditorView | null,
): Session => ({
  chapterId,
  order,
  persistedTag,
  persisted: new Map(),
  view,
});

const freshView = (draft: ChapterDraft): EditorView => ({
  draft,
  baseline: draft,
  hasRemoved: false,
  clearedKey: undefined,
  isSaving: false,
  saveFailed: false,
});

/** Keys of the persisted Questions that are no longer in the draft. */
const removedKeys = (s: Session, draft: ChapterDraft) =>
  [...s.persisted.keys()].filter(
    (key) => !draft.questions.some((q) => q.key === key),
  );

/** Key of the first persisted Question whose text is empty in the draft. */
const findClearedKey = (s: Session, draft: ChapterDraft) =>
  draft.questions.find((q) => !hasContent(q) && s.persisted.has(q.key))?.key;

/**
 * The Chapter editing lifecycle: opening a new or existing Chapter, the
 * draft, auto-save and manual save as one serialized write path, and which
 * draft Question maps to which persisted id.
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
  // Keep the queue across openings, including writes finishing after close.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const [view, setView] = useState<EditorView | null>(null);

  // A closed (or replaced) session keeps writing, but no longer renders.
  const commit = (s: Session, next: EditorView) => {
    s.view = {
      ...next,
      hasRemoved: removedKeys(s, next.draft).length > 0,
      clearedKey: findClearedKey(s, next.draft),
    };
    if (sessionRef.current === s) setView(s.view);
  };

  const begin = (s: Session) => {
    sessionRef.current = s;
    setView(s.view);
  };

  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const run = queueRef.current.then(job);
    queueRef.current = run.catch(() => {});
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
   * Writes the current draft: creates the Chapter if needed, then the Tag and
   * every new or changed Question with content. Only `deleteRemoved` also
   * deletes the persisted Questions that are no longer in the draft, once
   * everything else is written. Returns the draft it wrote, or null when
   * nothing needed writing. Throws if any write failed; the ones that
   * succeeded are remembered, so the next write only retries the rest.
   */
  const write = async (
    s: Session,
    { deleteRemoved }: { deleteRemoved: boolean },
  ): Promise<ChapterDraft | null> => {
    if (!s.view) return null;
    const { draft } = s.view;
    const questions = draft.questions.filter(hasContent);
    const removed = deleteRemoved ? removedKeys(s, draft) : [];
    if (questions.length === 0 && removed.length === 0) return null;

    let created = false;
    if (s.chapterId === null) {
      const chapter = await utils.client.chapters.createChapter.mutate({
        lectureId,
        order: s.order,
        association: draft.tag,
      });
      s.chapterId = chapter.id;
      s.persistedTag = draft.tag;
      created = true;
    }
    const chapterId = s.chapterId;

    const writes: Promise<unknown>[] = [];
    if (draft.tag !== s.persistedTag) {
      writes.push(
        utils.client.chapters.updateChapter
          .mutate({ id: chapterId, association: draft.tag })
          .then(() => {
            s.persistedTag = draft.tag;
          }),
      );
    }
    for (const q of questions) {
      const content = {
        question: q.question.trim(),
        answer: q.answer,
        order: q.order,
      };
      const saved = s.persisted.get(q.key);
      if (!saved) {
        writes.push(
          utils.client.questions.createQuestion
            .mutate({ chapterId, ...content })
            .then(({ id }) => s.persisted.set(q.key, { id, ...content })),
        );
      } else if (
        saved.question !== content.question ||
        saved.answer !== content.answer ||
        saved.order !== content.order
      ) {
        writes.push(
          utils.client.questions.updateQuestion
            .mutate({ id: saved.id, ...content })
            .then(() => s.persisted.set(q.key, { id: saved.id, ...content })),
        );
      }
    }

    // Settle every write before the next job starts, even if one fails.
    let results = await Promise.allSettled(writes);
    // A delete cannot be undone: a save that fails must not have done it.
    if (results.every((r) => r.status === 'fulfilled')) {
      results = await Promise.allSettled(
        removed.map(async (key) => {
          const { id } = s.persisted.get(key)!;
          await utils.client.questions.deleteQuestion.mutate({ id });
          s.persisted.delete(key);
        }),
      );
    }
    const hasWritten = created || writes.length > 0 || removed.length > 0;
    if (hasWritten) void refresh(chapterId);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    return hasWritten ? draft : null;
  };

  const openNew = (order: number, firstQuestion: string) =>
    begin(
      newSession(
        null,
        order,
        '',
        freshView({ tag: '', questions: [blankQuestion(0, firstQuestion)] }),
      ),
    );

  const openExisting = (chapter: Chapter) => {
    const s = newSession(chapter.id, chapter.order, chapter.association, null);
    begin(s);
    void (async () => {
      // A reopened Chapter must observe writes from its previous opening.
      await queueRef.current;
      // Reload the Tag too: the caller's Chapter may predate that write.
      // Keep the existing load-failure fallback (the supplied Tag / blank Question).
      const [chapters, loaded] = await Promise.all([
        utils.chapters.getChapters.fetch({ lectureId }).catch(() => [chapter]),
        utils.questions.getQuestions
          .fetch({ chapterId: chapter.id })
          .catch(() => []),
      ]);
      s.persistedTag =
        chapters.find((c) => c.id === chapter.id)?.association ??
        chapter.association;
      const questions = loaded.map(({ id, question, answer, order }) => {
        const draft = { ...blankQuestion(order, question), answer };
        s.persisted.set(draft.key, { id, question, answer, order });
        return draft;
      });
      commit(
        s,
        freshView({
          tag: s.persistedTag,
          questions: questions.length > 0 ? questions : [blankQuestion(0)],
        }),
      );
    })();
  };

  const close = () => {
    sessionRef.current = null;
    setView(null);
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
    commit(s, {
      ...s.view,
      draft: { ...draft, questions: [...draft.questions, added] },
    });
    enqueue(() => write(s, { deleteRemoved: false })).then(
      (written) => {
        if (!written || !s.view) return;
        commit(s, { ...s.view, baseline: written });
        if (sessionRef.current === s) onAutoSaved?.();
      },
      // ponytail: a failed auto-save stays silent, as before; the next save
      // retries whatever is still missing. Some Questions may be persisted now.
      () => {
        if (s.view) commit(s, s.view);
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
   * failure, and if a persisted Question has no text.
   */
  const save = async () => {
    const s = sessionRef.current;
    if (!s?.view || s.view.isSaving || !canSave(s.view)) return;
    commit(s, { ...s.view, isSaving: true, saveFailed: false });
    try {
      const isBlocked = await enqueue(async () => {
        // An auto-save may have persisted a Question after its text was cleared.
        if (s.view && findClearedKey(s, s.view.draft)) return true;
        await write(s, { deleteRemoved: true });
        return false;
      });
      if (isBlocked) commit(s, { ...s.view, isSaving: false });
      else if (sessionRef.current === s) close();
    } catch {
      if (s.view) commit(s, { ...s.view, isSaving: false, saveFailed: true });
    }
  };

  return {
    openNew,
    openExisting,
    /** The open editor, or null when closed or still loading. */
    edit: view && {
      draft: view.draft,
      isDirty: isDirty(view),
      canSave: canSave(view),
      clearedKey: view.clearedKey,
      isSaving: view.isSaving,
      saveFailed: view.saveFailed,
      setTag,
      updateQuestion,
      addQuestion,
      deleteQuestion,
      save,
      close,
    },
  };
}

export type ChapterEdit = NonNullable<
  ReturnType<typeof useChapterEditor>['edit']
>;
