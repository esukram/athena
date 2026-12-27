import type { FastifyInstance } from 'fastify';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { ExplorerAccess, PictureFiles } from '@athena/domain';

/** The ids are UUIDs, so no other name ever becomes part of a path. */
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export interface PictureStore extends PictureFiles {
  read(illustrationId: string): Promise<Buffer | undefined>;
}

export function createPictureFiles(dir: string): PictureStore {
  const fileOf = (id: string) => {
    if (!ID.test(id)) throw new Error('Invalid picture id');
    return path.join(dir, `${id}.webp`);
  };
  return {
    save: async (id, image) => {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(fileOf(id), image);
    },
    delete: (id) => fs.rm(fileOf(id), { force: true }),
    read: (id) =>
      ID.test(id)
        ? fs.readFile(fileOf(id)).catch(() => undefined)
        : Promise.resolve(undefined),
  };
}

/** A picture never changes: a new one gets a new id. So browsers may keep it. */
export function registerPictureRoute(
  server: FastifyInstance,
  files: PictureStore,
  access: ExplorerAccess,
): void {
  server.get<{ Params: { id: string } }>(
    '/api/explorer/pictures/:id.webp',
    async (request, reply) => {
      const image =
        access.status() === 'off'
          ? undefined
          : await files.read(request.params.id);
      if (!image) return reply.callNotFound();
      return reply
        .type('image/webp')
        .header('Cache-Control', 'private, max-age=31536000, immutable')
        .send(image);
    },
  );
}
