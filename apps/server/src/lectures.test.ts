import Database from 'better-sqlite3';
import { expect, it } from 'vitest';

import { type AppContext, appRouter } from '@athena/api';

import { runMigrations } from './migration.js';
import { createLectureRepository } from './repositories.js';

it('answers a missing lecture with null, not with a missing value', async () => {
  const db = new Database(':memory:');
  runMigrations(db);
  const api = appRouter.createCaller({
    lectureRepository: createLectureRepository(db),
  } as Partial<AppContext> as AppContext);

  expect(await api.lectures.getLecture({ id: 'missing' })).toBeNull();
});
