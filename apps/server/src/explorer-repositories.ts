import { type Database } from 'better-sqlite3';

import type {
  ExplorerLesson,
  ExplorerLessonRepository,
  GenerationBudget,
  Illustration,
  IllustrationRepository,
  LessonDraft,
  LessonDraftRepository,
  PaidWork,
  PictureProposal,
  PictureProposalRepository,
} from '@athena/domain';

export function createExplorerLessonRepository(
  db: Database,
): ExplorerLessonRepository {
  return {
    getByChapterId: (chapterId) =>
      db
        .prepare('SELECT * FROM explorer_lessons WHERE chapterId = ?')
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
    save: (lesson) => {
      db.prepare(
        `INSERT OR REPLACE INTO explorer_lessons
           (chapterId, title, intro, sourceText, illustrationId)
         VALUES (@chapterId, @title, @intro, @sourceText, @illustrationId)`,
      ).run(lesson);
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
             WHERE c.lectureId = ?`,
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

type IllustrationRow = Omit<Illustration, 'labels' | 'isAccepted'> & {
  labels: string;
  isAccepted: 0 | 1;
};

const toIllustration = (row: IllustrationRow): Illustration => ({
  ...row,
  labels: JSON.parse(row.labels) as Illustration['labels'],
  isAccepted: row.isAccepted === 1,
});

export function createIllustrationRepository(
  db: Database,
): IllustrationRepository {
  return {
    getById: (id) => {
      const row = db
        .prepare('SELECT * FROM explorer_illustrations WHERE id = ?')
        .get(id) as IllustrationRow | undefined;
      return row && toIllustration(row);
    },
    getAccepted: () =>
      (
        db
          .prepare(
            'SELECT * FROM explorer_illustrations WHERE isAccepted = 1 ORDER BY rowid',
          )
          .all() as IllustrationRow[]
      ).map(toIllustration),
    getOrphanedIds: () =>
      db
        .prepare(
          `SELECT id FROM explorer_illustrations WHERE isAccepted = 0
           AND id NOT IN (SELECT illustrationId FROM explorer_picture_proposals
                          WHERE illustrationId IS NOT NULL)`,
        )
        .pluck()
        .all() as string[],
    countPlaces: (id) =>
      db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM explorer_lessons WHERE illustrationId = @id)
                + (SELECT COUNT(*) FROM explorer_question_pictures WHERE illustrationId = @id)`,
        )
        .pluck()
        .get({ id }) as number,
    getIdForQuestion: (questionId) =>
      (db
        .prepare(
          'SELECT illustrationId FROM explorer_question_pictures WHERE questionId = ?',
        )
        .pluck()
        .get(questionId) as string | undefined) ?? null,
    setForQuestion: (questionId, id) => {
      if (id === null) {
        db.prepare(
          'DELETE FROM explorer_question_pictures WHERE questionId = ?',
        ).run(questionId);
        return;
      }
      db.prepare(
        `INSERT OR REPLACE INTO explorer_question_pictures
           (questionId, illustrationId) VALUES (?, ?)`,
      ).run(questionId, id);
    },
    save: (illustration) => {
      // Lessons refer to the row, so it is updated in place.
      db.prepare(
        `INSERT INTO explorer_illustrations (id, alt, labels, prompt, isAccepted)
         VALUES (@id, @alt, @labels, @prompt, @isAccepted)
         ON CONFLICT (id) DO UPDATE SET alt = excluded.alt,
           labels = excluded.labels, isAccepted = excluded.isAccepted`,
      ).run({
        ...illustration,
        labels: JSON.stringify(illustration.labels),
        isAccepted: illustration.isAccepted ? 1 : 0,
      });
    },
    delete: (id) =>
      db.prepare('DELETE FROM explorer_illustrations WHERE id = ?').run(id)
        .changes > 0,
  };
}

type ProposalRow = Omit<
  PictureProposal,
  'isNewWanted' | 'isBulk' | 'isPainting' | 'plan'
> & {
  isNewWanted: 0 | 1;
  isBulk: 0 | 1;
  isPainting: 0 | 1;
  plan: string | null;
};

