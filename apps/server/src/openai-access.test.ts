import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  IMAGE_MODEL,
  TEXT_MODEL,
  createOpenAiAccess,
  retryDelayMs,
} from './openai-access.js';

const KEY = 'sk-proj-secret';
const log = { info: vi.fn(), warn: vi.fn() };
const fetchMock =
  vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
let stop: AbortController;
let access: ReturnType<typeof createOpenAiAccess>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('OPENAI_API_KEY', KEY);
  vi.stubEnv('OPENAI_API_KEY_FILE', undefined);
  stop = new AbortController();
  access = createOpenAiAccess(log, stop.signal);
});

afterEach(() => {
  stop.abort();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

const answer = (status: number, body: unknown = {}, headers = {}) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers }));
const logged = () =>
  JSON.stringify([...log.info.mock.calls, ...log.warn.mock.calls]);

describe('OpenAI access', () => {
  it('is off without a key, says so, and asks nobody', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');

    await access.start();

    expect(access.status()).toBe('off');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logged()).toContain('Explorer is off: no OpenAI API key');
  });

  it('is off when the key file cannot be read', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_FILE', '/missing/key');

    await access.start();

    expect(access.status()).toBe('off');
    expect(logged()).toContain('Failed to read OPENAI_API_KEY_FILE');
  });

  it('is ready once both models are found with the key from a file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openai-key-'));
    fs.writeFileSync(path.join(dir, 'key'), `${KEY}\n`);
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_FILE', path.join(dir, 'key'));
    fetchMock.mockImplementation(() => answer(200));

    const started = access.start();
    expect(access.status()).toBe('checking');
    await started;
    fs.rmSync(dir, { recursive: true });

    expect(access.status()).toBe('ready');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `https://api.openai.com/v1/models/${TEXT_MODEL}`,
      `https://api.openai.com/v1/models/${IMAGE_MODEL}`,
    ]);
    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      Authorization: `Bearer ${KEY}`,
    });
  });

  it.each([
    [
      'an invalid key',
      401,
      {
        error: {
          message: `Incorrect API key provided: ${KEY}`,
          code: 'invalid_api_key',
        },
      },
      'invalid_api_key',
    ],
    [
      'a missing permission',
      403,
      {
        error:
          'Insufficient permissions. Missing scopes: api.model.read. Check',
      },
      'missing permission api.model.read',
    ],
    [
      'an unavailable model',
      404,
      { error: { message: 'No such model', code: 'model_not_found' } },
      'model_not_found',
    ],
  ])(
    'stays off after %s and never logs the key',
    async (_case, status, body, reason) => {
      fetchMock
        .mockImplementationOnce(() => answer(200))
        .mockImplementationOnce(() => answer(status, body));

      await access.start();
      await vi.advanceTimersByTimeAsync(60 * 60_000);

      expect(access.status()).toBe('off');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(logged()).toContain(reason);
      expect(logged()).not.toContain(KEY);
    },
  );

  it.each([
    ['OpenAI cannot be reached', () => Promise.reject(new TypeError('fetch'))],
    ['OpenAI has a problem', () => answer(503)],
    ['requests are limited', () => answer(429)],
  ])('is paused while %s, and ready after a later check', async (_c, reply) => {
    fetchMock.mockImplementation(reply);
    await access.start();
    expect(access.status()).toBe('paused');

    fetchMock.mockImplementation(() => answer(200));
    await vi.advanceTimersByTimeAsync(45_000);
    expect(access.status()).toBe('ready');
  });

  it('turns off when a later check finds the key rejected', async () => {
    fetchMock.mockImplementation(() => answer(503));
    await access.start();

    fetchMock.mockImplementation(() => answer(401));
    await vi.advanceTimersByTimeAsync(45_000);
    expect(access.status()).toBe('off');
  });

  it('waits as long as OpenAI asks, and stops checking on shutdown', async () => {
    fetchMock.mockImplementation(() =>
      answer(429, {}, { 'retry-after': '120' }),
    );
    await access.start();

    await vi.advanceTimersByTimeAsync(119_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    stop.abort();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe('retryDelayMs', () => {
  it('doubles from 30 seconds, adds up to half, and stops at 15 minutes', () => {
    const seconds = (random: number) =>
      [0, 1, 2, 3, 4, 5, 50].map((n) => retryDelayMs(n, () => random) / 1000);
    expect(seconds(0)).toEqual([30, 60, 120, 240, 480, 900, 900]);
    expect(seconds(1)).toEqual([45, 90, 180, 360, 720, 900, 900]);
  });
});
