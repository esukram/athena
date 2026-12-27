import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type { ExplorerStatus } from '@athena/domain';

import { createPictureFiles, registerPictureRoute } from './picture-files.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pictures-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true }));

it('serves stored pictures, and nothing else, while Explorer is available', async () => {
  let status: ExplorerStatus = 'paused';
  const files = createPictureFiles(path.join(dir, 'explorer'));
  const server = Fastify();
  registerPictureRoute(server, files, { status: () => status });
  const get = (name: string) =>
    server.inject(`/api/explorer/pictures/${name}.webp`);

  const id = randomUUID();
  fs.writeFileSync(path.join(dir, 'secret.webp'), 'secret');
  await files.save(id, new Uint8Array([1, 2]));

  const found = await get(id);
  expect(found.statusCode).toBe(200);
  expect(found.headers['content-type']).toBe('image/webp');
  expect([...found.rawPayload]).toEqual([1, 2]);
  for (const name of [randomUUID(), '..%2Fsecret', 'secret']) {
    expect((await get(name)).statusCode).toBe(404);
  }

  status = 'off';
  expect((await get(id)).statusCode).toBe(404);
  await files.delete(id);
  expect(fs.readdirSync(path.join(dir, 'explorer'))).toEqual([]);
});
