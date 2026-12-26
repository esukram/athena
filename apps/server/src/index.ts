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

import { createDatabase } from './db.js';
import { waitForResponsesOnClose } from './graceful-close.js';
import { runMigrations } from './migration.js';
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
  const unitOfWork = createUnitOfWork(db);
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
      }),
      onError({ error, path, req }) {
        // Clients only get a generic message for these (see `errorFormatter`).
        if (error.code === 'INTERNAL_SERVER_ERROR') {
          req.log.error({ err: error, path }, 'tRPC procedure failed');
        }
      },
    } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
  });

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);

  // Serve static files from the 'public' directory
  // In Docker, we will copy the React build to 'public' relative to this script's execution context
  await server.register(staticPlugin, {
    root: path.join(__dirname, '../public'),
    prefix: '/',
  });

  // SPA fallback: Send index.html for any request that doesn't match an API route or static file
  server.setNotFoundHandler((req, reply) => {
    if (req.raw.url?.startsWith('/api')) {
      reply.code(404).send({
        message: 'Endpoint not found',
        error: 'Not Found',
        statusCode: 404,
      });
      return;
    }
    reply.sendFile('index.html');
  });

  await server.listen({ port: 4000, host: '0.0.0.0' });
  console.log('Server running on http://localhost:4000');

  return db;
}

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  server.log.info(`Received ${signal}, shutting down`);

  try {
    const db = await startup;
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
