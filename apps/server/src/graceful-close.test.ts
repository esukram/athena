import Fastify from 'fastify';
import { once } from 'node:events';
import net, { type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { waitForResponsesOnClose } from './graceful-close.js';

const LARGE_BODY = 'x'.repeat(30_000_000);

let cleanup: (() => void)[] = [];

afterEach(() => {
  cleanup.forEach((fn) => fn());
  cleanup = [];
});

async function startServer(timeoutMs: number) {
  const server = Fastify({ forceCloseConnections: true });
  waitForResponsesOnClose(server, timeoutMs);
  server.get('/fast', async () => 'fast');
  server.get('/slow', async () => {
    await sleep(300);
    return 'slow';
  });
  server.get('/large', async () => LARGE_BODY);
  server.get('/stuck', () => new Promise(() => {}));
  await server.listen({ port: 0, host: '127.0.0.1' });
  return server;
}

/** Sends a request on a raw keep-alive connection that the client never closes. */
async function openConnection(
  server: Awaited<ReturnType<typeof startServer>>,
  url: string,
) {
  const { port } = server.server.address() as AddressInfo;
  const requestSeen = once(server.server, 'request');
  const socket = net.connect(port, '127.0.0.1');
  cleanup.push(() => socket.destroy());
  socket.write(`GET ${url} HTTP/1.1\r\nHost: test\r\n\r\n`);
  await requestSeen;
  return socket;
}

async function readUntilClosed(socket: net.Socket) {
  let received = '';
  socket.on('data', (chunk) => (received += chunk.toString()));
  socket.resume();
  await once(socket, 'close');
  return received;
}

describe('waitForResponsesOnClose', () => {
  it('finishes a running request and is not held up by keep-alive connections', async () => {
    const server = await startServer(5_000);
    const idle = await openConnection(server, '/fast');
    await once(idle, 'data');
    const response = readUntilClosed(await openConnection(server, '/slow'));

    const startedAt = Date.now();
    await server.close();

    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(await response).toMatch(/200 OK[^]*slow$/);
  });

  it('sends a large response completely to a slow client', async () => {
    const server = await startServer(5_000);
    const socket = await openConnection(server, '/large');
    socket.pause();
    await sleep(100);

    const closed = server.close();
    await sleep(100);
    const received = await readUntilClosed(socket);
    await closed;

    expect(received.endsWith(LARGE_BODY)).toBe(true);
  });

  it('cuts off a request that outlasts the timeout', async () => {
    const server = await startServer(100);
    const response = readUntilClosed(await openConnection(server, '/stuck'));

    await server.close();

    expect(await response).toBe('');
  });
});
