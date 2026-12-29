import { type Page, expect, test } from '@playwright/test';

/**
 * E2E test for issue #38: Association auto-complete fails sometimes
 *
 * This test verifies that:
 * 1. All newly added associations appear in the autocomplete dropdown
 * 2. Associations are visible immediately after saving (no page refresh needed)
 */
test.describe('Association Autocomplete', () => {
  const lectureId = 'lecture-assoc-test';

  /**
   * Opens a chapter with one question and no association. Returns the
   * associations that the editor saves.
   */
  const openEditor = async (page: Page, associations: string[]) => {
    const saved: string[] = [];
    const responses: Record<string, unknown> = {
      'lectures.getLecture': { id: lectureId, title: 'Test', description: '' },
      'lectures.getLectures': [],
      'chapters.getChapters': [
        { id: 'c1', lectureId, order: 0, association: '' },
      ],
      'chapters.getDistinctAssociations': associations,
      'questions.getFirstQuestionsByLecture': {},
      'questions.getQuestions': [
        { id: 'q1', chapterId: 'c1', question: 'First', answer: '', order: 0 },
      ],
    };
    await page.route('**/api/trpc/*', async (route) => {
      const procedure = new URL(route.request().url()).pathname
        .split('/')
        .pop()!;
      if (procedure === 'chapters.updateChapter') {
        const chapter = route.request().postDataJSON();
        saved.push(chapter.association);
        return route.fulfill({ json: { result: { data: chapter } } });
      }
      await route.fulfill({
        json: { result: { data: responses[procedure] ?? null } },
      });
    });
    await page.goto(`/#/edit/${lectureId}`);
    await page.getByRole('button', { name: 'Edit Chapter' }).click();
    return saved;
  };

  test('newly added associations appear in autocomplete dropdown', async ({
    page,
  }) => {
    // Track associations dynamically
    const allAssociations: string[] = [];
    const chapters: Array<{
      id: string;
      lectureId: string;
      order: number;
      association: string;
    }> = [];
    let chapterIdCounter = 0;

    const lecture = {
      id: lectureId,
      title: 'Association Test Lecture',
      description: 'Testing association autocomplete',
    };

    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await route.fulfill({ json: { result: { data: lecture } } });
    });

    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      await route.fulfill({ json: { result: { data: chapters } } });
    });

    await page.route(
      '**/api/trpc/chapters.getDistinctAssociations*',
      async (route) => {
        // Return unique, non-empty associations
        const uniqueAssociations = [
          ...new Set(allAssociations.filter((a) => a && a.trim() !== '')),
        ].sort();
        await route.fulfill({ json: { result: { data: uniqueAssociations } } });
      },
    );

    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        const firstQuestions: Record<string, { question: string }> = {};
        for (const chapter of chapters) {
          firstQuestions[chapter.id] = {
            question: `Question for ${chapter.association || 'chapter'}`,
          };
        }
        await route.fulfill({ json: { result: { data: firstQuestions } } });
      },
    );

    await page.route('**/api/trpc/chapters.createChapter*', async (route) => {
      const body = route.request().postDataJSON();
      const input = body?.['0']?.json || body;
      chapterIdCounter++;
      const newChapter = {
        id: `chapter-${chapterIdCounter}`,
        lectureId: input.lectureId,
        order: input.order,
        association: input.association || '',
      };
      chapters.push(newChapter);
      if (newChapter.association) {
        allAssociations.push(newChapter.association);
      }
      const { questions } = input;
      await route.fulfill({
        json: { result: { data: { ...newChapter, questions } } },
      });
    });

    await page.route('**/api/trpc/chapters.updateChapter*', async (route) => {
      const body = route.request().postDataJSON();
      const input = body?.['0']?.json || body;
      const chapter = chapters.find((c) => c.id === input.id);
      if (chapter && input.association !== undefined) {
        chapter.association = input.association;
        if (input.association && !allAssociations.includes(input.association)) {
          allAssociations.push(input.association);
        }
      }
      await route.fulfill({ json: { result: { data: chapter } } });
    });

    await page.route('**/api/trpc/questions.getQuestions*', async (route) => {
      await route.fulfill({ json: { result: { data: [] } } });
    });

    // Navigate to the edit page
    await page.goto(`/#/edit/${lectureId}`);

    // Wait for the page to load
    await expect(page.getByPlaceholder('New chapter question')).toBeVisible();

    // Create 5 chapters with unique associations
    const associations = [
      'Biology',
      'Chemistry',
      'Physics',
      'Mathematics',
      'History',
    ];

    for (const association of associations) {
      // Type in the new chapter question input
      const newQuestionInput = page.getByPlaceholder('New chapter question');
      await newQuestionInput.fill(`Question about ${association}`);
      await page.getByRole('button', { name: 'Add' }).click();

      // Wait for the edit modal to open
      await expect(
        page.getByRole('heading', { name: 'Edit Chapter' }),
      ).toBeVisible();

      // Fill in the association
      const associationInput = page.getByPlaceholder('Enter association');
      await associationInput.fill(association);

      // Save the chapter
      await page.getByRole('button', { name: 'Save', exact: true }).click();

      // Modal should close
      await expect(
        page.getByRole('heading', { name: 'Edit Chapter' }),
      ).not.toBeVisible();
    }

    // Now open a new chapter to verify all associations appear in dropdown
    const newQuestionInput = page.getByPlaceholder('New chapter question');
    await newQuestionInput.fill('Final question');
    await page.getByRole('button', { name: 'Add' }).click();

    // Wait for the edit modal
    await expect(
      page.getByRole('heading', { name: 'Edit Chapter' }),
    ).toBeVisible();

    // Focus the association input to trigger dropdown
    const associationInput = page.getByPlaceholder('Enter association');
    await associationInput.focus();

    // Verify all 5 associations appear in the dropdown
    for (const association of associations) {
      await expect(
        page.getByRole('button', { name: association }),
      ).toBeVisible();
    }
  });

  test('autocomplete shows matching associations when typing', async ({
    page,
  }) => {
    // Track associations dynamically
    const allAssociations: string[] = [];
    const chapters: Array<{
      id: string;
      lectureId: string;
      order: number;
      association: string;
    }> = [];
    let chapterIdCounter = 0;

    const lecture = {
      id: lectureId,
      title: 'Association Test Lecture',
      description: 'Testing association autocomplete',
    };

    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await route.fulfill({ json: { result: { data: lecture } } });
    });

    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      await route.fulfill({ json: { result: { data: chapters } } });
    });

    await page.route(
      '**/api/trpc/chapters.getDistinctAssociations*',
      async (route) => {
        const uniqueAssociations = [
          ...new Set(allAssociations.filter((a) => a && a.trim() !== '')),
        ].sort();
        await route.fulfill({ json: { result: { data: uniqueAssociations } } });
      },
    );

    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        const firstQuestions: Record<string, { question: string }> = {};
        for (const chapter of chapters) {
          firstQuestions[chapter.id] = {
            question: `Question for ${chapter.association || 'chapter'}`,
          };
        }
        await route.fulfill({ json: { result: { data: firstQuestions } } });
      },
    );

    await page.route('**/api/trpc/chapters.createChapter*', async (route) => {
      const body = route.request().postDataJSON();
      const input = body?.['0']?.json || body;
      chapterIdCounter++;
      const newChapter = {
        id: `chapter-${chapterIdCounter}`,
        lectureId: input.lectureId,
        order: input.order,
        association: input.association || '',
      };
      chapters.push(newChapter);
      if (newChapter.association) {
        allAssociations.push(newChapter.association);
      }
      const { questions } = input;
      await route.fulfill({
        json: { result: { data: { ...newChapter, questions } } },
      });
    });

    await page.route('**/api/trpc/chapters.updateChapter*', async (route) => {
      const body = route.request().postDataJSON();
      const input = body?.['0']?.json || body;
      const chapter = chapters.find((c) => c.id === input.id);
      if (chapter && input.association !== undefined) {
        chapter.association = input.association;
        if (input.association && !allAssociations.includes(input.association)) {
          allAssociations.push(input.association);
        }
      }
      await route.fulfill({ json: { result: { data: chapter } } });
    });

    await page.route('**/api/trpc/questions.getQuestions*', async (route) => {
      await route.fulfill({ json: { result: { data: [] } } });
    });

    // Navigate to the edit page
    await page.goto(`/#/edit/${lectureId}`);

    // Wait for the page to load
    await expect(page.getByPlaceholder('New chapter question')).toBeVisible();

    // Create chapters with similar association names
    const associations = ['Science-Bio', 'Science-Chem', 'Math-Algebra'];

    for (const assoc of associations) {
      const newQuestionInput = page.getByPlaceholder('New chapter question');
      await newQuestionInput.fill(`Question for ${assoc}`);
      await page.getByRole('button', { name: 'Add' }).click();

      await expect(
        page.getByRole('heading', { name: 'Edit Chapter' }),
      ).toBeVisible();

      const associationInput = page.getByPlaceholder('Enter association');
      await associationInput.fill(assoc);
      await page.getByRole('button', { name: 'Save', exact: true }).click();

      await expect(
        page.getByRole('heading', { name: 'Edit Chapter' }),
      ).not.toBeVisible();
    }

    // Open new chapter and test filtering
    const newQuestionInput = page.getByPlaceholder('New chapter question');
    await newQuestionInput.fill('Filter test');
    await page.getByRole('button', { name: 'Add' }).click();

    await expect(
      page.getByRole('heading', { name: 'Edit Chapter' }),
    ).toBeVisible();

    // Type "Science" to filter
    const associationInput = page.getByPlaceholder('Enter association');
    await associationInput.fill('Science');

    // Should show Science-Bio and Science-Chem but not Math-Algebra
    await expect(
      page.getByRole('button', { name: 'Science-Bio' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Science-Chem' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Math-Algebra' }),
    ).not.toBeVisible();
  });

  test('Escape closes an open list first and the editor only without a visible list', async ({
    page,
  }) => {
    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });

    await openEditor(page, ['Biology']);
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const associationInput = page.getByPlaceholder('Enter association');
    const suggestion = page.getByRole('button', { name: 'Biology' });

    await associationInput.click();
    await expect(suggestion).toBeVisible();
    // Held down, so that the key repeats after the list is closed.
    await page.keyboard.down('Escape');
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await expect(suggestion).toBeHidden();
    await expect(heading).toBeVisible();

    // No suggestion matches, so the first Escape is for the editor.
    await associationInput.fill('Astronomy');
    await expect(suggestion).toBeHidden();
    await page.keyboard.press('Escape');
    await expect
      .poll(() => dialogs)
      .toEqual(['You have unsaved changes. Discard them?']);
    await expect(heading).toBeVisible();
  });

  test('the list closes without a highlight when the focus leaves the field', async ({
    page,
  }) => {
    await openEditor(page, ['Biology', 'Chemistry']);
    const associationInput = page.getByPlaceholder('Enter association');
    const biology = page.getByRole('button', { name: 'Biology' });
    const chemistry = page.getByRole('button', { name: 'Chemistry' });

    await associationInput.click();
    await associationInput.press('ArrowDown');
    await page.getByRole('heading', { name: 'Edit Chapter' }).click();
    await expect(biology).toBeHidden();
    await associationInput.click();
    await expect(biology).toBeVisible();
    await associationInput.press('Enter');
    await expect(associationInput).toHaveValue('');

    await associationInput.press('Shift+Tab');
    await expect(associationInput).not.toBeFocused();
    await expect(biology).toBeHidden();

    // Tab goes through the suggestions first.
    await associationInput.click();
    await page.keyboard.press('Tab');
    await expect(biology).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(chemistry).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(chemistry).toBeHidden();
  });

  for (const key of ['Control+Enter', 'Meta+Enter']) {
    test(`${key} saves the typed text, not the highlighted suggestion`, async ({
      page,
    }) => {
      const saved = await openEditor(page, ['Biology']);
      const associationInput = page.getByPlaceholder('Enter association');

      await associationInput.fill('Bio');
      await associationInput.press('ArrowDown');
      await associationInput.press(key);
      await expect(
        page.getByRole('heading', { name: 'Edit Chapter' }),
      ).toBeHidden();
      expect(saved).toEqual(['Bio']);
    });
  }

  test('selecting a suggestion closes the list, also if others contain it', async ({
    page,
  }) => {
    await openEditor(page, ['Science', 'Science-Bio']);
    const associationInput = page.getByPlaceholder('Enter association');
    const longer = page.getByRole('button', { name: 'Science-Bio' });

    await associationInput.click();
    await page.getByRole('button', { name: 'Science', exact: true }).click();
    await expect(associationInput).toHaveValue('Science');
    await expect(associationInput).toBeFocused();
    await expect(longer).toBeHidden();

    await associationInput.fill('Sci');
    await associationInput.press('Tab');
    await page.keyboard.press('Enter');
    await expect(associationInput).toHaveValue('Science');
    await expect(associationInput).toBeFocused();
    await expect(longer).toBeHidden();

    await associationInput.fill('Sci');
    await associationInput.press('ArrowDown');
    await associationInput.press('Enter');
    await expect(associationInput).toHaveValue('Science');
    await expect(longer).toBeHidden();
  });

  test('Escape on a suggestion moves the focus to the field (#530)', async ({
    page,
  }) => {
    await openEditor(page, ['Biology']);
    const associationInput = page.getByPlaceholder('Enter association');
    const suggestion = page.getByRole('button', { name: 'Biology' });

    await associationInput.click();
    await page.keyboard.press('Tab');
    await expect(suggestion).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(suggestion).toBeHidden();
    await expect(associationInput).toBeFocused();
  });

  test('a click and the arrow keys open a closed list (#530)', async ({
    page,
  }) => {
    await openEditor(page, ['Biology', 'Chemistry']);
    const associationInput = page.getByPlaceholder('Enter association');
    const suggestion = page.getByRole('button', { name: 'Biology' });

    await associationInput.click();
    await associationInput.press('Escape');
    await expect(suggestion).toBeHidden();
    await associationInput.click();
    await expect(suggestion).toBeVisible();

    for (const [key, selected] of [
      ['ArrowDown', 'Biology'],
      ['ArrowUp', 'Chemistry'],
    ]) {
      await associationInput.fill('');
      await associationInput.press('Escape');
      await expect(suggestion).toBeHidden();
      await associationInput.press(key);
      await expect(suggestion).toBeVisible();
      await associationInput.press('Enter');
      await expect(associationInput).toHaveValue(selected);
    }
  });

  test('the highlighted suggestion is visible in a long list (#530)', async ({
    page,
  }) => {
    const associations = Array.from({ length: 10 }, (_, i) => `Topic ${i}`);
    await openEditor(page, associations);
    const associationInput = page.getByPlaceholder('Enter association');

    await associationInput.click();
    await associationInput.press('ArrowUp');
    await expect(page.getByRole('button', { name: 'Topic 9' })).toBeInViewport({
      ratio: 1,
    });
    await associationInput.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'Topic 0' })).toBeInViewport({
      ratio: 1,
    });
  });
});
