import Fastify from 'fastify';
import path from 'path';
import { fileURLToPath } from 'url';

import './env.js';

import staticPlugin from '@fastify/static';
import {
  type FastifyTRPCPluginOptions,
  fastifyTRPCPlugin,
} from '@trpc/server/adapters/fastify';

import { type AppRouter, appRouter, createContext } from '@athena/api';
import { scheduleDraft } from '@athena/domain';

import { createDatabase, dataDir } from './db.js';
import {
  createExplorerLessonRepository,
  createGenerationBudget,
  createIllustrationRepository,
  createLessonDraftRepository,
  createPictureProposalRepository,
} from './explorer-repositories.js';
import { createExplorerWorker } from './explorer-worker.js';
import { waitForResponsesOnClose } from './graceful-close.js';
import { runMigrations } from './migration.js';
import { createOpenAiAccess } from './openai-access.js';
import { createOpenAiIllustrator } from './openai-illustrator.js';
import { createOpenAiLessonDrafter } from './openai-lesson-drafter.js';
import { createPictureFiles, registerPictureRoute } from './picture-files.js';
import {
  createChapterSearchQuery,
  createLectureOverviewQuery,
  createQuestionStatsQuery,
} from './queries.js';
import {
  createChapterRepository,
  createLectureRepository,
  createQuestionRepository,
} from './repositories.js';
import { createConfiguredSpeechService } from './tts-provider.js';
import { createUnitOfWork } from './unit-of-work.js';

// Leaves time to close the database before Docker's default 10-second stop
// timeout ends in SIGKILL.
const DRAIN_TIMEOUT_MS = 8_000;

const server = Fastify({
  logger: true,
  forceCloseConnections: true,
});
waitForResponsesOnClose(server, DRAIN_TIMEOUT_MS);

// Ends Explorer's background work.
const explorerStop = new AbortController();
const explorerAccess = createOpenAiAccess(server.log, explorerStop.signal);

async function main() {
  // Open the database and run migrations
  const db = createDatabase();
  runMigrations(db);

  const lectureRepository = createLectureRepository(db);
  const chapterRepository = createChapterRepository(db);
  const questionRepository = createQuestionRepository(db);
  const lectureOverviewQuery = createLectureOverviewQuery(db);
  const chapterSearchQuery = createChapterSearchQuery(db);
  const questionStatsQuery = createQuestionStatsQuery(db);
  const lessonRepository = createExplorerLessonRepository(db);
  const draftRepository = createLessonDraftRepository(db);
  const illustrationRepository = createIllustrationRepository(db);
  const proposalRepository = createPictureProposalRepository(db);
  const pictureFiles = createPictureFiles(path.join(dataDir(), 'explorer'));
  const unitOfWork = createUnitOfWork(db);
  const explorerWorker = createExplorerWorker(
    explorerAccess,
    server.log,
    {
      questionRepository,
      lessonRepository,
      draftRepository,
      illustrationRepository,
      proposalRepository,
      pictureFiles,
      budget: createGenerationBudget(db),
      drafter: createOpenAiLessonDrafter(
        explorerAccess,
        server.log,
        explorerStop.signal,
      ),
      illustrator: createOpenAiIllustrator(
        explorerAccess,
        server.log,
        explorerStop.signal,
      ),
      unitOfWork,
    },
    explorerStop.signal,
  );
  const speechService = createConfiguredSpeechService();

  await server.register(fastifyTRPCPlugin, {
    prefix: '/api/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: createContext({
        lectureRepository,
        chapterRepository,
        questionRepository,
        lectureOverviewQuery,
        chapterSearchQuery,
        questionStatsQuery,
        unitOfWork,
        speechService,
        contentListener: {
          contentChanged: (chapterId) =>
            scheduleDraft(
              { explorerAccess, draftRepository },
              { chapterId, now: Date.now() },
            ),
        },
        explorerAccess,
        lessonRepository,
        draftRepository,
        illustrationRepository,
        proposalRepository,
        pictureFiles,
        explorerWorker,
      }),
      onError({ error, path, req }) {
        // Clients only get a generic message for these (see `errorFormatter`).
        if (error.code === 'INTERNAL_SERVER_ERROR') {
          req.log.error({ err: error, path }, 'tRPC procedure failed');
        }
      },
    } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
  });

  registerPictureRoute(server, pictureFiles, explorerAccess);

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);

  // Serve static files from the 'public' directory
  // In Docker, we will copy the React build to 'public' relative to this script's execution context
  // Unknown paths get a 404: the web app uses hash routes, so it only ever loads from '/'
  await server.register(staticPlugin, {
    root: path.join(__dirname, '../public'),
    prefix: '/',
  });

  await server.listen({ port: 4000, host: '0.0.0.0' });
  console.log('Server running on http://localhost:4000');

  // In the background: the app must start with or without Explorer.
  void explorerAccess.start().then(() => explorerWorker.start());

  return db;
}

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  server.log.info(`Received ${signal}, shutting down`);

  try {
    const db = await startup;
    // Before the database closes: background work must not write any more.
    explorerStop.abort();
    await server.close();
    db.close();
    server.log.info('Shutdown complete');
    process.exit(0);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
}

// Listen before main() starts, because the migrations block until they are done.
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

const startup = main();

startup.catch((err) => {
  server.log.error(err);
  process.exit(1);
});
