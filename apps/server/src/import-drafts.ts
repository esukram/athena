import fs from 'node:fs';
import { z } from 'zod';

import './env.js';

import { importDraft } from '@athena/domain';

import { createDatabase } from './db.js';
import {
  createExplorerLessonRepository,
  createLessonDraftRepository,
} from './explorer-repositories.js';
import { createChapterRepository } from './repositories.js';
import { createUnitOfWork } from './unit-of-work.js';

/**
 * Loads intros written elsewhere as Explorer drafts, all or none:
 *
 *   node dist/import-drafts.js <file.json>
 *
 * Start the server once before, it creates the tables. It may keep running.
 */
const introsSchema = z.array(
  z.object({
    chapterId: z.string(),
    title: z.string().trim().min(1).max(80),
    intro: z.string().trim().min(1).max(600),
    cards: z.array(z.object({ question: z.string(), answer: z.string() })),
  }),
);

const file = process.argv[2];
if (!file) {
  console.error('Usage: node dist/import-drafts.js <file.json>');
  process.exit(1);
}

const intros = introsSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
const db = createDatabase();
const deps = {
  chapterRepository: createChapterRepository(db),
  lessonRepository: createExplorerLessonRepository(db),
  draftRepository: createLessonDraftRepository(db),
};
const count = { imported: 0, 'unknown-chapter': 0, 'kept-existing': 0 };
createUnitOfWork(db).run(() => {
  for (const intro of intros) count[importDraft(deps, intro)]++;
});
db.close();
console.log(
  `${count.imported} imported, ${count['kept-existing']} skipped because the chapter already has an intro or draft, ${count['unknown-chapter']} skipped because the chapter does not exist`,
);
