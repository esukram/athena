import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadEnv } from './env.js';

describe('loadEnv', () => {
  let rootDir: string;
  let serverDir: string;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'athena-env-'));
    serverDir = path.join(rootDir, 'apps', 'server');
    fs.mkdirSync(serverDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it('prefers shell env over cwd .env over monorepo-root .env', () => {
    fs.writeFileSync(
      path.join(rootDir, '.env'),
      [
        'SHARED_ALL=from-root',
        'LOCAL_AND_ROOT=from-root',
        'ROOT_ONLY=from-root',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(serverDir, '.env'),
      [
        'SHARED_ALL=from-local',
        'LOCAL_AND_ROOT=from-local',
        'LOCAL_ONLY=from-local',
      ].join('\n'),
    );

    const env: Record<string, string | undefined> = {
      SHARED_ALL: 'from-shell',
    };

    loadEnv(serverDir, env);

    expect(env).toEqual({
      SHARED_ALL: 'from-shell',
      LOCAL_AND_ROOT: 'from-local',
      LOCAL_ONLY: 'from-local',
      ROOT_ONLY: 'from-root',
    });
  });

  it('loads monorepo-root .env when cwd .env is missing', () => {
    fs.writeFileSync(path.join(rootDir, '.env'), 'ROOT_ONLY=from-root\n');

    const env: Record<string, string | undefined> = {};
    loadEnv(serverDir, env);

    expect(env).toEqual({ ROOT_ONLY: 'from-root' });
  });

  it('loads cwd .env when monorepo-root .env is missing', () => {
    fs.writeFileSync(path.join(serverDir, '.env'), 'LOCAL_ONLY=from-local\n');

    const env: Record<string, string | undefined> = {};
    loadEnv(serverDir, env);

    expect(env).toEqual({ LOCAL_ONLY: 'from-local' });
  });

  it('tolerates both .env files being missing', () => {
    const env: Record<string, string | undefined> = { EXISTING: 'keep' };

    expect(() => loadEnv(serverDir, env)).not.toThrow();
    expect(env).toEqual({ EXISTING: 'keep' });
  });
});