const toProposal = (row: ProposalRow): PictureProposal => ({
  ...row,
  isNewWanted: row.isNewWanted === 1,
  isBulk: row.isBulk === 1,
  isPainting: row.isPainting === 1,
  plan:
    row.plan === null
      ? null
      : (JSON.parse(row.plan) as PictureProposal['plan']),
});

export function createPictureProposalRepository(
  db: Database,
): PictureProposalRepository {
  const one = (sql: string, ...params: (string | number | null)[]) => {
    const row = db.prepare(sql).get(...params) as ProposalRow | undefined;
    return row && toProposal(row);
  };
  return {
    getByPlace: ({ chapterId, questionId }) =>
      one(
        `SELECT * FROM explorer_picture_proposals
         WHERE chapterId = ? AND questionId IS ?`,
        chapterId,
        questionId,
      ),
    getByLectureId: (lectureId) =>
      (
        db
          .prepare(
            `SELECT p.* FROM explorer_picture_proposals p
             JOIN chapters c ON c.id = p.chapterId WHERE c.lectureId = ?`,
          )
          .all(lectureId) as ProposalRow[]
      ).map(toProposal),
    getNextDue: (now, isBulkOnly = false) =>
      one(
        // Those asked for together are due at once: in the order of the cards.
        `SELECT * FROM explorer_picture_proposals
         WHERE dueAt <= ? AND isBulk >= ? ORDER BY dueAt, rowid LIMIT 1`,
        now,
        isBulkOnly ? 1 : 0,
      ),
    getPainting: () =>
      (
        db
          .prepare(
            'SELECT * FROM explorer_picture_proposals WHERE isPainting = 1',
          )
          .all() as ProposalRow[]
      ).map(toProposal),
    save: (proposal) => {
      db.prepare(
        `INSERT OR REPLACE INTO explorer_picture_proposals
           (chapterId, questionId, dueAt, isNewWanted, isBulk, plan, blockedPrompt, isPainting, illustrationId, error)
         VALUES
           (@chapterId, @questionId, @dueAt, @isNewWanted, @isBulk, @plan, @blockedPrompt, @isPainting, @illustrationId, @error)`,
      ).run({
        ...proposal,
        isNewWanted: proposal.isNewWanted ? 1 : 0,
        isBulk: proposal.isBulk ? 1 : 0,
        isPainting: proposal.isPainting ? 1 : 0,
        plan: proposal.plan && JSON.stringify(proposal.plan),
      });
    },
    delete: ({ chapterId, questionId }) =>
      db
        .prepare(
          `DELETE FROM explorer_picture_proposals
           WHERE chapterId = ? AND questionId IS ?`,
        )
        .run(chapterId, questionId).changes > 0,
  };
}

const DAILY_LIMIT: Record<PaidWork, number> = { text: 50, picture: 20 };

/** `EXPLORER_PICTURES_PER_DAY`, if it is a whole number. */
const picturesPerDay = (value: string | undefined): number =>
  value && /^\d+$/.test(value.trim()) ? Number(value) : DAILY_LIMIT.picture;

/** The budget survives a restart; a new day (UTC) starts a new one. */
export function createGenerationBudget(
  db: Database,
  limits: Record<PaidWork, number> = {
    ...DAILY_LIMIT,
    picture: picturesPerDay(process.env.EXPLORER_PICTURES_PER_DAY),
  },
): GenerationBudget {
  const today = () => new Date().toISOString().slice(0, 10);
  return {
    take: (kind) =>
      limits[kind] > 0 &&
      db
        .prepare(
          `INSERT INTO explorer_usage (day, kind, calls) VALUES (?, ?, 1)
           ON CONFLICT (day, kind) DO UPDATE SET calls = calls + 1 WHERE calls < ?`,
        )
        .run(today(), kind, limits[kind]).changes > 0,
    giveBack: (kind) => {
      db.prepare(
        'UPDATE explorer_usage SET calls = calls - 1 WHERE day = ? AND kind = ? AND calls > 0',
      ).run(today(), kind);
    },
  };
}
