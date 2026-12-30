import { type Locator, type Page, expect, test } from '@playwright/test';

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

test.beforeEach(async ({ page }) => {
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
});

const chapterEntry = (page: Page, number: number) =>
  page
    .getByRole('main')
    .getByRole('navigation')
    .getByRole('button', { name: new RegExp(`^${number}\\.`) });

const expectBelowHeader = async (page: Page, button: Locator) => {
  const header = (await page.getByRole('banner').boundingBox())!;
  await expect(button).toBeInViewport({ ratio: 1 });
  await expect
    .poll(async () => (await button.boundingBox())!.y)
    .toBeGreaterThanOrEqual(header.y + header.height);
};

// Regression test for #425: below 1024px the sidebar does not stick, and a
// chapter change scrolled the new entry behind the sticky app header.
for (const view of ['learn', 'train']) {
  test(`a chapter change scrolls the entry below the app header in the ${view} view`, async ({
    page,
  }) => {
    await page.goto(`/#/${view}/${lectureId}`);

    const main = page.getByRole('main');
    const list = main.getByRole('navigation');
    const entry = (number: number) => chapterEntry(page, number);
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
    await expectBelowHeader(page, entry(2));
    expect(await list.evaluate((el) => el.scrollTop)).toBe(listTop);

    if (view === 'train') {
      await open(1);
      await scrollDown();
      await page.goto(`/#/train/${lectureId}/review`);
      const review = main.locator('button[aria-current="true"]');
      await expect(review).toContainText('Review');
      await expectBelowHeader(page, review);
    }
  });

  // Regression test for #469: the list was back at its start.
  test(`closing the filter shows the active entry and leaves the page where it is in the ${view} view`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/#/${view}/${lectureId}/c12`);
    const main = page.getByRole('main');
    const list = main.getByRole('navigation');
    const active = chapterEntry(page, 12);
    await expect(active).toHaveClass(/bg-primary-100/);
    await expect(active).toBeInViewport({ ratio: 1 });
    if (view === 'train') {
      await page.getByRole('button', { name: 'Flip card' }).click();
    }
    await expect(main.getByText('Long answer').first()).toBeAttached();

    await main.getByRole('button', { name: 'Open search' }).click();
    await main.getByPlaceholder('Search chapters').fill('c2');
    await expect(active).toHaveCount(0);
    await page.evaluate(() => {
      // Else the browser corrects the position when the list grows.
      document.documentElement.style.overflowAnchor = 'none';
      window.scrollTo(0, 700);
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(700);

    // Not with `click()`, which scrolls to the button first.
    await main
      .getByRole('button', { name: 'Close search' })
      .dispatchEvent('click');
    await expect(active).toHaveCount(1);
    const listBox = (await list.boundingBox())!;
    const activeBox = (await active.boundingBox())!;
    expect(activeBox.y).toBeGreaterThanOrEqual(listBox.y - 1);
    expect(activeBox.y + activeBox.height).toBeLessThanOrEqual(
      listBox.y + listBox.height + 1,
    );
    expect(await page.evaluate(() => window.scrollY)).toBe(700);
  });

  // Regression test for #468: the browser does not know about the header.
  test(`Tab and Shift+Tab show the focused entry below the app header in the ${view} view`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/#/${view}/${lectureId}/c1`);
    const main = page.getByRole('main');
    const last = chapterEntry(page, 12);
    await expect(last).toBeAttached();
    if (view === 'train') {
      await page.getByRole('button', { name: 'Flip card' }).click();
    }
    await expect(main.getByText('Long answer').first()).toBeVisible();

    const scrollBehindHeader = async (button: Locator) => {
      await button.evaluate((el) =>
        window.scrollBy(0, el.getBoundingClientRect().top - 10),
      );
      await expect
        .poll(async () => (await button.boundingBox())!.y)
        .toBeCloseTo(10, 0);
    };

    // Tab leads from the last entry to the first button of the content.
    await last.focus();
    await page.keyboard.press('Tab');
    await expect(last).not.toBeFocused();
    await scrollBehindHeader(last);
    await page.keyboard.press('Shift+Tab');
    await expect(last).toBeFocused();
    await expectBelowHeader(page, last);

    // After the filter button comes the Review, or else the first chapter.
    const first =
      view === 'train'
        ? main.getByRole('button', { name: 'Review 1' })
        : chapterEntry(page, 1);
    await main.getByRole('navigation').evaluate((el) => el.scrollTo(0, 0));
    await main.getByRole('button', { name: 'Open search' }).focus();
    await scrollBehindHeader(first);
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await expectBelowHeader(page, first);

    // The focus can move within the header without scrolling the page.
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(700);
    const header = page.getByRole('banner');
    await header.getByRole('button').first().focus();
    await page.keyboard.press('Tab');
    await expect(header.locator(':focus')).toHaveCount(1);
    expect(await page.evaluate(() => window.scrollY)).toBe(700);
  });

  // Regression test for #622: the page got too short to stay scrolled.
  test(`the page stays where it is while a chapter loads in the ${view} view`, async ({
    page,
  }) => {
    const loaded = Promise.withResolvers<void>();
    await page.route('**/questions.getQuestions?*', async (route) => {
      if (route.request().url().includes('c11')) await loaded.promise;
      await route.fallback();
    });
    // In a lower window, the page can stay scrolled also without its content.
    await page.setViewportSize({ width: 412, height: 840 });
    // The text would move by a pixel when the font comes in.
    await page.route('https://fonts.googleapis.com/**', (route) =>
      route.abort(),
    );
    await page.goto(`/#/${view}/${lectureId}/c12`);
    const main = page.getByRole('main');
    const content = (chapterId: string) =>
      view === 'train'
        ? main.locator('.flip-face').getByText(`Question ${chapterId}`)
        : main.getByRole('heading', { name: `Question ${chapterId}` });
    await expect(content('c12')).toBeVisible();
    await expect(main.getByText('Loading...')).toHaveCount(0);

    const expectSamePlace = async () => {
      // The browser corrects the position only with the next layout.
      await page.evaluate(() => new Promise(requestAnimationFrame));
      expect(await page.evaluate(() => window.scrollY)).toBe(150);
    };
    await page.evaluate(() => window.scrollTo(0, 150));
    await expectSamePlace();

    await chapterEntry(page, 11).click();
    await expect(main.getByText('Loading...')).toBeVisible();
    await expectSamePlace();

    loaded.resolve();
    await expect(main.getByText('Loading...')).toHaveCount(0);
    await expect(content('c11')).toBeVisible();
    await expectSamePlace();
  });
}

