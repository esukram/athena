import { type Page, expect, test } from '@playwright/test';

const lectureId = 'lecture-save-1';

/** One Chapter with a Question, followed by an empty one. */
async function mockApi(
  page: Page,
  {
    counts,
    save,
  }: {
    /** Without it, the question counts per Chapter cannot be loaded. */
    counts?: Record<string, number>;
    /** Held until it resolves; `false` makes the save fail. */
    save?: () => Promise<boolean>;
  } = {},
) {
  const question = {
    id: 'q1',
    chapterId: 'c1',
    question: 'Text q1',
    answer: 'Answer q1',
    order: 0,
    isAnnotated: false,
  };
  const answers: Record<string, (input: { chapterId?: string }) => unknown> = {
    'lectures.getLecture': () => ({
      id: lectureId,
      title: 'Pathology',
      description: '',
    }),
    'lectures.getLectures': () => [],
    'chapters.getChapters': () =>
      ['c1', 'c2'].map((id, order) => ({
        id,
        lectureId,
        association: '',
        order,
      })),
    'questions.getFirstQuestionsByLecture': () => ({ c1: question }),
    'questions.getAnnotatedQuestionsByLecture': () =>
      question.isAnnotated ? [question] : [],
    'questions.getQuestions': ({ chapterId }) =>
      chapterId === 'c1' ? [question] : [],
    'questions.getQuestionCountsByLecture': () => 1,
    'questions.getQuestionCountsPerChapter': () => counts,
  };
  await page.route('**/api/trpc/*', async (route) => {
    const url = new URL(route.request().url());
    const procedure = url.pathname.split('/').pop() ?? '';
    if (procedure === 'questions.updateQuestion') {
      if (save && !(await save())) {
        await route.fulfill({ status: 500, json: {} });
        return;
      }
      Object.assign(question, route.request().postDataJSON());
      await route.fulfill({ json: { result: { data: question } } });
      return;
    }
    const data = answers[procedure]?.(
      JSON.parse(url.searchParams.get('input') || '{}'),
    );
    if (data === undefined) await route.fulfill({ status: 500, json: {} });
    else await route.fulfill({ json: { result: { data } } });
  });
}

const owl = (page: Page) => page.getByRole('button', { name: '🦉' });
const failure = (page: Page) =>
  page.getByRole('alert').getByText('The mark of a card could not be saved.');

test('says that a flag waits while offline, until it is saved', async ({
  page,
  context,
}) => {
  await mockApi(page, { counts: { c1: 1, c2: 0 } });
  await page.goto(`/#/train/${lectureId}/c1/q1`);
  await expect(owl(page)).toHaveAttribute('title', /not highlighted/);
  const waiting = page.getByText(/^You are offline\./);

  await context.setOffline(true);
  await expect(waiting).toBeHidden();
  await owl(page).click();
  await expect(waiting).toBeVisible();

  await context.setOffline(false);
  await expect(waiting).toBeHidden();
  // Not the owl, which shows the flag before it is saved.
  await expect(page.getByRole('button', { name: /^Review 1$/ })).toBeVisible();
});

for (const { leave, role, name, url } of [
  {
    leave: 'switching to Shuffle',
    role: 'button',
    name: 'Shuffle',
    url: /\/train-random\//,
  },
  {
    leave: 'leaving the training',
    role: 'link',
    name: 'Back to Lectures',
    url: /#\/$/,
  },
] as const) {
  test(`reports a flag that fails after ${leave}`, async ({ page }) => {
    let fail = () => {};
    const failed = new Promise<boolean>((resolve) => {
      fail = () => resolve(false);
    });
    await mockApi(page, { counts: { c1: 1, c2: 0 }, save: () => failed });
    await page.goto(`/#/train/${lectureId}/c1/q1`);
    await owl(page).click();
    await page.getByRole(role, { name }).click();
    await expect(page).toHaveURL(url);
    await expect(failure(page)).toBeHidden();

    fail();

    await expect(failure(page)).toBeVisible();
  });
}

test('an empty last chapter leads back to the card and to the lectures', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto(`/#/train/${lectureId}/c1/q1`);
  await page.getByRole('button', { name: 'Flip card' }).click();
  await page.getByRole('button', { name: 'Got it' }).click();

  const notice = page
    .getByRole('status')
    .filter({ hasText: 'This chapter has no content yet.' });
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Previous' }).click();
  await expect(page.getByText('Text q1', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: /^2\./ }).click();
  await notice.getByRole('button', { name: 'Back to Lectures' }).click();
  await expect(page).toHaveURL(/#\/$/);
});
