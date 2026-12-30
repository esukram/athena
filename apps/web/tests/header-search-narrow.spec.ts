import { type Locator, expect, test } from '@playwright/test';

// The open search and its results reached beyond the screen of a phone. With a
// back link, the header had no room for the closed search either.
test('the header search fits on a small phone', async ({ page }) => {
  const width = 320;
  await page.setViewportSize({ width, height: 640 });
  const chapter = { id: 'c1', lectureId: 'l1', order: 0, association: '' };
  const question = {
    id: 'q1',
    chapterId: 'c1',
    question: 'What is force?',
    answer: 'Mass times acceleration',
    order: 0,
    isAnnotated: false,
  };
  const responses: Record<string, unknown> = {
    'lectures.getLecture': { id: 'l1', title: 'Physics', description: '' },
    'lectures.getLectures': [],
    'chapters.getChapters': [chapter],
    'chapters.searchChapters': [{ ...chapter, firstQuestion: question }],
    'questions.getFirstQuestionsByLecture': { c1: question },
    'questions.getQuestions': [question],
  };
  await page.route('**/api/trpc/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    return name in responses
      ? route.fulfill({ json: { result: { data: responses[name] } } })
      : route.abort();
  });
  const box = async (locator: Locator) => (await locator.boundingBox())!;

  await page.goto('/#/learn/l1');
  const answer = page.getByText('Mass times acceleration');
  await expect(answer).toBeVisible();
  const header = page.getByRole('banner');
  const search = header.getByRole('textbox', { name: 'Open search' });
  const menu = header.getByTestId('nav-menu-button');

  // Only the icon of the back link is visible, but the link keeps its name.
  await expect(
    header.getByRole('link', { name: 'Back to Lectures' }),
  ).toBeInViewport({ ratio: 1 });
  const logo = await box(header.getByRole('link', { name: 'Athena' }));
  await expect(menu).toBeInViewport({ ratio: 1 });

  // Without a size, Android hides the closed field from a screen reader.
  await search.click();
  await expect(search).toBeFocused();
  await search.fill('force');
  const list = header.getByRole('list');
  await expect(list).toBeInViewport({ ratio: 1 });
  await expect(search).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => (await box(search)).width).toBeGreaterThan(200);
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);

  // Next to the field, a tap reaches neither the covered logo nor the page.
  await page.mouse.click(logo.x + logo.width / 2, 4);
  await expect(search).toBeFocused();
  await expect(list).toBeVisible();

  await answer.click();
  await expect(list).toBeHidden();
  await menu.click();
  await expect(header.getByRole('menu')).toBeVisible();
});
