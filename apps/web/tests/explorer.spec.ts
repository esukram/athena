import { type Page, expect, test } from '@playwright/test';

import {
  type DraftView,
  type ExplorerLessonView,
  type PictureLabel,
  type PlacePictureView,
  sourceTextOf,
} from '@athena/domain/explorer';

const lectureId = 'lecture-1';
const chapters = [
  { id: 'c1', lectureId, order: 0, association: '12 Kreislauf' },
  { id: 'c2', lectureId, order: 1, association: '' },
];
const questions = [
  {
    id: 'q1',
    chapterId: 'c1',
    question: '! Thrombose',
    answer:
      '**Definition:** Blutgerinnsel\n\nMeist in den Beinen.\n\n**Ursache:** Stase\n\n- langes Sitzen',
    order: 0,
    isAnnotated: false,
  },
  {
    id: 'q2',
    chapterId: 'c1',
    question: 'Virchow-Trias',
    answer: 'Drei Faktoren',
    order: 1,
    isAnnotated: false,
  },
  {
    id: 'q3',
    chapterId: 'c2',
    question: 'Embolie',
    answer: '',
    order: 0,
    isAnnotated: false,
  },
];

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Mocks the API. The status changes with every request until the last one is
 * reached. Returns the input of every `updateQuestion` call.
 */
async function mockApi(
  page: Page,
  ...statuses: ('checking' | 'off' | 'paused' | 'ready')[]
) {
  const updates: unknown[] = [];
  const cards = questions.map((question) => ({ ...question }));
  const drafts = new Map<string, DraftView>();
  let lesson: ExplorerLessonView | null = null;
  const questionPictures: Record<string, PlacePictureView> = {};
  const picture: PlacePictureView = {
    current: null,
    proposal: null,
    placeCount: 0,
  };
  await page.route('**/api/explorer/pictures/*', (route) =>
    route.fulfill({ contentType: 'image/png', body: PIXEL }),
  );
  const lecture = { id: lectureId, title: 'Pathologie', description: 'A & B' };
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedure = url.pathname.split('/').at(-1);
    const input = JSON.parse(url.searchParams.get('input') ?? '{}');
    const reply = (data: unknown) =>
      route.fulfill({ json: { result: { data } } });
    switch (procedure) {
      case 'explorer.getStatus':
        return reply(statuses.length > 1 ? statuses.shift() : statuses[0]);
      case 'explorer.getLesson':
        return reply(input.chapterId === 'c1' ? lesson : null);
      case 'explorer.getLessonTitles':
        return reply(lesson ? { c1: lesson.title } : {});
      case 'explorer.getDraft':
        return reply({
          draft: drafts.get(input.chapterId) ?? null,
          pauseReason: null,
        });
      case 'explorer.getReviewList':
        return reply({
          chapterIds: ['c1', 'c2'].filter((id) => {
            const pictures = id === 'c1' ? Object.values(questionPictures) : [];
            return [
              drafts.get(id),
              ...pictures.map(({ proposal }) => proposal),
            ].some(
              (item) => item?.state === 'ready' || item?.state === 'failed',
            );
          }),
          nextDueAt: null,
        });
      case 'explorer.getPicture':
        return reply({ ...picture, pauseReason: null });
      case 'explorer.getQuestionPictures':
        return reply({
          pictures: input.chapterId === 'c1' ? questionPictures : {},
          pauseReason: 'daily-limit',
        });
      case 'explorer.requestPicture': {
        const { questionId } = route.request().postDataJSON();
        questionPictures[questionId] = {
          current: null,
          proposal: {
            state: 'ready',
            isNewWanted: false,
            isBulk: false,
            error: null,
            picture: {
              id: 'q-picture',
              alt: 'Eine verschlossene Vene',
              labels: [{ x: 40, y: 50, name: 'Thrombus', text: 'Er haftet.' }],
            },
          },
          placeCount: 0,
        };
        return reply(null);
      }
      case 'explorer.savePicture': {
        const { questionId, illustrationId, alt, labels } = route
          .request()
          .postDataJSON();
        // The server trims the texts.
        const saved = {
          id: illustrationId,
          alt: alt.trim(),
          labels: labels.map((label: PictureLabel) => ({
            ...label,
            name: label.name.trim(),
            text: label.text.trim(),
          })),
        };
        if (questionId) {
          questionPictures[questionId] = {
            current: saved,
            proposal: null,
            placeCount: 1,
          };
          return reply(null);
        }
        picture.current = saved;
        picture.proposal = null;
        lesson = lesson && { ...lesson, picture: saved };
        return reply(null);
      }
      case 'explorer.requestMissingPictures':
        for (const id of route.request().postDataJSON().questionIds) {
          questionPictures[id] = {
            current: null,
            proposal: {
              state: 'waiting',
              isNewWanted: false,
              isBulk: true,
              error: null,
              picture: null,
            },
            placeCount: 0,
          };
        }
        return reply(null);
      case 'explorer.removePicture':
        delete questionPictures[route.request().postDataJSON().questionId];
        return reply(null);
      case 'explorer.requestDraft':
        drafts.set(route.request().postDataJSON().chapterId, {
          state: 'waiting',
          text: null,
          isStale: false,
          error: null,
        });
        return reply(null);
      case 'explorer.saveLesson': {
        const { title, intro, sourceText } = route.request().postDataJSON();
        const current = cards.filter((q) => q.chapterId === 'c1');
        if (sourceText !== sourceTextOf(current)) {
          return route.fulfill({
            status: 409,
            json: {
              error: { message: '', code: -32009, data: { code: 'CONFLICT' } },
            },
          });
        }
        lesson = { title, intro, isStale: false, picture: picture.current };
        drafts.delete('c1');
        return reply(null);
      }
      case 'questions.deleteQuestion':
        lesson = lesson && { ...lesson, isStale: true };
        return route.fulfill({ json: { result: {} } });
      case 'lectures.getLectures':
        return reply([{ ...lecture, chapterCount: 2, questionCount: 3 }]);
      case 'lectures.getLecture':
        return reply(lecture);
      case 'chapters.getChapter':
        return reply({ id: input.id, lectureId, association: '', order: 0 });
      case 'chapters.getChapters':
        return reply(chapters);
      case 'chapters.searchChapters':
        return reply([{ ...chapters[1], firstQuestion: questions[2] }]);
      case 'chapters.getDistinctAssociations':
        return reply([]);
      case 'questions.getFirstQuestionsByLecture':
        return reply({ c1: questions[0], c2: questions[2] });
      case 'questions.getQuestions':
        return reply(cards.filter((q) => q.chapterId === input.chapterId));
      case 'questions.updateQuestion':
        updates.push(route.request().postDataJSON());
        return reply(questions[0]);
      default:
        return route.abort();
    }
  });
  return {
    updates,
    cards,
    drafts,
    picture,
    questionPictures,
    statuses,
    setLesson: (value: ExplorerLessonView) => (lesson = value),
  };
}

