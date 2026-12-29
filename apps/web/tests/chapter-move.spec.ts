import { type Page, expect, test } from '@playwright/test';

const moveButtons = (page: Page) =>
  page.getByRole('button', { name: 'Move Chapter', exact: true });

const confirmMove = async (page: Page) => {
  await page.getByRole('button', { name: /Lecture Two/ }).click();
  await page.getByRole('button', { name: 'Move to this lecture' }).click();
};

test.describe('Move Chapter', () => {
  test.beforeEach(async ({ page }) => {
    // Set up mock data
    const lectures = [
      { id: 'lecture-1', title: 'Lecture One', description: 'First lecture' },
      { id: 'lecture-2', title: 'Lecture Two', description: 'Second lecture' },
    ];

    const lectureOneChapters = [
      { id: 'chapter-1', lectureId: 'lecture-1', association: '', order: 0 },
      { id: 'chapter-2', lectureId: 'lecture-1', association: '', order: 1 },
    ];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lectureTwoChapters: any[] = [];

    const firstQuestions = {
      'chapter-1': {
        id: 'q-1',
        chapterId: 'chapter-1',
        question: 'Test Question',
        answer: 'Test Answer',
        order: 0,
        isAnnotated: false,
      },
      'chapter-2': {
        id: 'q-2',
        chapterId: 'chapter-2',
        question: 'Other Question',
        answer: 'Other Answer',
        order: 0,
        isAnnotated: false,
      },
    };

    // Mock getLectures - MUST come before getLecture to avoid route conflicts
    await page.route('**/api/trpc/lectures.getLectures*', async (route) => {
      await route.fulfill({
        json: { result: { data: lectures } },
      });
    });

    // Mock getLecture for individual lecture queries
    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      const url = route.request().url();
      if (url.includes('lecture-1')) {
        await route.fulfill({
          json: { result: { data: lectures[0] } },
        });
      } else if (url.includes('lecture-2')) {
        await route.fulfill({
          json: { result: { data: lectures[1] } },
        });
      } else {
        await route.fulfill({
          json: { result: { data: null } },
        });
      }
    });

    // Mock getChapters
    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      const url = route.request().url();
      if (url.includes('lecture-1')) {
        await route.fulfill({
          json: { result: { data: lectureOneChapters } },
        });
      } else if (url.includes('lecture-2')) {
        await route.fulfill({
          json: { result: { data: lectureTwoChapters } },
        });
      }
    });

    // Mock getFirstQuestionsByLecture
    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        const url = route.request().url();
        if (url.includes('lecture-1')) {
          await route.fulfill({
            json: { result: { data: firstQuestions } },
          });
        } else {
          await route.fulfill({
            json: { result: { data: {} } },
          });
        }
      },
    );

    // Mock getDistinctAssociations
    await page.route(
      '**/api/trpc/chapters.getDistinctAssociations*',
      async (route) => {
        await route.fulfill({
          json: { result: { data: [] } },
        });
      },
    );

    // Mock moveChapter
    await page.route('**/api/trpc/chapters.moveChapter*', async (route) => {
      // Simulate moving the chapter
      const { chapterId } = route.request().postDataJSON();
      const index = lectureOneChapters.findIndex((c) => c.id === chapterId);
      const [chapter] = lectureOneChapters.splice(index, 1);
      if (chapter) {
        chapter.lectureId = 'lecture-2';
        chapter.order = lectureTwoChapters.length;
        lectureTwoChapters.push(chapter);
      }

      await route.fulfill({
        json: { result: { data: chapter } },
      });
    });

    // Navigate to the edit page for lecture-1
    await page.goto('/#/edit/lecture-1');

    // Wait for the page to load
    await expect(page.getByText('Test Question')).toBeVisible();
  });

  test('move a chapter from one lecture to another', async ({ page }) => {
    const move = moveButtons(page).first();
    const dialog = page.getByRole('dialog', { name: 'Move Chapter' });
    await move.click();
    await expect(dialog).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(move).toBeFocused();

    // Click the Move button
    await move.click();

    // The move modal should appear - wait for modal heading
    await expect(
      page.getByRole('heading', { name: 'Move Chapter' }),
    ).toBeVisible();

    // Wait for lectures to load and verify Lecture Two is visible
    // (Lecture One should not be in the list since it's the current lecture)
    await expect(page.getByText('Lecture Two')).toBeVisible({ timeout: 10000 });

    // Select Lecture Two
    await page.getByRole('button', { name: /Lecture Two/i }).click();

    // Click the move button
    await page.getByRole('button', { name: /Move to this lecture/i }).click();

    // The modal should close
    await expect(
      page.getByRole('heading', { name: 'Move Chapter' }),
    ).not.toBeVisible();
  });

  test('a move that ends late keeps the dialog of another chapter open', async ({
    page,
  }) => {
    let endMove = () => {};
    const held = new Promise<void>((resolve) => (endMove = resolve));
    await page.route('**/api/trpc/chapters.moveChapter*', async (route) => {
      await held;
      await route.fallback();
    });

    await moveButtons(page).first().click();
    await confirmMove(page);
    await page.keyboard.press('Escape');
    await moveButtons(page).last().click();
    endMove();

    await expect(page.getByText('Test Question')).toHaveCount(0);
    await expect(
      page.getByRole('dialog', { name: 'Move Chapter' }),
    ).toBeVisible();
  });

  test('a failed move gives a message in the open dialog, and Enter tries again', async ({
    page,
  }) => {
    let endMove = () => {};
    const held = new Promise<void>((resolve) => (endMove = resolve));
    await page.route(
      '**/api/trpc/chapters.moveChapter*',
      async (route) => {
        await held;
        await route.fulfill({
          status: 500,
          json: { error: { message: 'failed' } },
        });
      },
      { times: 1 },
    );

    await moveButtons(page).first().click();
    await confirmMove(page);

    const dialog = page.getByRole('dialog', { name: 'Move Chapter' });
    await expect(
      dialog.getByRole('button', { name: 'Moving...' }),
    ).toBeDisabled();
    endMove();
    await expect(dialog.getByRole('alert')).toHaveText('Moving chapter failed');
    await expect(
      dialog.getByRole('button', { name: 'Move to this lecture' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Test Question')).toHaveCount(0);
  });

  test('the focus stays near the place of a moved chapter', async ({
    page,
  }) => {
    // The last chapter: the focus goes to the one before it.
    await moveButtons(page).last().click();
    await confirmMove(page);
    await expect(page.getByText('Other Question')).toHaveCount(0);
    await expect(moveButtons(page)).toBeFocused();

    // The only chapter: the focus goes to the field for a new one.
    await moveButtons(page).click();
    await confirmMove(page);
    await expect(page.getByText('Test Question')).toHaveCount(0);
    await expect(page.getByPlaceholder('New chapter question')).toBeFocused();
  });
});
