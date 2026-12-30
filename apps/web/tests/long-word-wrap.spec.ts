import { type Locator, expect, test } from '@playwright/test';

const lectureId = 'lecture-1';
const word = 'Arbeitsunfähigkeitsbescheinigungen'.repeat(2);
const chapter = { id: 'c1', lectureId, order: 0, association: 'Kardiologie' };
const question = {
  id: 'q1',
  chapterId: chapter.id,
  question: `Question ${word}`,
  answer: `Answer ${word}`,
  order: 0,
  isAnnotated: false,
};

// In English, so that a German word has to break without hyphenation.
test.use({ locale: 'en-US', viewport: { width: 360, height: 640 } });

test.beforeEach(async ({ page }) => {
  const responses = {
    'lectures.getLecture': { id: lectureId, title: 'Lecture', description: '' },
    'chapters.getChapters': [chapter],
    'questions.getFirstQuestionsByLecture': { [chapter.id]: question },
    'questions.getAnnotatedQuestionsByLecture': [],
    'questions.getQuestions': [question, { ...question, id: 'q2', order: 1 }],
    'questions.getQuestionCountsByLecture': 2,
    'questions.getQuestionCountsPerChapter': { [chapter.id]: 2 },
  };
  for (const [procedure, data] of Object.entries(responses)) {
    await page.route(`**/api/trpc/${procedure}?*`, (route) =>
      route.fulfill({ json: { result: { data } } }),
    );
  }
});

/** How far the text goes beyond the right edge of its element, in pixels. */
const overflow = (text: Locator) =>
  text.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return (
      range.getBoundingClientRect().right -
      element.getBoundingClientRect().right
    );
  });

test('Learn breaks a long word and keeps the menu on the card', async ({
  page,
}) => {
  await page.goto(`/#/learn/${lectureId}`);

  const headings = page.getByRole('heading', { name: word });
  const answers = page.getByRole('paragraph').filter({ hasText: word });
  await expect(headings).toHaveCount(2);
  await expect(answers).toHaveCount(2);
  for (const text of [...(await headings.all()), ...(await answers.all())]) {
    expect(await overflow(text)).toBeLessThanOrEqual(1);
  }
  // The first heading would grow with its text, beyond the card.
  await expect(headings.first()).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('main').getByText('Kardiologie')).toBeInViewport({
    ratio: 1,
  });
});

test('Train breaks a long word on both sides of the card', async ({ page }) => {
  await page.goto(`/#/train/${lectureId}`);

  const card = page.locator('.flip-face');
  const front = card.getByText(`Question ${word}`);
  await expect(front).toBeVisible();
  expect(await overflow(front)).toBeLessThanOrEqual(1);

  await front.click();
  const back = card.getByText(`Answer ${word}`);
  await expect(back).toBeVisible();
  expect(await overflow(back)).toBeLessThanOrEqual(1);
});
