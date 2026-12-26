import { expect, test } from '@playwright/test';

test('a failed read-aloud shows an error on the card and can be retried', async ({
  page,
}) => {
  const data: Record<string, unknown> = {
    'lectures.getLecture': { id: 'l1', title: 'Lecture', description: '' },
    'chapters.getChapters': [
      { id: 'c1', lectureId: 'l1', order: 0, association: 'Kitchen' },
    ],
    'questions.getFirstQuestionsByLecture': { c1: { question: 'Q1' } },
    'questions.getAnnotatedChapterIdsByLecture': [],
    'questions.getQuestions': [
      { id: 'q1', chapterId: 'c1', question: 'Q1', answer: 'A1', order: 0 },
      { id: 'q2', chapterId: 'c1', question: 'Q2', answer: 'A2', order: 1 },
    ],
    'questions.getQuestionCountsByLecture': 2,
    'questions.getQuestionCountsPerChapter': { c1: 2 },
    'speech.isConfigured': true,
  };
  for (const [procedure, result] of Object.entries(data)) {
    await page.route(
      (url) => url.pathname === `/api/trpc/${procedure}`,
      (route) => route.fulfill({ json: { result: { data: result } } }),
    );
  }
  let attempts = 0;
  await page.route('**/api/trpc/speech.synthesize*', (route) => {
    attempts += 1;
    return route.fulfill({
      status: 500,
      json: {
        error: {
          message: 'Internal server error',
          code: -32603,
          data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 },
        },
      },
    });
  });

  await page.goto('/#/train/l1');
  await page.getByRole('button', { name: 'Read question aloud' }).click();

  await expect(page.getByRole('alert')).toHaveText('Speech unavailable');
  // The error click must retry, not flip the card.
  await page.getByRole('button', { name: 'Speech unavailable' }).click();
  await expect.poll(() => attempts).toBe(2);
  await expect(page.getByRole('alert')).toHaveText('Speech unavailable');
  await expect(page.getByRole('button', { name: 'Flip card' })).toBeVisible();

  // The next question starts with a fresh button.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Q2')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Read question aloud' }),
  ).toBeEnabled();
  await expect(page.getByRole('alert')).toBeHidden();
});
