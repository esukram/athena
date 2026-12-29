import { type Page, type Route, expect, test } from '@playwright/test';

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
      const { questions } = route.request().postDataJSON();
      await route.fulfill({
        json: {
          result: {
            data: {
              id: 'new-chapter-id',
              lectureId,
              order: 0,
              association: '',
              questions,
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

    // Wait for auto-save to complete (Saved toast appears). In the dialog,
    // because everything outside of it is inert.
    await expect(page.getByRole('dialog').getByRole('status')).toBeVisible();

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

    // 5. The auto-save created the chapter with the first question, and the
    // save created the second one.
    expect(createChapterCallCount).toBe(1);
    expect(createQuestionCallCount).toBe(1);
  });

  test('a failed first save creates nothing, so Cancel leaves no empty chapter', async ({
    page,
  }) => {
    await mockApi(page, []);
    const writes: { procedure: string; questions: unknown }[] = [];
    await page.route(/api\/trpc\/\w+\.create/, async (route) => {
      const { questions } = route.request().postDataJSON();
      writes.push({
        procedure: new URL(route.request().url()).pathname.split('/').pop()!,
        questions,
      });
      await route.fulfill({ status: 500, json: {} });
    });
    page.on('dialog', (dialog) => dialog.accept());

    await page.goto(`/#/edit/${lectureId}`);
    await page.getByPlaceholder('New chapter question').fill('First');
    await page.getByRole('button', { name: 'Add' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('heading', { name: 'Edit Chapter' }),
    ).toHaveCount(0);

    // One request for all: the server stores the chapter with its question or
    // not at all.
    expect(writes).toEqual([
      {
        procedure: 'chapters.createChapter',
        questions: [expect.objectContaining({ question: 'First' })],
      },
    ]);
  });

  /** Answers a write of a question like the server after it has stored it. */
  const fulfillStored = (route: Route) =>
    route.fulfill({
      json: {
        result: { data: { order: 0, ...route.request().postDataJSON() } },
      },
    });

  async function mockApi(page: Page, chapterIds: string[]) {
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
      'lectures.getLectures': [
        { id: lectureId, title: 'Test', description: '' },
      ],
      'chapters.getChapters': chapterIds.map((id, order) => ({
        id,
        lectureId,
        order,
        association: '',
      })),
      'chapters.getChapter': { id: 'c1', lectureId, order: 0, association: '' },
      'chapters.getDistinctAssociations': [],
      'questions.getFirstQuestionsByLecture': { c1: questions[0] },
      'questions.getQuestions': questions,
      'explorer.getStatus': { status: 'ready' },
      'explorer.getLessonTitles': {},
      'explorer.getReviewList': [],
    };
    await page.route('**/api/trpc/*', async (route) => {
      const procedure = new URL(route.request().url()).pathname
        .split('/')
        .pop()!;
      if (procedure === 'questions.updateQuestion') return fulfillStored(route);
      await route.fulfill({
        json: { result: { data: responses[procedure] ?? null } },
      });
    });
  }

  async function openExistingChapter(page: Page) {
    await mockApi(page, ['c1']);
    // From the overview, so that Back stays inside the app.
    await page.goto('/');
    await page.getByRole('button', { name: 'Edit lecture' }).click();
    await page.getByRole('button', { name: 'Edit Chapter' }).click();
  }

  test('Back and a reload ask before unsaved changes are lost', async ({
    page,
  }) => {
    const dialogs: string[] = [];
    let isLeaving = false;
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type());
      return isLeaving ? dialog.accept() : dialog.dismiss();
    });
    await openExistingChapter(page);
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const answer = page.getByPlaceholder('Write your answer in Markdown...');

    // Without changes, nobody is asked.
    await expect(heading).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL('/');
    expect(dialogs).toEqual([]);

    await page.getByRole('button', { name: 'Edit lecture' }).click();
    await page.getByRole('button', { name: 'Edit Chapter' }).click();
    await answer.fill('Not saved');

    await page.goBack();
    await expect.poll(() => dialogs).toEqual(['confirm']);
    await expect(page).toHaveURL(new RegExp(`/edit/${lectureId}$`));
    await expect(answer).toHaveValue('Not saved');

    // A dismissed reload never finishes, so do not wait for it.
    await page.evaluate(() => setTimeout(() => location.reload()));
    await expect.poll(() => dialogs).toEqual(['confirm', 'beforeunload']);
    await expect(answer).toHaveValue('Not saved');

    isLeaving = true;
    await page.goBack();
    await expect(heading).toHaveCount(0);
    await expect(page).toHaveURL('/');
  });

  for (const { mode, isKept } of [
    { mode: 'learn', isKept: true },
    { mode: 'explore', isKept: false },
  ]) {
    test(`${mode}: a chapter change ${isKept ? 'keeps' : 'asks before it closes'} the open editor`, async ({
      page,
    }) => {
      let questions = 0;
      page.on('dialog', (dialog) => {
        questions++;
        return dialog.accept();
      });
      await mockApi(page, ['c1', 'c2']);
      await page.goto(`/#/${mode}/${lectureId}/c1`);
      const edit = page.getByRole('button', { name: 'Edit Chapter' });
      await expect(edit).toBeVisible();
      await page.keyboard.press('ArrowRight');
      await expect(page).toHaveURL(/c2$/);
      await edit.click();
      const answer = page.getByPlaceholder('Write your answer in Markdown...');
      await answer.fill('Not saved');

      await page.goBack();
      await expect(page).toHaveURL(/c1$/);
      if (isKept) await expect(answer).toHaveValue('Not saved');
      else await expect(answer).toHaveCount(0);
      expect(questions).toBe(isKept ? 0 : 1);
    });
  }

  for (const { mode, to, isKept } of [
    { mode: 'learn', to: 'c2', isKept: true },
    { mode: 'explore', to: 'c2', isKept: false },
    { mode: 'learn', to: 'another lecture', isKept: false },
  ]) {
    test(`${mode}: Back from ${to} ${isKept ? 'keeps' : 'closes'} an unchanged editor`, async ({
      page,
    }) => {
      await mockApi(page, ['c1', 'c2']);
      await page.goto(`/#/${mode}/${lectureId}/c1`);
      const edit = page.getByRole('button', { name: 'Edit Chapter' });
      const heading = page.getByRole('heading', { name: 'Edit Chapter' });
      await expect(edit).toBeVisible();
      if (to === 'c2') {
        await page.keyboard.press('ArrowRight');
        await expect(page).toHaveURL(/c2$/);
      } else {
        await page.evaluate(() => (location.hash = '#/learn/other/c1'));
        await expect(page).toHaveURL(/other/);
      }
      await edit.click();
      await expect(heading).toBeVisible();

      // Everything is in the cache, so no loading state removes the editor.
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${lectureId}/c1$`));
      await expect(heading).toHaveCount(isKept ? 1 : 0);
    });
  }

  test('a new chapter that was not saved after leaving can be opened again', async ({
    page,
  }) => {
    await page.clock.install();
    await mockApi(page, []);
    let fail = () => {};
    const held = new Promise<void>((resolve) => (fail = resolve));
    let requests = 0;
    await page.route('**/api/trpc/chapters.createChapter*', async (route) => {
      if (++requests === 1) {
        await held;
        return route.abort();
      }
      const chapter = route.request().postDataJSON();
      await route.fulfill({
        json: {
          result: {
            data: {
              ...chapter,
              questions: chapter.questions.map((q: object) => ({
                ...q,
                chapterId: chapter.id,
                isAnnotated: false,
              })),
            },
          },
        },
      });
    });
    page.on('dialog', (dialog) => dialog.accept());
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const notice = page.getByText('The chapter "Typed" has not been saved.');

    await page.goto('/');
    await page.getByRole('button', { name: 'Edit lecture' }).click();
    await page.getByPlaceholder('New chapter question').fill('Typed');
    await page.getByRole('button', { name: 'Add' }).click();
    await page.getByRole('button', { name: 'Add Question' }).click();
    await expect.poll(() => requests).toBe(1);
    await page.goBack();
    await expect(heading).toHaveCount(0);
    await expect(notice).toHaveCount(0);

    fail();
    await expect(notice).toBeVisible();

    // The lecture is no longer in the cache. The notice stays until it loads.
    await page.clock.fastForward('06:00');
    let load = () => {};
    const loading = new Promise<void>((resolve) => (load = resolve));
    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await loading;
      await route.fallback();
    });
    await page.getByRole('button', { name: 'Open draft' }).click();
    await expect(page.getByText('Loading...')).toBeVisible();
    await expect(notice).toBeVisible();
    load();
    await expect(page).toHaveURL(new RegExp(`/edit/${lectureId}$`));
    await expect(heading).toBeVisible();
    await expect(notice).toHaveCount(0);
    await expect(page.getByPlaceholder('Enter question')).toHaveValue('Typed');

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(heading).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    expect(requests).toBe(2);
  });

  test('questions that never load give a message', async ({ page }) => {
    await page.clock.install();
    await mockApi(page, ['c1']);
    await page.route('**/api/trpc/questions.getQuestions*', () => {});
    await page.goto(`/#/edit/${lectureId}`);
    await page.getByRole('button', { name: 'Edit Chapter' }).click();
    await page.clock.runFor(1000);
    await expect(
      page.getByText('The questions are being loaded...'),
    ).toBeVisible();
    await page.clock.runFor(10_000);
    await expect(page.getByRole('alert')).toHaveText(
      'The questions of the chapter could not be loaded. Please try again.',
    );
  });

  test('a save that never ends can be left, found again and retried', async ({
    page,
  }) => {
    await page.clock.install();
    await openExistingChapter(page);
    const updates: { answer: string }[] = [];
    await page.route('**/api/trpc/questions.updateQuestion*', async (route) => {
      updates.push(route.request().postDataJSON());
      // The first request never gets an answer.
      if (updates.length > 1) {
        await fulfillStored(route);
      }
    });
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      return dialog.accept();
    });
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const answer = page.getByPlaceholder('Write your answer in Markdown...');
    const message = page.getByText('Saving takes longer than expected.');

    await answer.fill('Important');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Saving...' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(heading).toBeVisible();
    await expect.poll(() => updates.length).toBe(1);

    // Escape works as soon as the message is there. Sent by the page in the same
    // task: a key press of the test would arrive later, but not always.
    await page.evaluate(() => {
      new MutationObserver((_, observer) => {
        const { body } = document;
        if (!body.innerText.includes('Saving takes longer')) return;
        observer.disconnect();
        body.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.clock.fastForward(10_000);
    await expect(heading).toHaveCount(0);
    expect(dialogs).toEqual([
      expect.stringContaining('Your changes are still being saved.'),
    ]);

    await page.getByRole('button', { name: 'Edit Chapter' }).click();
    await expect(message).toBeVisible();
    await expect(answer).toHaveValue('Important');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(heading).toHaveCount(0);
    expect(updates.map((update) => update.answer)).toEqual([
      'Important',
      'Important',
    ]);
  });

  test('a failed auto-save gives a message, and a draft from before is marked', async ({
    page,
  }) => {
    await openExistingChapter(page);
    let isFailing = true;
    await page.route('**/api/trpc/questions.updateQuestion*', (route) =>
      isFailing ? route.abort() : fulfillStored(route),
    );
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const answer = page.getByPlaceholder('Write your answer in Markdown...');
    const add = page.getByRole('button', { name: 'Add Question' });
    const failed = page.getByText('Saving failed. Please try again.');
    const restored = page.getByText('You are editing an earlier draft');

    await answer.fill('Important');
    await add.click();
    await expect(failed).toBeVisible();
    isFailing = false;
    await add.click();
    // The message is also hidden while the auto-save runs, so wait for its end.
    await expect(page.getByText('Changes saved')).toBeVisible();
    await expect(failed).toHaveCount(0);

    // Leave while an auto-save runs that then fails.
    let fail = () => {};
    const held = new Promise<void>((resolve) => (fail = resolve));
    await page.route('**/api/trpc/questions.updateQuestion*', async (route) => {
      await held;
      await route.abort();
    });
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: /First/ }).click();
    await answer.fill('Draft');
    const sent = page.waitForRequest('**/api/trpc/questions.updateQuestion*');
    await add.click();
    await sent;
    await expect(restored).toHaveCount(0);
    await page.goBack();
    await expect(heading).toHaveCount(0);
    fail();

    await page.getByRole('button', { name: 'Edit lecture' }).click();
    await page.getByRole('button', { name: 'Edit Chapter' }).click();
    await expect(restored).toBeVisible();
    await expect(failed).toBeVisible();
    await expect(answer).toHaveValue('Draft');

    // Cancel drops the draft.
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Edit Chapter' }).click();
    await expect(heading).toBeVisible();
    await expect(restored).toHaveCount(0);
  });

  test('newer text from another tab is kept until the user chooses', async ({
    page,
  }) => {
    await openExistingChapter(page);
    // Another tab has saved since the editor was opened.
    let stored = { question: 'First', answer: 'From another tab' };
    await page.route('**/api/trpc/questions.updateQuestion*', async (route) => {
      const { id, question, answer, replaces } = route.request().postDataJSON();
      const isKnown = replaces.some(
        (known: typeof stored) => known.answer === stored.answer,
      );
      if (isKnown) stored = { question, answer };
      await route.fulfill({
        json: { result: { data: { id, ...stored, order: 0 } } },
      });
    });
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const answer = page.getByPlaceholder('Write your answer in Markdown...');
    const save = page.getByRole('button', { name: 'Save', exact: true });

    await answer.fill('Mine');
    await save.click();
    await expect(
      page.getByText('Question 1 was changed in another tab'),
    ).toBeVisible();
    await expect(
      page.getByText('From another tab', { exact: true }),
    ).toBeVisible();
    await expect(save).toBeDisabled();
    expect(stored.answer).toBe('From another tab');

    await page.getByRole('button', { name: 'Keep my text' }).click();
    await expect(page.getByRole('button', { name: /First/ })).toBeFocused();
    await expect(answer).toHaveValue('Mine');
    await save.click();
    await expect(heading).toHaveCount(0);
    expect(stored.answer).toBe('Mine');
  });

  test('a question deleted in another tab can be kept with the typed text', async ({
    page,
  }) => {
    await openExistingChapter(page);
    let created: unknown;
    await page.route('**/api/trpc/questions.updateQuestion*', (route) =>
      route.fulfill({ json: { result: {} } }),
    );
    await page.route('**/api/trpc/questions.createQuestion*', (route) => {
      created = route.request().postDataJSON();
      return route.fulfill({ json: { result: { data: created } } });
    });
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const save = page.getByRole('button', { name: 'Save', exact: true });

    await page
      .getByPlaceholder('Write your answer in Markdown...')
      .fill('Mine');
    await save.click();
    await expect(
      page.getByText('Question 1 was deleted in another tab'),
    ).toBeVisible();
    await expect(save).toBeDisabled();

    await page.getByRole('button', { name: 'Keep the question' }).click();
    await expect(page.getByRole('button', { name: /First/ })).toBeFocused();
    await save.click();
    await expect(heading).toHaveCount(0);
    expect(created).toMatchObject({ question: 'First', answer: 'Mine' });
  });

  test('a chapter deleted in another tab can be kept or given up', async ({
    page,
  }) => {
    await openExistingChapter(page);
    await page.route('**/api/trpc/chapters.updateChapter*', (route) =>
      route.fulfill({ json: { result: {} } }),
    );
    let created: unknown;
    await page.route('**/api/trpc/chapters.createChapter*', (route) => {
      created = route.request().postDataJSON();
      return route.fulfill({ json: { result: { data: created } } });
    });
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const association = page.getByLabel('Association');
    const save = page.getByRole('button', { name: 'Save', exact: true });
    const message = page.getByText('This chapter was deleted in another tab');

    await association.fill('Mine');
    await save.click();
    await expect(message).toHaveCount(2);
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: 'Keep the chapter' }).click();
    await expect(association).toBeFocused();
    await expect(message).toHaveCount(0);
    await save.click();
    await expect(heading).toHaveCount(0);
    expect(created).toMatchObject({
      id: 'c1',
      association: 'Mine',
      questions: [{ question: 'First' }, { question: 'Second' }],
    });

    await page.getByRole('button', { name: 'Edit Chapter' }).click();
    await association.fill('Mine');
    await save.click();
    await page.getByRole('button', { name: 'Discard the chapter' }).click();
    await expect(heading).toHaveCount(0);
  });

  test('a lecture deleted in another tab is reported, without a retry', async ({
    page,
  }) => {
    await mockApi(page, []);
    let requests = 0;
    await page.route('**/api/trpc/chapters.createChapter*', (route) => {
      requests++;
      return route.fulfill({
        status: 404,
        json: {
          error: {
            message: `Lecture not found: ${lectureId}`,
            code: -32004,
            data: { code: 'NOT_FOUND', httpStatus: 404 },
          },
        },
      });
    });
    const save = page.getByRole('button', { name: 'Save', exact: true });

    await page.goto(`/#/edit/${lectureId}`);
    await page.getByPlaceholder('New chapter question').fill('Typed');
    await page.getByRole('button', { name: 'Add' }).click();
    await save.click();
    await expect(
      page.getByText('This lecture was deleted in another tab'),
    ).toBeVisible();
    await expect(page.getByText('Saving failed.')).toHaveCount(0);
    await expect(save).toBeDisabled();
    await page.keyboard.press('Control+Enter');
    await expect(page.getByPlaceholder('Enter question')).toHaveValue('Typed');
    expect(requests).toBe(1);
  });

  test('learn: a chapter deleted in another tab is kept after a failed try', async ({
    page,
  }) => {
    await mockApi(page, ['c1']);
    await page.goto(`/#/learn/${lectureId}/c1`);
    await page.getByRole('button', { name: 'Edit Chapter' }).click();
    // Without the chapter in this list, Learn would remove the editor.
    let lists = 0;
    await page.route('**/api/trpc/chapters.getChapters*', (route) => {
      lists++;
      return route.fulfill({ json: { result: { data: [] } } });
    });
    await page.route('**/api/trpc/chapters.updateChapter*', (route) =>
      route.fulfill({ json: { result: {} } }),
    );
    let tries = 0;
    await page.route('**/api/trpc/chapters.createChapter*', (route) =>
      ++tries === 1
        ? route.abort()
        : route.fulfill({
            json: { result: { data: route.request().postDataJSON() } },
          }),
    );
    const association = page.getByLabel('Association');
    const save = page.getByRole('button', { name: 'Save', exact: true });

    await association.fill('Mine');
    await save.click();
    await page.getByRole('button', { name: 'Keep the chapter' }).click();
    await save.click();
    await expect(page.getByText('Saving failed.')).toBeVisible();
    await expect(association).toHaveValue('Mine');
    expect(lists).toBe(0);

    await save.click();
    await expect.poll(() => tries).toBe(2);
    // The list is loaded again only now.
    await expect.poll(() => lists).toBeGreaterThan(0);
  });

  for (const { mode, chapters, left } of [
    { mode: 'learn', chapters: ['c1'], left: [] },
    { mode: 'explore', chapters: ['c1'], left: [] },
    // Explorer loads the cards of the other chapter.
    { mode: 'explore', chapters: ['c1', 'c2'], left: ['c2'] },
  ]) {
    test(`${mode}: the draft is offered again if its chapter disappears and ${left.length} are left (#599)`, async ({
      page,
    }) => {
      await mockApi(page, chapters);
      await page.goto(`/#/${mode}/${lectureId}/c1`);
      await page.getByRole('button', { name: 'Edit Chapter' }).click();
      const answer = page.getByPlaceholder('Write your answer in Markdown...');
      await answer.fill('Not saved');

      await mockApi(page, left);
      await page.evaluate(() =>
        window.dispatchEvent(new Event('visibilitychange')),
      );
      await expect(
        page.getByText('The chapter "First" has not been saved.'),
      ).toBeVisible();
      await expect(answer).toHaveCount(0);

      await page.getByRole('button', { name: 'Open draft' }).click();
      await expect(page).toHaveURL(new RegExp(`/edit/${lectureId}$`));
      await expect(answer).toHaveValue('Not saved');
    });
  }

  const deleteLectureElsewhere = async (page: Page) => {
    await page.route('**/api/trpc/lectures.getLecture?*', (route) =>
      route.fulfill({ json: { result: { data: null } } }),
    );
    await page.route('**/api/trpc/chapters.createChapter*', (route) =>
      route.fulfill({
        status: 404,
        json: {
          error: {
            message: `Lecture not found: ${lectureId}`,
            code: -32004,
            data: { code: 'NOT_FOUND', httpStatus: 404 },
          },
        },
      }),
    );
  };

  test('the open editor stays if the page finds that its lecture was deleted (#612)', async ({
    page,
  }) => {
    await mockApi(page, []);
    await page.goto(`/#/edit/${lectureId}`);
    await page.getByPlaceholder('New chapter question').fill('Typed');
    await page.getByRole('button', { name: 'Add' }).click();
    const answer = page.getByPlaceholder('Write your answer in Markdown...');
    await answer.fill('Not saved');

    await deleteLectureElsewhere(page);
    await page.evaluate(() =>
      window.dispatchEvent(new Event('visibilitychange')),
    );
    await expect(page.getByText('Lecture not found')).toBeVisible();
    await expect(answer).toHaveValue('Not saved');
    await expect(answer).toBeFocused();

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      page.getByText('This lecture was deleted in another tab'),
    ).toBeVisible();
    await expect(answer).toHaveValue('Not saved');
  });

  test('a draft that was left during a save opens without its lecture (#612)', async ({
    page,
  }) => {
    await mockApi(page, []);
    await page.goto('/');
    await page.getByRole('button', { name: 'Edit lecture' }).click();
    await page.getByPlaceholder('New chapter question').fill('Typed');
    await page.getByRole('button', { name: 'Add' }).click();

    await deleteLectureElsewhere(page);
    let answerSave = () => {};
    const held = new Promise<void>((resolve) => (answerSave = resolve));
    await page.route('**/api/trpc/chapters.createChapter*', async (route) => {
      await held;
      await route.fallback();
    });
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.goBack();
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    await expect(heading).toHaveCount(0);
    answerSave();

    await page.getByRole('button', { name: 'Open draft' }).click();
    await expect(page.getByText('Lecture not found')).toBeVisible();
    await expect(page.getByPlaceholder('Enter question')).toHaveValue('Typed');
    await expect(
      page.getByText('This lecture was deleted in another tab'),
    ).toBeVisible();
  });

  for (const mode of ['learn', 'explore']) {
    test(`${mode}: the draft can be opened if its lecture was deleted (#612)`, async ({
      page,
    }) => {
      await mockApi(page, ['c1']);
      await page.goto(`/#/${mode}/${lectureId}/c1`);
      await page.getByRole('button', { name: 'Edit Chapter' }).click();
      const answer = page.getByPlaceholder('Write your answer in Markdown...');
      await answer.fill('Not saved');

      await deleteLectureElsewhere(page);
      await page.evaluate(() =>
        window.dispatchEvent(new Event('visibilitychange')),
      );
      const open = page.getByRole('button', { name: 'Open draft' });
      await open.click();
      await expect(page).toHaveURL(new RegExp(`/edit/${lectureId}$`));
      await expect(answer).toHaveValue('Not saved');
      await expect(open).toHaveCount(0);

      page.on('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(answer).toHaveCount(0);
      await expect(page.getByText('Lecture not found')).toBeVisible();
      await expect(open).toHaveCount(0);
    });
  }

  test('Save keeps the focus, so Enter tries again after a failure (#457)', async ({
    page,
  }) => {
    await openExistingChapter(page);
    const answers: (() => void)[] = [];
    await page.route('**/api/trpc/questions.updateQuestion*', async (route) => {
      const isFirst = answers.length === 0;
      await new Promise<void>((resolve) => answers.push(resolve));
      await (isFirst ? route.abort() : fulfillStored(route));
    });
    const answer = page.getByPlaceholder('Write your answer in Markdown...');
    const save = page.getByRole('button', { name: 'Save', exact: true });

    await answer.fill('Mine');
    await save.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => answers.length).toBe(1);
    const saving = page.getByRole('button', { name: 'Saving...' });
    await expect(saving).toBeFocused();
    await expect(saving).toBeDisabled();
    // Neither of them starts a second write.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+Enter');

    answers[0]();
    await expect(page.getByText('Saving failed.')).toBeVisible();
    expect(answers).toHaveLength(1);
    await expect(save).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => answers.length).toBe(2);

    // What is typed now is not part of that save.
    await answer.fill('Mine, and more');
    answers[1]();
    await expect(
      page.getByText('Your last changes are not saved yet'),
    ).toBeVisible();
    await expect(answer).toHaveValue('Mine, and more');
  });

  test('a question with newer text from another tab is not deleted unseen', async ({
    page,
  }) => {
    await openExistingChapter(page);
    const newer = { question: 'First', answer: 'From another tab' };
    let isDeleted = false;
    await page.route('**/api/trpc/questions.deleteQuestion*', (route) => {
      const { id, replaces } = route.request().postDataJSON();
      isDeleted = replaces.some(
        (known: typeof newer) => known.answer === newer.answer,
      );
      return route.fulfill({
        json: {
          result: isDeleted ? {} : { data: { id, ...newer, order: 0 } },
        },
      });
    });
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const save = page.getByRole('button', { name: 'Save', exact: true });

    await page.getByTitle('Delete question').first().click();
    await save.click();
    await expect(page.getByText('You deleted question 1, but')).toBeVisible();
    await expect(
      page.getByRole('paragraph').filter({ hasText: /^From another tab$/ }),
    ).toBeVisible();
    await expect(save).toBeDisabled();
    expect(isDeleted).toBe(false);

    // Not the icon button, which has the same name.
    await page.getByText('Delete question', { exact: true }).click();
    await expect(page.getByRole('button', { name: /Second/ })).toBeFocused();
    await save.click();
    await expect(heading).toHaveCount(0);
    expect(isDeleted).toBe(true);
  });

  test('questions that cannot be loaded give a message instead of an empty editor', async ({
    page,
    context,
  }) => {
    await mockApi(page, ['c1']);
    await page.goto(`/#/edit/${lectureId}`);
    const edit = page.getByRole('button', { name: 'Edit Chapter' });
    const heading = page.getByRole('heading', { name: 'Edit Chapter' });
    const message = page.getByRole('alert');
    await expect(edit).toBeVisible();

    await context.setOffline(true);
    await page.route('**/api/trpc/questions.getQuestions*', (route) =>
      route.abort(),
    );
    await edit.click();
    await expect(message).toHaveText(
      'The questions of the chapter could not be loaded. Please try again.',
    );
    await expect(heading).toHaveCount(0);

    await page.unroute('**/api/trpc/questions.getQuestions*');
    await context.setOffline(false);
    await edit.click();
    await expect(heading).toBeVisible();
    await expect(message).toHaveCount(0);
  });

  test('the open editor keeps the focus and gives it back', async ({
    page,
  }) => {
    await openExistingChapter(page);
    const editor = page.getByRole('dialog', { name: 'Edit Chapter' });
    const edit = page.getByRole('button', { name: 'Edit Chapter' });
    await expect(editor).toBeFocused();

    // Between the last and the first control, the browser itself has the focus.
    const isBehind = () =>
      page.evaluate(
        () =>
          document.activeElement !== document.body &&
          !document.activeElement?.closest('dialog'),
      );
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await save.focus();
    for (const key of ['Tab', 'Shift+Tab']) {
      for (let i = 0; i < 15; i++) {
        await page.keyboard.press(key);
        expect(await isBehind()).toBe(false);
      }
    }

    // Some browsers close it without asking the page.
    await editor.evaluate((dialog: HTMLDialogElement) => dialog.close());
    await expect(editor).toBeFocused();
    expect(await editor.evaluate((dialog) => dialog.matches(':modal'))).toBe(
      true,
    );

    // A second Escape must not close it without the question either.
    await page.getByPlaceholder('Enter question').fill('Not saved');
    let questions = 0;
    page.on('dialog', (dialog) =>
      ++questions < 3 ? dialog.dismiss() : dialog.accept(),
    );
    for (const asked of [1, 2]) {
      await page.keyboard.press('Escape');
      await expect.poll(() => questions).toBe(asked);
      await expect(editor).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(edit).toBeFocused();
  });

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

  test('Enter adds an empty line to the answer, and Ctrl+Z undoes it (#538)', async ({
    page,
  }) => {
    await openExistingChapter(page);
    const answer = page.getByPlaceholder('Write your answer in Markdown...');
    await answer.click();
    await page.keyboard.type('First second');

    for (let i = 0; i < 'second'.length; i++) {
      await page.keyboard.press('ArrowLeft');
    }
    await page.keyboard.press('Enter');
    await page.keyboard.type('the ');
    await expect(answer).toHaveValue('First \n\nthe second');

    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Enter');
    await expect(answer).toHaveValue('\n\n');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(answer).toHaveValue('First \n\nthe second');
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
    await expect(save).toHaveCSS('opacity', '0.5');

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
    await expect(page.getByPlaceholder('New chapter question')).toBeFocused();
  });

  test('the chapters and the editor fit on a narrow phone', async ({
    browser,
  }) => {
    // On a phone, a page that is too wide also makes the editor too wide.
    const page = await browser.newPage({
      viewport: { width: 320, height: 800 },
      isMobile: true,
      // The labels are longer than in English.
      locale: 'de-DE',
    });
    await mockApi(page, ['c1']);
    await page.goto(`/#/edit/${lectureId}`);
    const edit = page.getByRole('button', { name: 'Kapitel bearbeiten' });
    await expect(edit).toBeVisible();
    const pageWidth = () =>
      page.evaluate(() => document.documentElement.scrollWidth);
    expect(await pageWidth()).toBe(320);

    await edit.click();
    const editor = (await page.getByRole('dialog').boundingBox())!;
    expect(editor.x + editor.width).toBeLessThanOrEqual(320);
    await page.close();
  });

  test('the delete button is large enough for touch and leaves room for the chevron', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openExistingChapter(page);

    const deleteButtons = page.getByRole('button', { name: 'Delete question' });
    await expect(deleteButtons).toHaveCount(2);
    const deleteButton = page.getByRole('button', {
      name: 'Delete question 1',
    });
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