test('without a valid key there is no Explorer, and its links open Learn', async ({
  page,
}) => {
  await mockApi(page, 'off');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Learn' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Explore' })).toHaveCount(0);

  await page.goto(`/#/explore/${lectureId}/c2?step=recall`);
  await expect(page).toHaveURL(new RegExp(`#/learn/${lectureId}/c2$`));
  await expect(page.getByRole('heading', { name: 'Embolie' })).toBeVisible();
});

test('a page opened while the server still checks its key gets Explorer', async ({
  page,
}) => {
  await mockApi(page, 'checking', 'ready');
  await page.goto(`/#/explore/${lectureId}/c2`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Embolie' }),
  ).toBeVisible();
});

test('leads through a chapter: discover, read, recall', async ({ page }) => {
  const { updates, drafts } = await mockApi(page, 'paused');
  drafts.set('c2', readyDraft('Embolie'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore' }).click();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Thrombose', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Marked as important')).toBeVisible();

  await page.getByRole('button', { name: 'Read exam knowledge' }).click();
  await expect(page.getByRole('term').first()).toHaveText('Definition');
  await expect(page.getByRole('definition').nth(1)).toHaveText('Stase');
  await expect(page.getByText('Meist in den Beinen.')).toBeVisible();
  await expect(page.getByText('langes Sitzen')).toBeVisible();
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(page.getByText('Drei Faktoren')).toBeVisible();

  await page.getByRole('button', { name: 'Recall now' }).click();
  await expect(page).toHaveURL(/step=recall$/);
  await expect(page.getByText('Blutgerinnsel')).toHaveCount(0);
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await expect(page.getByText('Blutgerinnsel')).toBeVisible();
  await page.getByRole('button', { name: 'Review again' }).click();
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(
    page.getByRole('heading', { name: '1 of 2 marked for practice' }),
  ).toBeVisible();
  // "Got it" must not touch a flag the author may have set.
  expect(updates).toEqual([{ id: 'q1', isAnnotated: true }]);

  await page.getByRole('button', { name: 'Learning path' }).click();
  const path = page.getByRole('dialog', { name: 'Learning path' });
  await expect(path.getByLabel('Completed')).toHaveCount(1);
  await expect(path.getByRole('button', { name: /To review/ })).toHaveText(
    /Embolie/,
  );
  await path.getByRole('button', { name: /Embolie/ }).click();
  await expect(path).toBeHidden();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Embolie' }),
  ).toBeVisible();

  // A chapter without answers has nothing to recall and never counts as done.
  await page.getByRole('button', { name: 'Recall', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Nothing to recall here yet' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Learning path' }).click();
  await expect(path.getByLabel('Completed')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(path).toBeHidden();

  // Arrow keys with a modifier belong to the browser (Alt+Left is "back").
  const historyLength = () => page.evaluate(() => window.history.length);
  const lengthBefore = await historyLength();
  for (const modifier of ['Alt', 'Control', 'Meta', 'Shift']) {
    await page.keyboard.press(`${modifier}+ArrowLeft`);
    await page.keyboard.press(`${modifier}+ArrowRight`);
  }
  expect(await historyLength()).toBe(lengthBefore);
  // Two quick arrow keys: the second one starts from the chapter that the first
  // one opened. Both in one task, before a navigation that renders later.
  await page.evaluate(() => {
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key }));
    }
  });
  await expect(page).toHaveURL(new RegExp(`#/explore/${lectureId}/c2$`));
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(new RegExp(`#/explore/${lectureId}/c1$`));
});

test('opening what is already open adds no history entry', async ({ page }) => {
  await mockApi(page, 'ready');
  const historyLength = () => page.evaluate(() => window.history.length);
  // The first chapter is open without its id in the URL.
  await page.goto(`/#/explore/${lectureId}`);
  const heading = page.getByRole('heading', { level: 1, name: 'Thrombose' });
  await expect(heading).toBeVisible();
  const lengthAtStart = await historyLength();

  await page.getByRole('button', { name: 'Learning path' }).click();
  const path = page.getByRole('dialog', { name: 'Learning path' });
  await path.getByRole('button', { name: /Thrombose/ }).click();
  await expect(path).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`#/explore/${lectureId}/c1$`));
  expect(await historyLength()).toBe(lengthAtStart);

  await page
    .getByRole('button', { name: 'Exam knowledge', exact: true })
    .dblclick();
  await expect(page).toHaveURL(/c1\?step=read$/);
  expect(await historyLength()).toBe(lengthAtStart + 1);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/explore/${lectureId}/c1$`));
  await expect(heading).toBeVisible();
});

test('a question of the read step has an address of its own', async ({
  page,
}) => {
  await mockApi(page, 'ready');
  const heading = (name: string) =>
    page.getByRole('heading', { level: 2, name, exact: true });
  await page.goto(`/#/explore/${lectureId}/c1?step=read`);
  await expect(heading('Thrombose')).toBeVisible();
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(page).toHaveURL(/c1\?step=read&question=q2$/);
  await expect(heading('Virchow-Trias')).toBeVisible();

  await page.reload();
  await expect(heading('Virchow-Trias')).toBeVisible();
  // The step that is open stays at its question.
  await page
    .getByRole('button', { name: 'Exam knowledge', exact: true })
    .click();
  await expect(page).toHaveURL(/question=q2$/);

  await page.goBack();
  await expect(heading('Thrombose')).toBeVisible();
  await page.goForward();
  await expect(heading('Virchow-Trias')).toBeVisible();

  // A question that is gone.
  await page.goto(`/#/explore/${lectureId}/c1?step=read&question=gone`);
  await expect(heading('Thrombose')).toBeVisible();
});

