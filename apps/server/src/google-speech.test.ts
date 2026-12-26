import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import { type RequestListener, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createGoogleSpeechService } from './google-speech.js';

const TOKEN_PATH = '/token';
const AUDIO = Buffer.from('mp3').toString('base64');

let cleanup: (() => void)[] = [];

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  cleanup.forEach((fn) => fn());
  cleanup = [];
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Creates the service with `google` answering in place of Google's servers. */
async function createService(google: RequestListener) {
  const server = createServer(google);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  cleanup.push(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'google-speech-'));
  cleanup.push(() => fs.rmSync(dir, { recursive: true }));
  const credentials = path.join(dir, 'service-account.json');
  fs.writeFileSync(
    credentials,
    JSON.stringify({
      client_email: 'tts@project.example',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      token_uri: `${origin}${TOKEN_PATH}`,
    }),
  );
  vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', credentials);

  const realFetch = fetch;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    realFetch(new URL(new URL(url).pathname, origin), init),
  );

  const service = createGoogleSpeechService();
  if (!service) throw new Error('Service was not created');
  return service;
}

/** Makes the time limit pass after 200 ms. The spy records the real limit. */
function shortenTimeout() {
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  return vi
    .spyOn(AbortSignal, 'timeout')
    .mockImplementation(() => realTimeout(200));
}

describe('Google speech synthesis', () => {
  const token = JSON.stringify({ access_token: 'token', expires_in: 3600 });
  const audio = JSON.stringify({ audioContent: AUDIO });
  // Two chunks, because one holds at most 4800 bytes.
  const longText = 'A short sentence. '.repeat(400);

  it('joins the audio of all chunks', async () => {
    const service = await createService((req, res) => {
      res.end(req.url === TOKEN_PATH ? token : audio);
    });

    const result = await service.synthesize(longText, 'en');

    expect(Buffer.from(result.audioData, 'base64').toString()).toBe('mp3mp3');
  });

  it('times out when the token request is never answered', async () => {
    const timeout = shortenTimeout();
    const service = await createService(() => {});

    await expect(service.synthesize('Hi', 'en')).rejects.toThrow(
      'Google speech synthesis timed out after 30 seconds',
    );
    expect(timeout).toHaveBeenCalledExactlyOnceWith(30_000);
  });

  it('times out when a later chunk is never answered', async () => {
    const timeout = shortenTimeout();
    let chunks = 0;
    const service = await createService((req, res) => {
      if (req.url === TOKEN_PATH) res.end(token);
      else if (++chunks === 1) res.end(audio);
    });

    await expect(service.synthesize(longText, 'en')).rejects.toThrow(
      'timed out',
    );
    expect(chunks).toBe(2);
    // One limit for the whole synthesis, not a new one per chunk.
    expect(timeout).toHaveBeenCalledOnce();
  });

  it('times out when an answer starts but never ends', async () => {
    shortenTimeout();
    const service = await createService((req, res) => {
      if (req.url === TOKEN_PATH) res.end(token);
      else res.write('{"audioContent":"');
    });

    await expect(service.synthesize('Hi', 'en')).rejects.toThrow('timed out');
  });

  it('reports an error from Google as it is', async () => {
    const service = await createService((req, res) => {
      if (req.url === TOKEN_PATH) res.end(token);
      else res.writeHead(429).end('quota exceeded');
    });

    await expect(service.synthesize('Hi', 'en')).rejects.toThrow(
      'Google speech synthesis failed: 429 Too Many Requests - quota exceeded',
    );
  });
});
