import * as sdk from 'microsoft-cognitiveservices-speech-sdk';
import { createHash } from 'node:crypto';
import { type IncomingMessage, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSpeechService } from './speech.js';

let cleanup: (() => void)[] = [];

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  cleanup.forEach((fn) => fn());
  cleanup = [];
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Creates the service with `azure` answering the SDK's WebSocket request. */
async function createService(
  azure: (req: IncomingMessage, socket: Duplex) => void,
) {
  const server = createServer();
  server.on('upgrade', (req, socket) => {
    cleanup.push(() => socket.destroy());
    azure(req, socket);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  cleanup.push(() => server.close());
  const { port } = server.address() as AddressInfo;

  vi.stubEnv('SPEECH_KEY', 'key');
  vi.spyOn(sdk.SpeechConfig, 'fromSubscription').mockImplementation((key) =>
    sdk.SpeechConfig.fromHost(new URL(`ws://127.0.0.1:${port}`), key),
  );

  const service = createSpeechService();
  if (!service) throw new Error('Service was not created');
  return service;
}

/** Accepts the WebSocket connection, see RFC 6455, section 4.2.2. */
function acceptConnection(req: IncomingMessage, socket: Duplex) {
  const accept = createHash('sha1')
    .update(
      `${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
    )
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
}

describe('Azure speech synthesis', () => {
  it('times out and closes the synthesizer when it is never answered', async () => {
    const close = vi.spyOn(sdk.SpeechSynthesizer.prototype, 'close');
    const requested = Promise.withResolvers<void>();
    const service = await createService((req, socket) => {
      acceptConnection(req, socket);
      socket.on('data', () => requested.resolve());
    });

    const result = service.synthesize('Hi', 'en');
    const settled = vi.fn();
    result.then(settled, settled);
    await requested.promise;

    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    await expect(result).rejects.toThrow(
      'Azure speech synthesis timed out after 30 seconds',
    );
    expect(close).toHaveBeenCalledOnce();
  });

  it('times out when the connection is never accepted', async () => {
    const requested = Promise.withResolvers<void>();
    const service = await createService(() => requested.resolve());

    const result = expect(service.synthesize('Hi', 'en')).rejects.toThrow(
      'timed out',
    );
    await requested.promise;
    await vi.advanceTimersByTimeAsync(30_000);

    await result;
  });

  // A timer left behind would close the synthesizer twice. The SDK throws then,
  // and an error thrown in a timer stops the server.
  it('stops the timer when the synthesis fails earlier', async () => {
    const service = await createService(() => {});

    await expect(
      service.synthesize('<audio src="x"/>', 'en', 'ssml'),
    ).rejects.toThrow('Disallowed SSML tag');

    expect(vi.getTimerCount()).toBe(0);
  });
});