for (const [step, first] of [
  ['read', 'Next question'],
  ['recall', 'Reveal answer'],
] as const) {
  test(`the lesson editor leads back to the question of the ${step} step`, async ({
    page,
  }) => {
    await mockApi(page, 'ready');
    const heading = page.getByRole('heading', {
      level: 2,
      name: 'Virchow-Trias',
    });
    const address = new RegExp(`c1\\?step=${step}&question=q2$`);
    await page.goto(`/#/explore/${lectureId}/c1?step=${step}`);
    await page.getByRole('button', { name: first }).click();
    if (step === 'recall') {
      await page.getByRole('button', { name: 'Review again' }).click();
    }
    await expect(page).toHaveURL(address);

    const intro = page.getByLabel('Intro', { exact: true });
    for (const leave of [
      () => page.getByRole('button', { name: 'Cancel' }).click(),
      () => page.getByRole('link', { name: 'Back to chapter' }).click(),
      () => page.goBack(),
      async () => {
        await page.getByLabel('Title', { exact: true }).fill('Thrombose');
        await intro.fill('Ein Gerinnsel.');
        await page.getByRole('button', { name: 'Accept' }).click();
      },
    ]) {
      await page
        .getByRole('button', { name: 'Edit intro and pictures' })
        .click();
      await expect(intro).toBeVisible();
      await leave();
      await expect(page).toHaveURL(address);
      await expect(heading).toBeVisible();
    }

    if (step === 'recall') {
      // What was marked before the editor still counts.
      await page.getByRole('button', { name: 'Reveal answer' }).click();
      await page.getByRole('button', { name: 'Got it' }).click();
      await expect(
        page.getByRole('heading', { name: '1 of 2 marked for practice' }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Once more' }).click();
      await expect(
        page.getByRole('heading', { level: 2, name: 'Thrombose' }),
      ).toBeVisible();
    }
  });
}

test('the chapter editor starts at the question on the page', async ({
  page,
}) => {
  const { cards } = await mockApi(page, 'ready');
  // Too many for the window. The first one has nothing to recall.
  cards[0].answer = '';
  for (let order = 2; order < 20; order++) {
    cards.push({ ...cards[1], id: `more-${order}`, question: `More ${order}` });
  }
  const dialog = page.getByRole('dialog');
  const row = (name: string) => dialog.getByRole('button', { name });
  const openEditor = () =>
    page.getByRole('button', { name: 'Edit Chapter' }).click();
  const expectFirst = async () => {
    await expect(row('1 ! Thrombose')).toHaveAttribute('aria-expanded', 'true');
    await expect(dialog.getByLabel('Association')).toBeInViewport();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  };

  for (const step of ['read', 'recall']) {
    await page.goto(`/#/explore/${lectureId}/c1?step=${step}&question=more-12`);
    await openEditor();
    await expect(row('More 12')).toHaveAttribute('aria-expanded', 'true');
    await expect(row('More 12')).toBeFocused();
    await expect(
      dialog.getByLabel('Question', { exact: true }),
    ).toBeInViewport();
    await expect(dialog.getByLabel('Answer')).toBeInViewport({ ratio: 1 });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  }

  await page.goto(`/#/explore/${lectureId}/c1`);
  await openEditor();
  await expectFirst();

  // The end of the recall step shows no question.
  await page.goto(`/#/explore/${lectureId}/c1?step=recall&question=more-19`);
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await page.getByRole('button', { name: 'Got it' }).click();
  await openEditor();
  await expectFirst();

  // Deleted in another tab while the page shows it.
  await page.goto(`/#/explore/${lectureId}/c1?step=recall&question=more-12`);
  await expect(page.getByRole('heading', { name: 'More 12' })).toBeVisible();
  cards.splice(
    cards.findIndex((card) => card.id === 'more-12'),
    1,
  );
  await openEditor();
  await expectFirst();
});

test('a mark that waits for the network says so, then leads on', async ({
  page,
  context,
}) => {
  await mockApi(page, 'ready');
  await page.goto(`/#/explore/${lectureId}/c1?step=recall`);
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Review again' }).click();
  const waiting = page.getByText(/^You are offline\./);
  await expect(waiting).toBeVisible();

  await context.setOffline(false);
  await expect(waiting).toBeHidden();
  await expect(
    page.getByRole('heading', { name: 'Virchow-Trias' }),
  ).toBeVisible();
});

for (const leaves of [true, false]) {
  test(`a mark that fails ${leaves ? 'after leaving' : 'in'} the recall step is reported once`, async ({
    page,
  }) => {
    await mockApi(page, 'ready');
    let fail = () => {};
    const failed = new Promise<void>((resolve) => (fail = resolve));
    await page.route('**/api/trpc/questions.updateQuestion', async (route) => {
      await failed;
      await route.fulfill({ status: 500, json: {} });
    });
    await page.goto(`/#/explore/${lectureId}/c1?step=recall`);
    await page.getByRole('button', { name: 'Reveal answer' }).click();
    const mark = page.getByRole('button', { name: 'Review again' });
    await mark.click();
    await expect(mark).toBeDisabled();
    if (leaves) {
      await page.getByRole('button', { name: 'Exam knowledge' }).click();
      await expect(mark).toBeHidden();
    }

    fail();

    // Strict: a second message would make this fail.
    await expect(page.getByRole('alert')).toHaveText(
      'The mark of a card could not be saved.',
    );
    if (!leaves) await expect(mark).toBeEnabled();
  });
}

test('an accepted intro opens the chapter until its cards change', async ({
  page,
}) => {
  await mockApi(page, 'ready');
  await page.goto(`/#/explore/${lectureId}/c1`);
  await page.getByRole('button', { name: 'Edit intro' }).click();

  const accept = page.getByRole('button', { name: 'Accept' });
  await expect(accept).toBeDisabled();
  await page.getByLabel('Title').fill('Blutgerinnsel im Gefäß');
  await page
    .getByLabel('Intro', { exact: true })
    .fill('Ein Thrombus entsteht.');
  await accept.click();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Blutgerinnsel im Gefäß' }),
  ).toBeVisible();
  await expect(page.getByText('Ein Thrombus entsteht.')).toBeVisible();

  // Changing the cards right here must hide the intro, but keep the title.
  await page.getByTestId('chapter-edit-button').click();
  await page.getByRole('button', { name: 'Delete question' }).last().click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Ein Thrombus entsteht.')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Blutgerinnsel im Gefäß' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Edit intro' }).click();
  await expect(page.getByText('Your cards have changed')).toBeVisible();
  await expect(page.getByLabel('Intro', { exact: true })).toHaveValue(
    'Ein Thrombus entsteht.',
  );
});

test('an intro is never accepted for cards the author has not seen', async ({
  page,
}) => {
  const { cards } = await mockApi(page, 'ready');
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  await page.getByLabel('Title').fill('Thrombose');
  await page.getByLabel('Intro', { exact: true }).fill('Mein Text');

  // Someone changes a card in another tab.
  cards[1].answer = 'Vier Faktoren';
  const accept = page.getByRole('button', { name: 'Accept' });
  await accept.click();

  await expect(page.getByText('The cards changed while')).toBeVisible();
  await expect(page.getByText('Vier Faktoren')).toBeVisible();
  await expect(accept).toBeDisabled();
  await expect(page.getByLabel('Intro', { exact: true })).toHaveValue(
    'Mein Text',
  );

  await page.getByRole('button', { name: 'Checked' }).click();
  await accept.click();
  await expect(page.getByText('Mein Text')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/explore/${lectureId}/c1$`));
});

const readyDraft = (title: string): DraftView => ({
  state: 'ready',
  isStale: false,
  error: null,
  text: {
    title,
    sentences: [
      { text: 'Blut gerinnt.', quote: 'Blutgerinnsel' },
      { text: 'Das kommt selten vor.', quote: null },
    ],
  },
});

test('a requested draft fills the form with its sources and can be accepted', async ({
  page,
}) => {
  const { drafts } = await mockApi(page, 'ready');
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  await page.getByRole('button', { name: 'Create AI draft' }).click();
  await expect(page.getByText('The draft is being written')).toBeVisible();

  drafts.set('c1', readyDraft('Thrombose'));
  await expect(page.getByText('Passage found: “Blutgerinnsel”')).toBeVisible();
  await expect(page.getByText('No matching passage')).toHaveCount(1);
  await expect(page.getByLabel('Title')).toHaveValue('Thrombose');
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(
    page.getByText('Blut gerinnt. Das kommt selten vor.'),
  ).toBeVisible();
});

test('a new draft never overwrites what the author has typed', async ({
  page,
}) => {
  const { drafts } = await mockApi(page, 'ready');
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  await page.getByRole('button', { name: 'Create AI draft' }).click();
  await page.getByLabel('Title').fill('Mein Titel');
  drafts.set('c1', readyDraft('Thrombose'));

  await expect(page.getByText('A new draft is ready')).toBeVisible();
  await expect(page.getByLabel('Title')).toHaveValue('Mein Titel');
  await page.getByRole('button', { name: 'Replace with draft' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Thrombose');
});

test('reviewing goes from one draft to the next', async ({ page }) => {
  const { drafts } = await mockApi(page, 'ready');
  drafts.set('c1', readyDraft('Thrombose'));
  drafts.set('c2', readyDraft('Embolie'));
  await page.goto(`/#/explore/${lectureId}/c2`);
  await page.getByRole('button', { name: '2 chapters to review' }).click();

  await expect(
    page.getByText('Chapter 1 · 2 chapters left to review'),
  ).toBeVisible();
  await expect(page.getByLabel('Title')).toHaveValue('Thrombose');
  await page.getByRole('button', { name: 'Accept' }).click();

  await expect(page).toHaveURL(/c2\/edit\?review&from=c2$/);
  await expect(
    page.getByText('Chapter 2 · 1 chapter left to review'),
  ).toBeVisible();
  await expect(page.getByLabel('Title')).toHaveValue('Embolie');
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page).toHaveURL(new RegExp(`#/explore/${lectureId}/c2$`));
});

test('a review ends at the question where it was started', async ({ page }) => {
  const { drafts } = await mockApi(page, 'ready');
  const address = /c1\?step=read&question=q2$/;
  const start = async () => {
    drafts.set('c1', readyDraft('Thrombose'));
    drafts.set('c2', readyDraft('Embolie'));
    await page.goto('/');
    await page.goto(`/#/explore/${lectureId}/c1?step=read&question=q2`);
    await page.getByRole('button', { name: '2 chapters to review' }).click();
    await page.getByRole('button', { name: 'Accept' }).click();
    // The last draft is one of another chapter.
    await expect(page.getByText('1 chapter left to review')).toBeVisible();
    await expect(page.getByLabel('Title')).toHaveValue('Embolie');
  };
  const heading = page.getByRole('heading', { name: 'Virchow-Trias' });

  await start();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page).toHaveURL(address);
  await expect(heading).toBeVisible();

  await start();
  await page.getByRole('link', { name: 'Back to chapter' }).click();
  await expect(page).toHaveURL(address);
  await expect(heading).toBeVisible();
});

