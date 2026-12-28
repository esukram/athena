import { expect, test } from '@playwright/test';

// Regression test for #404: the sidebar stuck behind the sticky app header, so
// its title and filter button were covered after scrolling.
for (const view of ['learn', 'train']) {
  test(`the chapter sidebar stays below the app header in the ${view} view`, async ({
    page,
  }) => {
    const lectureId = 'lecture-sticky-1';
    const question = {
      id: 'q1',
      chapterId: 'c1',
      question: 'Long question',
      answer: 'Long answer\n\n'.repeat(40),
      order: 0,
      isAnnotated: false,
    };
    const responses: Record<string, unknown> = {
      'lectures.getLecture': {
        id: lectureId,
        title: 'Sticky',
        description: '',
      },
      'chapters.getChapters': [
        { id: 'c1', lectureId, association: '', order: 0 },
      ],
      'questions.getFirstQuestionsByLecture': { c1: question },
      'questions.getAnnotatedQuestionsByLecture': [],
      'questions.getQuestions': [question],
      'questions.getQuestionCountsByLecture': 1,
      'questions.getQuestionCountsPerChapter': { c1: 1 },
    };
    await page.route('**/api/trpc/*', async (route) => {
      const procedure = new URL(route.request().url()).pathname
        .split('/')
        .pop()!;
      await route.fulfill({
        json: { result: { data: responses[procedure] ?? null } },
      });
    });

    await page.setViewportSize({ width: 1364, height: 500 });
    await page.goto(`/#/${view}/${lectureId}`);

    const main = page.getByRole('main');
    const filter = main.getByRole('button', { name: 'Open search' });
    await expect(filter).toBeVisible();
    if (view === 'train') {
      await page.getByRole('button', { name: 'Flip card' }).click();
    }
    await expect(main.getByText('Long answer').first()).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 250));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(250);

    const header = (await page.getByRole('banner').boundingBox())!;
    const title = (await main
      .getByRole('heading', { name: 'Chapters' })
      .boundingBox())!;
    expect(title.y).toBeGreaterThanOrEqual(header.y + header.height);

    // Click by position: locator.click() would scroll a covered button free.
    const button = (await filter.boundingBox())!;
    await page.mouse.click(
      button.x + button.width / 2,
      button.y + button.height / 2,
    );
    await expect(main.getByPlaceholder('Search chapters...')).toBeVisible();
  });
}
