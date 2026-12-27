import { type Database } from 'better-sqlite3';

import type {
  ExplorerLesson,
  ExplorerLessonRepository,
  GenerationBudget,
  LessonDraft,
  LessonDraftRepository,
} from '@athena/domain';

export function createExplorerLessonRepository(
  db: Database,
): ExplorerLessonRepository {
  return {
    getByChapterId: (chapterId) =>
      db
        .prepare(
          'SELECT chapterId, title, intro, sourceText FROM explorer_lessons WHERE chapterId = ?',
        )
        .get(chapterId) as ExplorerLesson | undefined,
    getTitlesByLectureId: (lectureId) => {
      const rows = db
        .prepare(
          `SELECT l.chapterId, l.title FROM explorer_lessons l
           JOIN chapters c ON c.id = l.chapterId WHERE c.lectureId = ?`,
        )
        .all(lectureId) as Pick<ExplorerLesson, 'chapterId' | 'title'>[];
      return Object.fromEntries(rows.map((r) => [r.chapterId, r.title]));
    },
    save: ({ chapterId, title, intro, sourceText }) => {
      db.prepare(
        `INSERT INTO explorer_lessons (chapterId, title, intro, sourceText)
         VALUES (@chapterId, @title, @intro, @sourceText)
         ON CONFLICT (chapterId) DO UPDATE SET
           title = excluded.title, intro = excluded.intro, sourceText = excluded.sourceText`,
      ).run({ chapterId, title, intro, sourceText });
    },
    delete: (chapterId) =>
      db
        .prepare('DELETE FROM explorer_lessons WHERE chapterId = ?')
        .run(chapterId).changes > 0,
  };
}

type DraftRow = Omit<LessonDraft, 'isRequested' | 'text'> & {
  isRequested: 0 | 1;
  text: string | null;
};

const toDraft = (row: DraftRow): LessonDraft => ({
  ...row,
  isRequested: row.isRequested === 1,
  text:
    row.text === null ? null : (JSON.parse(row.text) as LessonDraft['text']),
});

export function createLessonDraftRepository(
  db: Database,
): LessonDraftRepository {
  return {
    getByChapterId: (chapterId) => {
      const row = db
        .prepare('SELECT * FROM explorer_drafts WHERE chapterId = ?')
        .get(chapterId) as DraftRow | undefined;
      return row && toDraft(row);
    },
    getByLectureId: (lectureId) =>
      (
        db
          .prepare(
            `SELECT d.* FROM explorer_drafts d JOIN chapters c ON c.id = d.chapterId
             WHERE c.lectureId = ? ORDER BY c."order"`,
          )
          .all(lectureId) as DraftRow[]
      ).map(toDraft),
    getNextDue: (now) => {
      const row = db
        .prepare(
          'SELECT * FROM explorer_drafts WHERE dueAt <= ? ORDER BY dueAt LIMIT 1',
        )
        .get(now) as DraftRow | undefined;
      return row && toDraft(row);
    },
    save: (draft) => {
      db.prepare(
        `INSERT OR REPLACE INTO explorer_drafts
           (chapterId, dueAt, isRequested, attempts, text, sourceText, error)
         VALUES
           (@chapterId, @dueAt, @isRequested, @attempts, @text, @sourceText, @error)`,
      ).run({
        ...draft,
        isRequested: draft.isRequested ? 1 : 0,
        text: draft.text && JSON.stringify(draft.text),
      });
    },
    delete: (chapterId) =>
      db
        .prepare('DELETE FROM explorer_drafts WHERE chapterId = ?')
        .run(chapterId).changes > 0,
  };
}

const DAILY_LIMIT = { text: 50 };

/** The budget survives a restart; a new day (UTC) starts a new one. */
export function createGenerationBudget(db: Database): GenerationBudget {
  const today = () => new Date().toISOString().slice(0, 10);
  return {
    take: (kind) =>
      db
        .prepare(
          `INSERT INTO explorer_usage (day, kind, calls) VALUES (?, ?, 1)
           ON CONFLICT (day, kind) DO UPDATE SET calls = calls + 1 WHERE calls < ?`,
        )
        .run(today(), kind, DAILY_LIMIT[kind]).changes > 0,
    giveBack: (kind) => {
      db.prepare(
        'UPDATE explorer_usage SET calls = calls - 1 WHERE day = ? AND kind = ? AND calls > 0',
      ).run(today(), kind);
    },
  };
}