test('reviewing stays in a chapter until its pictures are checked, too', async ({
  page,
}) => {
  const { drafts, picture, questionPictures } = await mockApi(page, 'ready');
  drafts.set('c1', readyDraft('Thrombose'));
  drafts.set('c2', readyDraft('Embolie'));
  questionPictures.q1 = {
    current: null,
    proposal: {
      state: 'ready',
      isNewWanted: false,
      isBulk: false,
      error: null,
      picture: { id: 'p1', alt: 'Eine Vene', labels: [] },
    },
    placeCount: 0,
  };
  picture.proposal = questionPictures.q1.proposal;
  await page.goto(`/#/explore/${lectureId}/c1/edit?review`);
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(
    page.getByText('Saved. There is more to review in this chapter.'),
  ).toBeInViewport();
  await expect(page).toHaveURL(/c1\/edit\?review$/);

  // The picture of the chapter is accepted, the one of the question still waits.
  await page.getByRole('button', { name: 'Accept picture' }).click();
  await expect(
    page.getByRole('heading', { name: 'Picture', exact: true }),
  ).toBeFocused();
  await expect(page).toHaveURL(/c1\/edit\?review$/);

  await page.getByRole('button', { name: 'Show' }).click();
  await page.getByRole('button', { name: 'Accept picture' }).click();
  await expect(page).toHaveURL(/c2\/edit\?review$/);
});

