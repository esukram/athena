import { type Locator, expect, test } from '@playwright/test';

// Regression test for #425: below 1024px the sidebar does not stick, and a
// chapter change scrolled the new entry behind the sticky app header.
for (const view of ['learn', 'train']) {
  test(`a chapter change scrolls the entry below the app header in the ${view} view`, async ({
    page,
  }) => {
    const lectureId = 'lecture-scroll-1';
    const chapterIds = Array.from({ length: 12 }, (_, i) => `c${i + 1}`);
    const question = (chapterId: string) => ({
      id: `q-${chapterId}`,
      chapterId,
      question: `Question ${chapterId}`,
      answer: 'Long answer\n\n'.repeat(40),
      order: 0,
      isAnnotated: chapterId === 'c1',
    });
    await page.route('**/api/trpc/*', async (route) => {
      const url = new URL(route.request().url());
      const { chapterId = 'c1' } = JSON.parse(
        url.searchParams.get('input') || '{}',
      );
      const responses: Record<string, unknown> = {
        'lectures.getLecture': {
          id: lectureId,
          title: 'Scroll',
          description: '',
        },
        'chapters.getChapters': chapterIds.map((id, order) => ({
          id,
          lectureId,
          association: '',
          order,
        })),
        'questions.getFirstQuestionsByLecture': Object.fromEntries(
          chapterIds.map((id) => [id, question(id)]),
        ),
        'questions.getAnnotatedQuestionsByLecture': [question('c1')],
        'questions.getQuestions': [question(chapterId)],
        'questions.getQuestionCountsByLecture': chapterIds.length,
        'questions.getQuestionCountsPerChapter': Object.fromEntries(
          chapterIds.map((id) => [id, 1]),
        ),
      };
      await route.fulfill({
        json: {
          result: { data: responses[url.pathname.split('/').pop()!] ?? null },
        },
      });
    });

    await page.setViewportSize({ width: 390, height: 600 });
    await page.goto(`/#/${view}/${lectureId}`);

    const main = page.getByRole('main');
    const list = main.getByRole('navigation');
    const entry = (number: number) =>
      list.getByRole('button', { name: new RegExp(`^${number}\\.`) });
    const answer = main.getByText('Long answer').first();

    const open = async (number: number) => {
      await entry(number).click();
      await expect(entry(number)).toHaveClass(/bg-primary-100/);
      if (view === 'train') {
        await page.getByRole('button', { name: 'Flip card' }).click();
      }
      await expect(answer).toBeVisible();
    };
    const scrollDown = async () => {
      await page.evaluate(() => window.scrollTo(0, 700));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(700);
    };
    const expectBelowHeader = async (button: Locator) => {
      const header = (await page.getByRole('banner').boundingBox())!;
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect
        .poll(async () => (await button.boundingBox())!.y)
        .toBeGreaterThanOrEqual(header.y + header.height);
    };

    // Load both chapters. The page is short while a chapter loads.
    await open(2);
    await open(1);

    // The second entry is visible at the top of the list, so only the page has
    // to scroll.
    const listTop = await entry(2).evaluate((el) => {
      const nav = el.closest('nav')!;
      nav.scrollTop = el.offsetTop - nav.offsetTop;
      return nav.scrollTop;
    });
    expect(listTop).toBeGreaterThan(0);
    await scrollDown();
    await page.keyboard.press('ArrowRight');
    await expect(entry(2)).toHaveClass(/bg-primary-100/);
    await expectBelowHeader(entry(2));
    expect(await list.evaluate((el) => el.scrollTop)).toBe(listTop);

    if (view === 'train') {
      await open(1);
      await scrollDown();
      await page.goto(`/#/train/${lectureId}/review`);
      const review = main.locator('button[aria-current="true"]');
      await expect(review).toContainText('Review');
      await expectBelowHeader(review);
    }
  });
}
