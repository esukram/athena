import type { FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';

/**
 * Makes `server.close()` wait until all running responses are fully sent, or
 * until `timeoutMs` has passed. Requests that arrive while it waits get a 503.
 *
 * Fastify's own close is not enough: Node cuts off a response that is written
 * but still on its way to a slow client, and a keep-alive connection that was
 * busy when the close began stays open for another 72 seconds.
 *
 * Create the server with `forceCloseConnections: true`, so that Fastify drops
 * the remaining connections after the wait.
 */
export function waitForResponsesOnClose(
  server: FastifyInstance,
  timeoutMs: number,
): void {
  const running = new Set<ServerResponse>();

  server.server.on('request', (_req, res) => {
    running.add(res);
    // 'close' also fires when the client disconnects early.
    res.once('close', () => running.delete(res));
  });

  server.addHook('preClose', async () => {
    const allSent = Promise.all(
      [...running].map((res) => new Promise((done) => res.once('close', done))),
    );
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise((done) => {
      timer = setTimeout(done, timeoutMs);
    });

    await Promise.race([allSent, timeout]);
    clearTimeout(timer);

    if (running.size > 0) {
      server.log.warn(
        `Cutting off ${running.size} request(s) still running after ${timeoutMs} ms`,
      );
    }
  });
}