// Regression test for #643: the titles make the rows above the active entry
// higher, which pushed it out of the list.
for (const leavesActive of [false, true]) {
  test(`titles that arrive late ${leavesActive ? 'leave the list where the user scrolled it' : 'keep the active entry in the list'}`, async ({
    page,
  }) => {
    const loaded = Promise.withResolvers<void>();
    await page.route(
      '**/questions.getFirstQuestionsByLecture?*',
      async (route) => {
        await loaded.promise;
        await route.fulfill({
          json: {
            result: {
              data: Object.fromEntries(
                chapterIds.map((id) => [
                  id,
                  { ...question(id), question: 'A long title '.repeat(8) },
                ]),
              ),
            },
          },
        });
      },
    );
    // The text would move by a pixel when the font comes in.
    await page.route('https://fonts.googleapis.com/**', (route) =>
      route.abort(),
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/#/train/${lectureId}/c5`);
    const main = page.getByRole('main');
    const list = main.getByRole('navigation');
    const active = chapterEntry(page, 5);
    await expect(active).toHaveText('5. …');
    await expect(active).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: 'Flip card' }).click();
    await expect(main.getByText('Long answer').first()).toBeVisible();

    if (leavesActive) {
      await list.hover();
      await page.mouse.wheel(0, 1000);
      await expect(active).not.toBeInViewport();
      await expect(chapterEntry(page, 12)).toBeInViewport({ ratio: 1 });
    }
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(700);

    loaded.resolve();
    await expect(active).toContainText('A long title');
    // The browser corrects the position only with the next layout.
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect(await page.evaluate(() => window.scrollY)).toBe(700);
    const listBox = (await list.boundingBox())!;
    const activeBox = (await active.boundingBox())!;
    if (leavesActive) {
      expect(activeBox.y + activeBox.height).toBeLessThanOrEqual(listBox.y);
    } else {
      expect(activeBox.y).toBeGreaterThanOrEqual(listBox.y - 1);
      expect(activeBox.y + activeBox.height).toBeLessThanOrEqual(
        listBox.y + listBox.height + 1,
      );
    }
  });
}
