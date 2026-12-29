import { type Page, expect, test } from '@playwright/test';

const lectureId = 'lecture-history-1';

/** One chapter with three questions; the first one is flagged. */
async function mockApi(page: Page) {
  const questions = ['q1', 'q2', 'q3'].map((id, order) => ({
    id,
    chapterId: 'c1',
    question: `Text ${id}`,
    answer: `Answer ${id}`,
    order,
    isAnnotated: id === 'q1',
  }));
  await page.route('**/api/trpc/*', async (route) => {
    const procedure = new URL(route.request().url()).pathname.split('/').pop();
    const answer = (): unknown => {
      switch (procedure) {
        case 'lectures.getLecture':
          return { id: lectureId, title: 'Pathology', description: '' };
        case 'chapters.getChapters':
          return [{ id: 'c1', lectureId, association: '', order: 0 }];
        case 'questions.getFirstQuestionsByLecture':
          return { c1: questions[0] };
        case 'questions.getAnnotatedQuestionsByLecture':
          return questions.filter((q) => q.isAnnotated);
        case 'questions.getQuestions':
          return questions;
        case 'questions.getQuestionCountsByLecture':
          return questions.length;
        case 'questions.getQuestionCountsPerChapter':
          return { c1: questions.length };
        case 'questions.updateQuestion': {
          const update = route.request().postDataJSON();
          return Object.assign(
            questions.find((q) => q.id === update.id)!,
            update,
          );
        }
      }
    };
    await route.fulfill({ json: { result: { data: answer() } } });
  });
}

/** Only the hash changes, so this is like typing into the address bar. */
const openAddress = (page: Page, path: string) =>
  page.goto(`/#/train/${lectureId}/${path}`);

test.describe('Lecture Train - browser history', () => {
  test.beforeEach(({ page }) => mockApi(page));

  test('the address of the review opens a new round every time', async ({
    page,
  }) => {
    await openAddress(page, 'c1/q1');
    await expect(page.getByText('Text q1', { exact: true })).toBeVisible();
    await openAddress(page, 'review');
    await expect(page.getByText('Question 1 of 1')).toBeVisible();

    await openAddress(page, 'c1/q2');
    await expect(page.getByText('Question 2 of 3')).toBeVisible();
    await page.getByTitle('Question not highlighted').click();
    await expect(page.getByRole('button', { name: 'Review 2' })).toBeVisible();
    const entries = await page.evaluate(() => window.history.length);
    await openAddress(page, 'review');
    await expect(page.getByText('Question 1 of 2')).toBeVisible();
    expect(await page.evaluate(() => window.history.length)).toBe(entries + 1);

    // The round itself outlives a reload, and Back after a rating.
    await page.reload();
    await expect(page.getByText('Question 1 of 2')).toBeVisible();
    await page.getByRole('button', { name: 'Flip card' }).click();
    await page.getByRole('button', { name: 'Mastered' }).click();
    await expect(page.getByText('Question 2 of 2')).toBeVisible();
    await page.goBack();
    await expect(page.getByText('Question 1 of 2')).toBeVisible();
    await expect(page.getByText('Text q1', { exact: true })).toBeVisible();
  });

  test('the not-found notice offers Back only within the app', async ({
    page,
  }) => {
    const back = page.getByRole('button', { name: 'Back', exact: true });

    // The entry that opened the app, also after its replace. The page before is
    // not a part of it, like the login of a proxy.
    await page.route('**/login', (route) =>
      route.fulfill({ contentType: 'text/html', body: 'Login' }),
    );
    await page.goto('/login');
    await openAddress(page, 'review/unknown');
    await expect(
      page.getByText("This question isn't marked for review."),
    ).toBeVisible();
    await expect(back).toHaveCount(0);

    await openAddress(page, 'c1/q2');
    await expect(page.getByText('Question 2 of 3')).toBeVisible();
    await openAddress(page, 'unknown');
    await expect(back).toBeVisible();
    await page.reload();
    await back.click();
    await expect(page.getByText('Question 2 of 3')).toBeVisible();
  });

  test('a double click on Back in the notice goes back one entry', async ({
    page,
  }) => {
    const back = page.getByRole('button', { name: 'Back', exact: true });
    for (const id of ['q1', 'q2', 'deleted-1', 'deleted-2']) {
      await openAddress(page, `c1/${id}`);
      await expect(
        id.startsWith('q')
          ? page.getByText(`Text ${id}`, { exact: true })
          : back,
      ).toBeVisible();
    }

    // The second click hits the button of the next notice.
    await back.dblclick({ delay: 80 });
    // A further step back would be under way by now.
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/c1\/deleted-1$/);

    // One more click before the browser went back, and one before that shows.
    // With detail 0, like key presses.
    await back.evaluate((button: HTMLButtonElement) => {
      window.addEventListener('popstate', () => button.click(), { once: true });
      button.click();
      button.click();
    });
    await expect(page.getByText('Text q2', { exact: true })).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/c1\/q2$/);
  });

  test('a click on a link wins over the redirect to the first card', async ({
    page,
  }) => {
    // The page holds the answer that the redirect waits for.
    await page.addInitScript(() => {
      const { fetch } = window;
      window.fetch = async (...args) => {
        const response = await fetch(...args);
        if (String(args[0]).includes('getAnnotatedQuestionsByLecture')) {
          const body: unknown = await response.json();
          response.json = () =>
            new Promise((resolve) =>
              window.addEventListener('release', () => resolve(body)),
            );
        }
        return response;
      };
    });
    await openAddress(page, '');
    const link = page.getByRole('link', { name: 'Back to Lectures' });
    await expect(link).toBeVisible();
    await page.waitForLoadState('networkidle');

    // The click comes when the answer is there, but not shown yet.
    await link.evaluate((element: HTMLElement) => {
      window.dispatchEvent(new Event('release'));
      setTimeout(() => element.click());
    });
    // The redirect would have happened by now.
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/#\/$/);
  });
});
