import { expect, it, vi } from 'vitest';

import { fetchRequestHandler } from '@trpc/server/adapters/fetch';

import { type AppContext, appRouter } from '@athena/api';

it('does not send the message of an unexpected error to the client', async () => {
  const speechService = {
    isConfigured: () => true,
    synthesize: vi
      .fn()
      .mockRejectedValue(new Error('upstream said: tts@project.example')),
  };

  const response = await fetchRequestHandler({
    endpoint: '/api/trpc',
    router: appRouter,
    req: new Request('http://localhost/api/trpc/speech.synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hi', language: 'en' }),
    }),
    // Only the speech service is reached by this procedure.
    createContext: () => ({ speechService }) as unknown as AppContext,
  });

  const body = (await response.json()) as { error: { message: string } };
  expect(response.status).toBe(500);
  expect(speechService.synthesize).toHaveBeenCalledOnce();
  expect(body.error.message).toBe('Internal server error');
});
