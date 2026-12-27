import { type Database } from 'better-sqlite3';

import type { ExplorerLesson, ExplorerLessonRepository } from '@athena/domain';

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
