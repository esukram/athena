import { expect, test } from '@playwright/test';

// Space activates a focused button. If a sidebar entry kept the focus after it
// was selected, Space would select it again instead of flipping the card.
test.describe('Lecture Train - sidebar focus', () => {
  test('Space flips the card after an entry is selected', async ({ page }) => {
    const lectureId = 'lecture-focus-1';
    const lecture = { id: lectureId, title: 'Focus', description: 'd' };
    const chapters = [
      { id: 'c1', lectureId, order: 0 },
      { id: 'c2', lectureId, order: 1 },
      { id: 'c3', lectureId, order: 2 },
    ];
    const firstQuestions = {
      c1: { question: 'Q1 Chapter 1' },
      c2: { question: 'Q1 Chapter 2' },
      c3: { question: 'Q1 Chapter 3' },
    };
    const questionsByChapter: Record<string, unknown[]> = {
      c1: [
        {
          id: 'c1q1',
          chapterId: 'c1',
          question: 'Q1 Chapter 1',
          answer: 'A1',
          order: 0,
          isAnnotated: false,
        },
      ],
      c2: [
        {
          id: 'c2q1',
          chapterId: 'c2',
          question: 'Q1 Chapter 2',
          answer: 'A2',
          order: 0,
          isAnnotated: false,
        },
        {
          id: 'c2q2',
          chapterId: 'c2',
          question: 'Q2 Chapter 2',
          answer: 'A3',
          order: 1,
          isAnnotated: true,
        },
      ],
    };

    await page.route('**/api/trpc/lectures.getLecture?*', async (r) =>
      r.fulfill({ json: { result: { data: lecture } } }),
    );
    await page.route('**/api/trpc/chapters.getChapters*', async (r) =>
      r.fulfill({ json: { result: { data: chapters } } }),
    );
    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (r) => r.fulfill({ json: { result: { data: firstQuestions } } }),
    );
    await page.route(
      '**/api/trpc/questions.getAnnotatedQuestionsByLecture*',
      async (r) =>
        r.fulfill({
          json: { result: { data: questionsByChapter.c2.slice(1) } },
        }),
    );
    await page.route(
      '**/api/trpc/questions.getQuestionCountsByLecture*',
      async (r) => r.fulfill({ json: { result: { data: 4 } } }),
    );
    await page.route(
      '**/api/trpc/questions.getQuestionCountsPerChapter*',
      async (r) =>
        r.fulfill({ json: { result: { data: { c1: 1, c2: 2, c3: 1 } } } }),
    );
    await page.route('**/api/trpc/questions.getQuestions?*', async (route) => {
      const url = new URL(route.request().url());
      const input = JSON.parse(
        decodeURIComponent(url.searchParams.get('input') || '{}'),
      );
      const chapterId = input?.['0']?.chapterId ?? input?.chapterId;
      await route.fulfill({
        json: { result: { data: questionsByChapter[chapterId] ?? [] } },
      });
    });

    await page.goto(`/#/train/${lectureId}/c1`);

    const c1 = page.getByRole('button', { name: '1. Q1 Chapter 1' });
    const c2 = page.getByRole('button', { name: '2. Q1 Chapter 2' });
    const review = page.getByRole('button', { name: 'Review 1' });

    // With the mouse: still on the second question, not back at the first.
    await c2.click();
    await expect(page.getByText('Q1 Chapter 2', { exact: true })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('Q2 Chapter 2', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A3')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c2/c2q2$`));

    await review.click();
    await expect(page.getByText('Question 1 of 1')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A3')).toBeVisible();

    // With the keyboard alone the focus stays in the list, on the active entry.
    await c2.focus();
    await page.keyboard.press('Space');
    await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c2$`));
    await expect(page.getByText('Q1 Chapter 2', { exact: true })).toBeVisible();
    await expect(c2).toBeFocused();

    // Moving on with the arrow keys releases the focus, also within a chapter.
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('Q2 Chapter 2', { exact: true })).toBeVisible();
    await expect(c2).not.toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByText('A3')).toBeVisible();

    // From one chapter into the next, no entry keeps the focus outline.
    await c1.focus();
    await page.keyboard.press('Space');
    await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c1$`));
    await expect(page.getByText('Q1 Chapter 1', { exact: true })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('Q1 Chapter 2', { exact: true })).toBeVisible();
    await expect(c1).not.toBeFocused();
    await expect(c2).not.toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByText('A2')).toBeVisible();

    // Shift+Tab leads back to the active entry, not to the end of the list.
    await page.keyboard.press('Shift+Tab');
    await expect(c2).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(c1).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Q1 Chapter 1', { exact: true })).toBeVisible();

    // The browser's back into another chapter releases the focus too.
    await page.goBack();
    await expect(page.getByText('Q1 Chapter 2', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A2')).toBeVisible();

    await c2.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByText('Q1 Chapter 1', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeVisible();

    // So does the browser's back within one chapter...
    await page.goto(`/#/train/${lectureId}/c2/c2q2`);
    await expect(page.getByText('Q2 Chapter 2', { exact: true })).toBeVisible();
    await c2.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Q1 Chapter 2', { exact: true })).toBeVisible();
    await expect(c2).toBeFocused();
    await page.goBack();
    await expect(page.getByText('Q2 Chapter 2', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A3')).toBeVisible();

    // ...to the entry that already has the focus, also from an address that was
    // typed in...
    await page.goto(`/#/train/${lectureId}/c1`);
    await expect(page.getByText('Q1 Chapter 1', { exact: true })).toBeVisible();
    await c2.focus();
    await page.goBack();
    await expect(page.getByText('Q2 Chapter 2', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A3')).toBeVisible();

    // ...and to a chapter that the filter hides.
    await c1.click();
    // The app header has a search of its own.
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Open search' }).click();
    await main.getByPlaceholder('Search chapters').fill('Chapter 2');
    await expect(c1).toHaveCount(0);
    await c2.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Q1 Chapter 2', { exact: true })).toBeVisible();
    await page.goBack();
    await expect(page.getByText('Q1 Chapter 1', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeVisible();
  });
});
