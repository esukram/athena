import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GenerationError } from '@athena/domain';

import { loggableCause } from './openai-errors.js';
import { createOpenAiIllustrator } from './openai-illustrator.js';

const fetchMock =
  vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const illustrator = createOpenAiIllustrator(
  { apiKey: () => 'sk-proj-secret' },
  { info: vi.fn() },
  new AbortController().signal,
);

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: {
        'content-type': 'application/json',
        'x-request-id': 'req_1',
      },
    }),
  );

const paintAndFail = async (): Promise<GenerationError> => {
  const error: unknown = await illustrator
    .paint('Anatomical teaching model of a breast')
    .catch((cause: unknown) => cause);
  if (!(error instanceof GenerationError)) throw new Error('did not fail');
  return error;
};

describe('OpenAI illustrator', () => {
  it('states the medical purpose and asks for the less strict filter', async () => {
    answer(200, { created: 1, data: [{ b64_json: 'AAAA' }] });

    await illustrator.paint('Anatomical teaching model of a breast');

    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.moderation).toBe('low');
    expect(body.prompt).toMatch(/pathology course at a medical school/);
    expect(body.prompt).toContain('Anatomical teaching model of a breast');
  });

  it('says why a picture was refused, without the message of the provider', async () => {
    answer(400, {
      error: {
        type: 'image_generation_user_error',
        code: 'moderation_blocked',
        message: 'Rejected by the safety system: sk-proj-secret, breast',
        moderation_details: {
          moderation_stage: 'output',
          categories: ['sexual'],
        },
      },
    });

    expect(loggableCause(await paintAndFail())).toEqual({
      reason: 'refused',
      cause: 'AI_APICallError',
      status: 400,
      requestId: 'req_1',
      stage: 'output',
      categories: ['sexual'],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still reports a refusal that comes without details', async () => {
    answer(400, {
      error: { type: 'x', code: 'moderation_blocked', message: 'x' },
    });

    expect(loggableCause(await paintAndFail())).toEqual({
      reason: 'refused',
      cause: 'AI_APICallError',
      status: 400,
      requestId: 'req_1',
    });
  });
});
