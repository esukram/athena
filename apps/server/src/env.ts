import * as dotenv from 'dotenv';
import path from 'node:path';

/**
 * Loads `.env` files into `target` without overwriting existing values.
 *
 * Precedence (highest to lowest):
 * 1. Existing environment variables (e.g. shell / container env)
 * 2. `<cwd>/.env` (`apps/server/.env` in local dev, `/app/.env` in Docker)
 * 3. `<cwd>/../../.env` (monorepo root `.env` under `pnpm dev`, matching
 *    `db.ts`; resolves to `/.env` in Docker where `WORKDIR` is `/app`, which
 *    does not exist and is harmlessly ignored by `dotenv`)
 */
export function loadEnv(
  cwd: string = process.cwd(),
  target: dotenv.DotenvPopulateInput = process.env,
): void {
  dotenv.config({
    path: [path.join(cwd, './.env'), path.join(cwd, '../../.env')],
    processEnv: target,
  });
}

loadEnv();