test('a picture is corrected and accepted, then explains its parts', async ({
  page,
}) => {
  const { picture } = await mockApi(page, 'ready');
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  await page.getByLabel('Title').fill('Thrombose');
  await page.getByLabel('Intro', { exact: true }).fill('Ein Thrombus.');
  picture.proposal = {
    state: 'ready',
    isNewWanted: false,
    isBulk: false,
    error: null,
    picture: {
      id: 'p1',
      alt: 'Eine Vene',
      labels: [
        { x: 40, y: 50, name: 'Thrombos', text: 'Das Gerinnsel.' },
        { x: 80, y: 20, name: 'Falsch', text: '' },
      ],
    },
  };
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByText('Ein Thrombus.')).toBeVisible();
  // Accepting the text does not accept the picture.
  await expect(page.getByRole('img', { name: 'Eine Vene' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Edit intro' }).click();
  await page.getByLabel('Name of label 1').fill('Thrombus');
  await page.getByRole('button', { name: 'Remove label 2' }).click();
  const handle = page.getByRole('button', { name: 'Move label 1: Thrombus' });
  await handle.press('ArrowRight');
  // Arrow keys with a modifier belong to the browser, so the label stays.
  for (const modifier of ['Alt', 'Control', 'Meta', 'Shift']) {
    await handle.press(`${modifier}+ArrowLeft`);
  }
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 60);
  await page.mouse.up();
  // Saving the picture must not lose a text that is not saved yet.
  const intro = page.getByLabel('Intro', { exact: true });
  await intro.fill('Ein neuer Text.');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('link', { name: 'Back to chapter' }).click();
  await expect(intro).toHaveValue('Ein neuer Text.');
  await page.getByRole('button', { name: 'Accept picture' }).click();
  await expect(page.getByText('Saved. There are more changes')).toBeVisible();
  await expect(intro).toHaveValue('Ein neuer Text.');
  await page.getByRole('button', { name: 'Accept', exact: true }).click();

  await expect(page.getByRole('img', { name: 'Eine Vene' })).toBeVisible();
  const [label] = picture.current!.labels;
  expect(label.name).toBe('Thrombus');
  expect(label.x).toBeCloseTo(41, 0);
  expect(label.y).toBeGreaterThan(55);

  await page.getByRole('button', { name: 'Thrombus' }).click();
  await expect(page.getByText('Das Gerinnsel.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Das Gerinnsel.')).toHaveCount(0);
});

// Regression test for #474: the center of the label jumped to the pointer.
test('a picture for one question is accepted and shown beside its answer', async ({
  page,
}) => {
  const { cards } = await mockApi(page, 'ready');
  const [first] = cards;
  first.answer = Array.from({ length: 60 }, (_, i) => `Absatz ${i}`).join(
    '\n\n',
  );
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  const row = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: 'Thrombose', exact: true }),
  });
  await row.getByRole('button', { name: 'Create picture' }).click();
  await expect(row.getByText('To review')).toBeVisible();
  // The picture is far below the text, so the top of the page leads to it.
  const jump = page.getByRole('button', {
    name: '1 picture to review in this chapter',
  });
  await jump.click();
  await expect(row.getByRole('heading')).toBeFocused();
  await expect(row.getByRole('heading')).toBeInViewport();

  await row.getByRole('button', { name: 'Show' }).click();
  await row.getByLabel('Name of label 1').fill('Gerinnsel');
  // Closing it would lose the correction.
  page.once('dialog', (dialog) => dialog.dismiss());
  await row.getByRole('button', { name: 'Close' }).click();
  await row.getByRole('button', { name: 'Accept picture' }).click();
  // The author stays, as there can be more to check.
  await expect(row.getByText('Accepted')).toBeVisible();
  await expect(jump).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Show' })).toBeFocused();

  await page.goto(`/#/explore/${lectureId}/c1?step=read`);
  const image = page.getByRole('img', { name: 'Eine verschlossene Vene' });
  await expect(image).toBeInViewport();
  await page.getByRole('button', { name: 'Gerinnsel' }).click();
  await expect(page.getByText('Er haftet.')).toBeVisible();
  // It stays beside a long answer.
  await page.getByText('Absatz 50').scrollIntoViewIfNeeded();
  await expect(image).toBeInViewport({ ratio: 1 });

  // On a phone it comes after the answer.
  await page.setViewportSize({ width: 390, height: 800 });
  const next = page.getByRole('button', { name: 'Next question' });
  expect((await image.boundingBox())!.y).toBeGreaterThan(
    (await next.boundingBox())!.y,
  );
  // The other question has no picture.
  await next.click();
  await expect(
    page.getByRole('heading', { name: 'Virchow-Trias' }),
  ).toBeVisible();
  await expect(image).toHaveCount(0);
});

