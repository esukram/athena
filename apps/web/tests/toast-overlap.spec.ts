import { type Page, expect, test } from '@playwright/test';

const reorderFailed = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'Reordering chapter failed' });

test.beforeEach(async ({ page }) => {
  const chapters = [
    { id: 'c1', lectureId: 'l1', association: '', order: 0 },
    { id: 'c2', lectureId: 'l1', association: '', order: 1 },
  ];
  const answers: Record<string, unknown> = {
    'lectures.getLectures': [],
    'lectures.getLecture': { id: 'l1', title: 'Lecture', description: '' },
    'chapters.getChapters': chapters,
    'chapters.getDistinctAssociations': [],
    'questions.getFirstQuestionsByLecture': {},
  };
  // All other requests fail, for example the ones to reorder a chapter.
  await page.route('**/api/trpc/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    return name in answers
      ? route.fulfill({ json: { result: { data: answers[name] } } })
      : route.fulfill({ status: 500, json: { error: { message: 'failed' } } });
  });
  await page.goto('/#/edit/l1');
});

test('two messages at the same time do not cover each other', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.getByRole('button', { name: 'Move down' }).first().click();
  await expect(reorderFailed(page)).toBeVisible();
  await page.getByRole('button', { name: 'Edit Chapter' }).first().click();
  const loadFailed = page
    .getByRole('alert')
    .filter({ hasText: 'The questions of the chapter could not be loaded.' });
  await expect(loadFailed).toBeVisible();

  const older = (await reorderFailed(page).boundingBox())!;
  const newer = (await loadFailed.boundingBox())!;
  expect(older.y + older.height).toBeLessThanOrEqual(newer.y);
});

test('an error that happens again during the fade-out is shown again', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Move down' }).first().click();
  await expect(reorderFailed(page)).toHaveCSS('opacity', '1');

  // In the page, because the fade-out takes only 300 ms.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const tick = () => {
          const toast = document.querySelector('[role="alert"]')!;
          if (Number(getComputedStyle(toast).opacity) === 1) {
            requestAnimationFrame(tick);
            return;
          }
          document
            .querySelector<HTMLElement>('[aria-label="Move down"]')!
            .click();
          resolve();
        };
        tick();
      }),
  );

  await expect(reorderFailed(page)).toHaveCSS('opacity', '1');
});
