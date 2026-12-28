import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Question } from '@athena/domain';

import { createOpenAiLessonDrafter } from './openai-lesson-drafter.js';

const fetchMock =
  vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const log = { info: vi.fn() };
const questions = [
  { question: 'Embolie', answer: 'Verstopfung eines Gefäßes' },
] as Question[];
const drafter = createOpenAiLessonDrafter(
  { apiKey: () => 'sk-proj-secret' },
  log,
  new AbortController().signal,
);

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const answer = (status: number, body: unknown, headers = {}) =>
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    }),
  );
const written = (text: unknown) =>
  answer(200, {
    id: 'r1',
    created_at: 1,
    model: 'gpt-6.3-astra',
    output: [
      {
        type: 'message',
        id: 'm1',
        role: 'assistant',
        content: [
          { type: 'output_text', text: JSON.stringify(text), annotations: [] },
        ],
      },
    ],
    usage: { input_tokens: 300, output_tokens: 100 },
  });

describe('OpenAI lesson drafter', () => {
  it('sends the cards once and returns title and sentences', async () => {
    written({
      title: ' Embolie ',
      sentences: [{ text: 'Ein Gefäß ist verstopft.', quote: 'Verstopfung' }],
    });

    expect(await drafter.draft(questions)).toEqual({
      title: 'Embolie',
      sentences: [{ text: 'Ein Gefäß ist verstopft.', quote: 'Verstopfung' }],
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body).toMatchObject({
      model: 'gpt-6.3-astra',
      reasoning: { effort: 'low' },
      store: false,
    });
    expect(JSON.stringify(body.input)).toContain('Verstopfung eines Gefäßes');
  });

  it.each([
    ['denied', 401, {}],
    ['denied', 403, {}],
    ['unavailable', 429, { 'retry-after': '20' }],
    ['unavailable', 503, {}],
    ['failed', 400, {}],
  ])(
    'reports %s for status %i, without a second call',
    async (reason, status, headers) => {
      answer(status, { error: { message: 'x', type: 'x' } }, headers);
      await expect(drafter.draft(questions)).rejects.toMatchObject({
        reason,
        retryAfterMs: status === 429 ? 20_000 : undefined,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['unavailable', 'ENOTFOUND', 'OpenAI cannot be reached'],
    // It may have been charged, so it must not be repeated for free.
    ['failed', 'UND_ERR_SOCKET', 'the connection breaks while OpenAI works'],
  ])('reports %s (%s) when %s', async (reason, code) => {
    fetchMock.mockRejectedValue(
      Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('x'), { code }),
      }),
    );
    await expect(drafter.draft(questions)).rejects.toMatchObject({ reason });
  });

  it('reports refused when the answer was filtered, although it is empty', async () => {
    answer(200, {
      id: 'r1',
      created_at: 1,
      model: 'gpt-6.3-astra',
      incomplete_details: { reason: 'content_filter' },
      output: [],
      usage: { input_tokens: 300, output_tokens: 0 },
    });
    await expect(drafter.draft(questions)).rejects.toMatchObject({
      reason: 'refused',
    });
  });

  it('reports failed for an empty draft', async () => {
    written({ title: '', sentences: [] });
    await expect(drafter.draft(questions)).rejects.toMatchObject({
      reason: 'failed',
    });
  });
});