test('all missing pictures are made only after their cost is confirmed', async ({
  page,
}) => {
  const { cards, questionPictures } = await mockApi(page, 'ready');
  cards.push({ ...cards[0], id: 'q4', question: 'Embolus', order: 2 });
  // Asked for alone, beyond the daily limit.
  questionPictures.q4 = {
    current: null,
    proposal: {
      state: 'waiting',
      isNewWanted: false,
      isBulk: false,
      error: null,
      picture: null,
    },
    placeCount: 0,
  };
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  const create = page.getByRole('button', {
    name: 'Create missing pictures (2)',
  });
  await create.click();
  const dialog = page.getByRole('dialog', {
    name: 'Create all missing pictures?',
  });
  await expect(dialog.getByText('$0.16')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(create).toBeFocused();
  expect(Object.keys(questionPictures)).toEqual(['q4']);

  await create.click();
  await dialog.getByRole('button', { name: 'Confirm costs' }).click();
  await expect(page.getByText('Is being made')).toHaveCount(2);
  await expect(page.getByText('Waits until tomorrow')).toHaveCount(1);
  await expect(create).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Show' }).first(),
  ).toBeFocused();
});

test('a correction reaches the other form of the same picture', async ({
  page,
}) => {
  const { picture, questionPictures, setLesson } = await mockApi(page, 'ready');
  const shared = {
    id: 'p1',
    alt: 'Eine Vene',
    labels: [{ x: 40, y: 50, name: 'Falsch', text: '' }],
  };
  picture.current = shared;
  questionPictures.q1 = { current: shared, proposal: null, placeCount: 2 };
  setLesson({ title: 'T', intro: 'I', isStale: false, picture: shared });
  await page.route('**/explorer.savePicture', async (route) => {
    const { labels } = route.request().postDataJSON();
    picture.current = { ...shared, labels };
    questionPictures.q1.current = picture.current;
    await route.fulfill({ json: { result: { data: null } } });
  });
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  const name = page.getByLabel('Name of label 1');
  await expect(name).toHaveValue('Falsch');
  const list = page.getByRole('region', {
    name: 'Pictures for the exam knowledge',
  });
  const show = list.getByRole('button', { name: 'Show' });
  await show.click();
  // What is not saved here yet stays, but must not bring the old label back.
  const alt = page.getByLabel('Description').first();
  await alt.fill('Eine Beinvene');
  await name.last().fill('Thrombus');
  await list.getByRole('button', { name: 'Save' }).click();
  await expect(show).toBeFocused();
  await expect(name).toHaveValue('Thrombus');
  await expect(alt).toHaveValue('Eine Beinvene');

  // With nothing unsaved, leaving asks nothing.
  await alt.fill('Eine Vene');
  await page.getByRole('link', { name: 'Back to chapter' }).click();
  await expect(page).toHaveURL(/c1$/);

  // Removing takes its own button away, too.
  await page.goBack();
  await show.click();
  await list.getByRole('button', { name: 'Remove picture' }).click();
  await expect(
    list.getByRole('button', { name: 'Create picture' }).first(),
  ).toBeFocused();
});

test('a label moves like the pointer, but not out of the picture', async ({
  page,
}) => {
  const { picture, setLesson } = await mockApi(page, 'ready');
  picture.current = {
    id: 'p1',
    alt: 'Eine Vene',
    labels: [{ x: 40, y: 50, name: 'Thrombus', text: '' }],
  };
  setLesson({
    title: 'Thrombose',
    intro: 'Mein Text',
    isStale: false,
    picture: picture.current,
  });
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  const handle = page.getByRole('button', { name: 'Move label 1: Thrombus' });
  await handle.scrollIntoViewIfNeeded();
  const start = (await handle.boundingBox())!;
  const grip = { x: start.x + start.width - 4, y: start.y + start.height / 2 };
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + 20, grip.y + 10);
  const moved = (await handle.boundingBox())!;
  expect(Math.abs(moved.x - start.x - 20)).toBeLessThan(1);
  expect(Math.abs(moved.y - start.y - 10)).toBeLessThan(1);

  await page.mouse.move(0, grip.y);
  await page.mouse.up();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => picture.current!.labels[0].x).toBe(0);
});

// Regression test for #441: the form was higher than a low window, so its
// buttons were cut off while it stuck below the app header.
for (const withDraft of [false, true]) {
  test(`the whole lesson form can be reached in a low window ${withDraft ? 'with' : 'without'} a draft`, async ({
    page,
  }) => {
    const { cards, drafts, setLesson } = await mockApi(page, 'ready');
    cards[0].answer = 'Long answer\n\n'.repeat(60);
    setLesson({
      title: 'Thrombose',
      intro: 'Mein Text',
      isStale: false,
      picture: null,
    });
    if (withDraft) drafts.set('c1', readyDraft('Blutgerinnsel'));
    await page.setViewportSize({ width: 1364, height: 500 });
    await page.goto(`/#/explore/${lectureId}/c1/edit`);
    const form = page.locator('form', { has: page.getByLabel('Title') });
    await expect(form).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 400));
    // Not exactly 400: the page can end up a few pixels off (#527).
    const scrollY = () => page.evaluate(() => window.scrollY);
    await expect.poll(scrollY).toBeGreaterThan(390);
    const reached = await scrollY();
    const header = (await page.getByRole('banner').boundingBox())!;
    const box = (await form.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
    expect(box.y + box.height).toBeLessThanOrEqual(500);

    // Every control is reachable by scrolling only the form.
    await expect(form.getByRole('button', { name: 'Remove' })).toBeVisible();
    for (const control of await form.locator('button, input, textarea').all()) {
      await control.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    expect(Math.abs((await scrollY()) - reached)).toBeLessThan(10);
  });
}

