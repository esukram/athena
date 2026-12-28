import { type Page, expect, test } from '@playwright/test';

import { type DraftView, sourceTextOf } from '@athena/domain/explorer';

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
    answer: '**Definition:** Blutgerinnsel\n\n**Ursache:** Stase',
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
  let lesson: { title: string; intro: string; isStale: boolean } | null = null;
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
      case 'explorer.listDrafts':
        return reply(
          [...drafts].map(([chapterId, { state }]) => ({ chapterId, state })),
        );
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
        lesson = { title, intro, isStale: false };
        drafts.delete('c1');
        return reply(null);
      }
      case 'questions.deleteQuestion':
        lesson = lesson && { ...lesson, isStale: true };
        return reply(true);
      case 'lectures.getLectures':
        return reply([{ ...lecture, chapterCount: 2, questionCount: 3 }]);
      case 'lectures.getLecture':
        return reply(lecture);
      case 'chapters.getChapters':
        return reply(chapters);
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
  return { updates, cards, drafts };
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
  const { updates } = await mockApi(page, 'paused');
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore' }).click();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Thrombose', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Marked as important')).toBeVisible();

  await page.getByRole('button', { name: 'Read exam knowledge' }).click();
  await expect(page.getByRole('term').first()).toHaveText('Definition');
  await expect(page.getByRole('definition').nth(1)).toHaveText('Stase');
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

  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(new RegExp(`#/explore/${lectureId}/c1$`));
});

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
  await page.getByRole('button', { name: 'Cancel' }).click();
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
  await page.getByRole('button', { name: 'To review (2)' }).click();

  await expect(page.getByText('2 drafts left to review')).toBeVisible();
  await expect(page.getByLabel('Title')).toHaveValue('Thrombose');
  await page.getByRole('button', { name: 'Accept' }).click();

  await expect(page).toHaveURL(/c2\/edit\?review$/);
  await expect(page.getByText('1 draft left to review')).toBeVisible();
  await expect(page.getByLabel('Title')).toHaveValue('Embolie');
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page).toHaveURL(new RegExp(`#/explore/${lectureId}/c2$`));
});
