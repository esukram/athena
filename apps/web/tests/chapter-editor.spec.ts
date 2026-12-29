import { type Page, expect, test } from '@playwright/test';

// Browser journey proving the Chapter editor modal is wired up. The save and
// auto-save races are covered at the module's interface in
// src/hooks/useChapterEditor.test.tsx.
test.describe('Chapter editor', () => {
  const lectureId = 'lecture-chapter-editor-1';

  test('auto-saves a new chapter on Add Question and saves the rest', async ({
    page,
  }) => {
    // Setup: Mock lecture data
    const lecture = {
      id: lectureId,
      title: 'Test Lecture',
      description: 'Test Description',
    };

    // Initial state with no chapters

    // Mock API routes
    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await route.fulfill({ json: { result: { data: lecture } } });
    });

    // Setup chapter get mock that returns empty first, then contains the new chapter once created
    let chapterCreated = false;
    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      if (chapterCreated) {
        await route.fulfill({
          json: {
            result: {
              data: [
                { id: 'new-chapter-id', lectureId, order: 0, association: '' },
              ],
            },
          },
        });
      } else {
        await route.fulfill({ json: { result: { data: [] } } });
      }
    });

    await page.route(
      '**/api/trpc/chapters.getDistinctAssociations*',
      async (route) => {
        await route.fulfill({ json: { result: { data: [] } } });
      },
    );

    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        if (chapterCreated) {
          await route.fulfill({
            json: {
              result: {
                data: {
                  'new-chapter-id': {
                    question: 'First Question',
                    answer: 'First Answer',
                    order: 0,
                  },
                },
              },
            },
          });
        } else {
          await route.fulfill({ json: { result: { data: {} } } });
        }
      },
    );

    // Track createChapter calls
    let createChapterCallCount = 0;
    await page.route('**/api/trpc/chapters.createChapter*', async (route) => {
      createChapterCallCount++;
      chapterCreated = true;
      await route.fulfill({
        json: {
          result: {
            data: {
              id: 'new-chapter-id',
              lectureId,
              order: 0,
              association: '',
            },
          },
        },
      });
    });

    // Track createQuestion calls
    let createQuestionCallCount = 0;
    await page.route('**/api/trpc/questions.createQuestion*', async (route) => {
      createQuestionCallCount++;
      const postData = route.request().postDataJSON();

      if (!postData.chapterId) {
        return route.fulfill({
          status: 500,
          json: {
            error: {
              json: { message: 'FOREIGN KEY constraint failed', code: -32603 },
            },
          },
        });
      }

      await route.fulfill({
        json: {
          result: {
            data: { id: `new-q-id-${createQuestionCallCount}`, ...postData },
          },
        },
      });
    });

    // Mock updateQuestion (might be called if editing questions, though we are adding new ones)
    await page.route('**/api/trpc/questions.updateQuestion*', async (route) => {
      await route.fulfill({
        json: { result: { data: { success: true } } },
      });
    });

    await page.route('**/api/trpc/questions.getQuestions*', async (route) => {
      await route.fulfill({ json: { result: { data: [] } } });
    });

    // 1. Navigate to edit page
    await page.goto(`/#/edit/${lectureId}`);

    // 2. Add a new chapter with initial question text
    const newChapterInput = page.getByPlaceholder('New chapter question');
    await newChapterInput.fill('First Question');
    await page.getByRole('button', { name: 'Add' }).click();

    // Modal should open with pre-populated question
    await expect(
      page.getByRole('heading', { name: 'Edit Chapter' }),
    ).toBeVisible();

    // Fill the answer for the first question
    await page
      .getByPlaceholder('Write your answer in Markdown...')
      .first()
      .fill('First Answer');

    // 3. Click Add Question - this triggers auto-save for the new chapter
    await page.getByRole('button', { name: 'Add Question' }).click();

    // Wait for auto-save to complete (Saved toast appears)
    await expect(page.getByRole('status')).toBeVisible();

    // Fill the second question
    await page
      .getByPlaceholder('Enter question')
      .last()
      .fill('Second Question');
    await page
      .getByPlaceholder('Write your answer in Markdown...')
      .last()
      .fill('Second Answer');

    // 4. Click Save
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    // Modal should close
    await expect(
      page.getByRole('heading', { name: 'Edit Chapter' }),
    ).not.toBeVisible();

    // 5. The chapter was created once, with one question from the auto-save
    // and one from the save.
    expect(createChapterCallCount).toBe(1);
    expect(createQuestionCallCount).toBe(2);
  });

  async function openExistingChapter(page: Page) {
    const questions = ['First', 'Second'].map((question, order) => ({
      id: `q${order}`,
      chapterId: 'c1',
      question,
      answer: '',
      order,
      isAnnotated: false,
    }));
    const responses: Record<string, unknown> = {
      'lectures.getLecture': { id: lectureId, title: 'Test', description: '' },
      'lectures.getLectures': [],
      'chapters.getChapters': [
        { id: 'c1', lectureId, order: 0, association: '' },
      ],
      'chapters.getDistinctAssociations': [],
      'questions.getFirstQuestionsByLecture': { c1: questions[0] },
      'questions.getQuestions': questions,
    };
    await page.route('**/api/trpc/*', async (route) => {
      const procedure = new URL(route.request().url()).pathname
        .split('/')
        .pop()!;
      await route.fulfill({
        json: { result: { data: responses[procedure] ?? null } },
      });
    });

    await page.goto(`/#/edit/${lectureId}`);
    await page.getByRole('button', { name: 'Edit Chapter' }).click();
  }

  test('Tab reaches the answer preview toggle in both modes', async ({
    page,
  }) => {
    await openExistingChapter(page);
    const question = page.getByPlaceholder('Enter question');
    const answer = page.getByPlaceholder('Write your answer in Markdown...');
    const preview = page.getByRole('button', { name: 'Preview', exact: true });
    const edit = page.getByRole('button', { name: 'Edit', exact: true });
    await answer.fill('**First answer**');

    for (const key of ['Enter', 'Space']) {
      await question.press('Tab');
      await expect(answer).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(preview).toBeFocused();
      await page.keyboard.press(key);
      await expect(
        page.getByText('First answer', { exact: true }),
      ).toBeVisible();

      await question.press('Tab');
      await expect(edit).toBeFocused();
      await page.keyboard.press(key);
      await expect(answer).toHaveValue('**First answer**');
    }
  });

  test('a saved question without text blocks Save with a message', async ({
    page,
  }) => {
    await openExistingChapter(page);
    const question = page.getByPlaceholder('Enter question');
    const save = page.getByRole('button', { name: 'Save', exact: true });
    const message = page.getByText('Question 2 has no text.');

    await page.getByRole('button', { name: /Second/ }).click();
    await question.fill('');
    await expect(message).toBeVisible();
    await expect(save).toBeDisabled();

    // A new blank question gets no message.
    await question.fill('Changed');
    await page.getByRole('button', { name: 'Add Question' }).click();
    await expect(question).toHaveValue('');
    await expect(message).toHaveCount(0);
    await save.click();
    await expect(
      page.getByRole('heading', { name: 'Edit Chapter' }),
    ).not.toBeVisible();
  });

  test('Cancel asks before it discards the answer of a question without text', async ({
    page,
  }) => {
    await openExistingChapter(page);
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const cancel = page.getByRole('button', { name: 'Cancel' });
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      return dialog.dismiss();
    });

    await page.getByRole('button', { name: 'Add Question' }).click();
    await cancel.click();
    await expect(heading).not.toBeVisible();
    expect(dialogs).toEqual([]);

    await page.getByRole('button', { name: 'Edit Chapter' }).click();
    await page.getByRole('button', { name: 'Add Question' }).click();
    await page
      .getByPlaceholder('Write your answer in Markdown...')
      .fill('Only an answer');
    await expect(page.getByText('Question 3 has no text.')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Save', exact: true }),
    ).toBeDisabled();
    await cancel.click();
    expect(dialogs).toEqual(['You have unsaved changes. Discard them?']);
    await expect(heading).toBeVisible();
  });

  test('Cancel and Escape ask before they discard a new chapter', async ({
    page,
  }) => {
    await openExistingChapter(page);
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const cancel = page.getByRole('button', { name: 'Cancel' });
    await cancel.click();
    await page.getByPlaceholder('New chapter question').fill('New chapter');
    await page.getByRole('button', { name: 'Add', exact: true }).click();

    page.once('dialog', (dialog) => dialog.dismiss());
    await cancel.click();
    await expect(page.getByPlaceholder('Enter question')).toHaveValue(
      'New chapter',
    );

    const asked = page.waitForEvent('dialog');
    await Promise.all([
      asked.then((dialog) => dialog.accept()),
      page.keyboard.press('Escape'),
    ]);
    await expect(heading).not.toBeVisible();
  });

  test('the delete button is large enough for touch and leaves room for the chevron', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openExistingChapter(page);

    const deleteButtons = page.getByRole('button', { name: 'Delete question' });
    await expect(deleteButtons).toHaveCount(2);
    const deleteButton = deleteButtons.first();
    const header = deleteButton.locator('..');
    const button = (await deleteButton.boundingBox())!;
    expect(button.width).toBeGreaterThanOrEqual(44);
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect((await header.boundingBox())!.height).toBe(56);

    // Tap by position, on the edge of the chevron next to the delete button.
    const chevron = (await header.locator('> svg').boundingBox())!;
    const question = page.getByPlaceholder('Enter question');
    await expect(question).toHaveValue('First');
    await page.mouse.click(chevron.x + 1, chevron.y + chevron.height / 2);
    await expect(question).toHaveCount(0);
    await expect(deleteButtons).toHaveCount(2);

    // The enlarged area is tappable up to its corner, not only the icon.
    await deleteButton.click({ position: { x: 2, y: 2 } });
    await expect(deleteButtons).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Second/ })).toBeVisible();
  });
});