// Accepting deletes the draft, so the author must see that there is one.
test('a draft that arrives while the form is scrolled down is announced in view', async ({
  page,
}) => {
  const { cards, drafts } = await mockApi(page, 'ready');
  cards[0].answer = 'Long answer\n\n'.repeat(60);
  await page.setViewportSize({ width: 1364, height: 500 });
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  await page.getByRole('button', { name: 'Create AI draft' }).click();
  await expect(page.getByText('is being written')).toBeVisible();

  const title = page.getByLabel('Title');
  await title.fill('Thrombose');
  await page.evaluate(() => window.scrollTo(0, 400));
  await page
    .locator('form', { has: title })
    .evaluate((el) => el.scrollTo(0, el.scrollHeight));
  drafts.set('c1', readyDraft('Blutgerinnsel'));

  const notice = page.getByText('A new draft is ready.');
  await expect(notice).toBeInViewport({ ratio: 1 });

  // It does not cover a field that gets the focus.
  await page.getByLabel('Intro', { exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(title).toBeFocused();
  const noticeBox = (await notice.locator('..').boundingBox())!;
  const titleBox = (await title.boundingBox())!;
  expect(titleBox.y).toBeGreaterThanOrEqual(noticeBox.y + noticeBox.height);
});

// Regression tests for #490: the page showed its messages outside the visible
// area, so an action seemed to do nothing.
test('a failed action on the lesson form shows its message in a low window', async ({
  page,
}) => {
  const { cards, setLesson } = await mockApi(page, 'ready');
  cards[0].answer = 'Long answer\n\n'.repeat(60);
  setLesson({
    title: 'Thrombose',
    intro: 'Mein Text',
    isStale: false,
    picture: null,
  });
  await page.route(
    /explorer\.(requestDraft|saveLesson)/,
    async (route) => {
      // The locked page loses the focus with the next frame, so an answer
      // before that would not show whether it comes back.
      await expect(page.locator(':focus')).toHaveCount(0);
      await route.fulfill({
        status: 500,
        json: { error: { message: '', code: -32603, data: {} } },
      });
    },
    { times: 2 },
  );
  await page.route('**/api/trpc/explorer.deleteLesson**', (route) =>
    route.fulfill({
      status: 500,
      json: { error: { message: '', code: -32603, data: {} } },
    }),
  );
  await page.setViewportSize({ width: 1364, height: 500 });
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  const title = page.getByLabel('Title');
  await title.fill('Embolie');
  await page.evaluate(() => window.scrollTo(0, 400));

  await page.getByRole('button', { name: 'Create AI draft' }).click();
  await expect(page.getByText('That did not work.')).toBeInViewport({
    ratio: 1,
  });

  const error = page.getByText('Saving failed.');
  await title.press('Enter');
  await expect(error).toBeInViewport({ ratio: 1 });
  // The author can go on typing, and the message stays in view.
  await expect(title).toBeFocused();
  await expect(error).toBeInViewport({ ratio: 1 });

  // Someone changes a card in another tab.
  cards[1].answer = 'Vier Faktoren';
  await page.keyboard.press('Enter');
  const notice = page.getByText('The cards changed while');
  await expect(notice).toBeInViewport({ ratio: 1 });
  await expect(error).toHaveCount(0);

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Remove intro' }).click();
  await expect(error).toBeInViewport({ ratio: 1 });
  await expect(notice).toBeVisible();
});

test('a failed picture action shows its message in a low window', async ({
  page,
}) => {
  const { picture, setLesson } = await mockApi(page, 'ready');
  picture.current = {
    id: 'p1',
    alt: 'Eine Vene',
    labels: [{ x: 40, y: 50, name: 'Thrombus', text: '' }],
  };
  setLesson({
    title: 'Thrombose',
    intro: 'Mein Text',
    isStale: false,
    picture: picture.current,
  });
  await page.route(/explorer\.(save|remove)Picture/, (route) =>
    route.fulfill({
      status: 500,
      json: { error: { message: '', code: -32603, data: {} } },
    }),
  );
  await page.setViewportSize({ width: 1364, height: 500 });
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  await page.getByLabel('Description').fill('Eine Arterie');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const remove = page.getByRole('button', { name: 'Remove picture' });
  const error = page.getByText('Saving failed.');
  page.on('dialog', (dialog) => dialog.accept());

  // Again, and with another action, because the message is still there.
  for (const button of [save, save, remove]) {
    await button.evaluate((el) => el.scrollIntoView({ block: 'end' }));
    await expect(error).not.toBeInViewport();
    await button.click();
    await expect(error).toBeInViewport({ ratio: 1 });
    // Waits for the end of the smooth scroll, which would undo the next one.
    await error.click({ trial: true });
  }
});

test('what is saved while other changes are left is confirmed in view', async ({
  page,
}) => {
  const { cards, picture, setLesson } = await mockApi(page, 'ready');
  cards[0].answer = 'Long answer\n\n'.repeat(60);
  picture.current = {
    id: 'p1',
    alt: 'Eine Vene',
    labels: [{ x: 40, y: 50, name: 'Thrombus', text: '' }],
  };
  setLesson({
    title: 'Thrombose',
    intro: 'Mein Text',
    isStale: false,
    picture: picture.current,
  });
  await page.setViewportSize({ width: 1364, height: 500 });
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  const intro = page.getByLabel('Intro', { exact: true });
  const alt = page.getByLabel('Description');
  const message = page.getByText('Saved. There are more changes');

  await alt.fill('Eine Arterie');
  // Twice, because the message must appear anew.
  for (const text of ['Ein neuer Text.', 'Noch ein Text.']) {
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect(message).not.toBeInViewport();
    await intro.fill(text);
    await page.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(message).toBeInViewport({ ratio: 1 });
  }

  await intro.fill('Ein letzter Text.');
  await alt.fill('Eine Kapillare');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(message).toBeInViewport({ ratio: 1 });
  await expect(intro).toHaveValue('Ein letzter Text.');

  // The message goes away when a new save starts, also if that fails.
  await page.route('**/api/trpc/explorer.saveLesson**', (route) =>
    route.fulfill({
      status: 500,
      json: { error: { message: '', code: -32603, data: {} } },
    }),
  );
  await alt.fill('Eine Arterie');
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByText('Saving failed.')).toBeVisible();
  await expect(message).toHaveCount(0);
});

test('the message about a partial save goes away when nothing is unsaved', async ({
  page,
}) => {
  const { picture, setLesson } = await mockApi(page, 'ready');
  picture.current = { id: 'p1', alt: 'Eine Vene', labels: [] };
  setLesson({
    title: 'Thrombose',
    intro: 'Mein Text',
    isStale: false,
    picture: picture.current,
  });
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  const alt = page.getByLabel('Description');
  const message = page.getByText('Saved. There are more changes');
  await alt.fill('Eine Arterie');
  await page.getByLabel('Intro', { exact: true }).fill('Ein neuer Text.');
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(message).toBeVisible();

  await alt.fill('Eine Vene');
  await expect(message).toHaveCount(0);
  // The next change has nothing to do with that save.
  await alt.fill('Eine Kapillare');
  await expect(message).toHaveCount(0);
});

test('a saved picture is not unsaved because of spaces around its texts', async ({
  page,
}) => {
  const { picture, setLesson } = await mockApi(page, 'ready');
  picture.current = {
    id: 'p1',
    alt: 'Eine Vene',
    labels: [{ x: 40, y: 50, name: 'Thrombus', text: '' }],
  };
  setLesson({
    title: 'Thrombose',
    intro: 'Mein Text',
    isStale: false,
    picture: picture.current,
  });
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  await page.getByLabel('Description').fill('Eine Arterie ');
  await page.getByLabel('Name of label 1').fill(' Gerinnsel ');
  await page.getByLabel('Explanation of label 1').fill('Verstopft das Gefäß. ');
  await page.getByLabel('Intro', { exact: true }).fill('Ein neuer Text.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved. There are more changes')).toBeVisible();

  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page).toHaveURL(/c1$/);
});

test('nothing typed into the editor is lost without a question', async ({
  page,
}) => {
  const { statuses, setLesson, picture, cards } = await mockApi(page, 'ready');
  cards[0].answer = `[Embolie](#/learn/${lectureId}/c2)`;
  picture.current = {
    id: 'p1',
    alt: 'Eine Vene',
    labels: [{ x: 40, y: 50, name: 'Thrombus', text: '' }],
  };
  setLesson({
    title: 'Thrombose',
    intro: 'Alt.',
    isStale: false,
    picture: picture.current,
  });
  await page.goto(`/#/explore/${lectureId}/c1`);
  await page.getByRole('button', { name: 'Edit intro' }).click();
  const intro = page.getByLabel('Intro', { exact: true });
  const label = page.getByLabel('Name of label 1');
  await label.fill('Korrigiert');
  await intro.fill('Nicht gespeichert.');

  // The server restarts, and the page asks for its status again.
  statuses.splice(0, 1, 'checking', 'ready');
  const isReady = page.waitForResponse(
    async (response) =>
      response.url().includes('getStatus') &&
      (await response.text()).includes('ready'),
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event('visibilitychange')),
  );
  await isReady;

  let questions = 0;
  page.on('dialog', (dialog) => {
    questions++;
    return dialog.dismiss();
  });
  await page.getByRole('button', { name: 'Paint a new picture' }).click();
  expect(questions).toBe(1);
  await page.getByPlaceholder('Search chapters').fill('Emb');
  await page.getByRole('button', { name: 'Embolie' }).click();
  await expect.poll(() => questions).toBe(2);
  await page.goBack();
  await expect.poll(() => questions).toBe(3);
  await page.getByRole('link', { name: 'Embolie' }).click();

  await expect(page).toHaveURL(/c1\/edit$/);
  await expect(intro).toHaveValue('Nicht gespeichert.');
  await expect(label).toHaveValue('Korrigiert');
});

test('removing the intro says when picture corrections are lost, too', async ({
  page,
}) => {
  const { picture, setLesson } = await mockApi(page, 'ready');
  picture.current = { id: 'p1', alt: 'Eine Vene', labels: [] };
  setLesson({
    title: 'Thrombose',
    intro: 'Mein Text',
    isStale: false,
    picture: picture.current,
  });
  await page.goto(`/#/explore/${lectureId}/c1/edit`);
  const alt = page.getByLabel('Description');
  const messages: string[] = [];
  page.on('dialog', (dialog) => {
    messages.push(dialog.message());
    return dialog.dismiss();
  });

  await expect(alt).toHaveValue('Eine Vene');
  await page.getByRole('button', { name: 'Remove intro' }).click();
  await alt.fill('Eine Arterie');
  await page.getByRole('button', { name: 'Remove intro' }).click();

  expect(messages).toEqual([
    expect.not.stringContaining('picture'),
    expect.stringContaining('unsaved changes to the picture'),
  ]);
  await expect(alt).toHaveValue('Eine Arterie');
});

for (const { button, procedure } of [
  { button: 'Accept', procedure: 'saveLesson' },
  { button: 'Remove intro', procedure: 'deleteLesson' },
  { button: 'Save', procedure: 'savePicture' },
]) {
  test(`a slow "${button}" does not pull the author back to the chapter`, async ({
    page,
  }) => {
    const { picture, setLesson } = await mockApi(page, 'ready');
    picture.current = { id: 'p1', alt: 'Eine Vene', labels: [] };
    setLesson({
      title: 'Thrombose',
      intro: 'Mein Text',
      isStale: false,
      picture: picture.current,
    });
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    await page.route(`**/api/trpc/explorer.${procedure}**`, async (route) => {
      await held;
      await route.fulfill({ json: { result: { data: null } } });
    });
    await page.goto(`/#/explore/${lectureId}/c1/edit`);
    await expect(page.getByLabel('Description')).toHaveValue('Eine Vene');
    page.on('dialog', (dialog) => dialog.accept());

    const answer = page.waitForResponse(`**/explorer.${procedure}**`);
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.getByRole('link', { name: 'Athena' }).click();
    await expect(page).toHaveURL(/#\/$/);
    finish();
    await (await answer).finished();

    // Nothing shows that the page has handled the answer, so give it time.
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/#\/$/);
  });
}
