import { type Locator, expect, test } from '@playwright/test';

test('the review collects the flagged cards until they are known', async ({
  page,
}) => {
  const lectureId = 'lecture-review-1';
  const question = (
    id: string,
    chapterId: string,
    order: number,
    isAnnotated: boolean,
  ) => ({
    id,
    chapterId,
    question: `Text ${id}`,
    answer: `Answer ${id}`,
    order,
    isAnnotated,
  });
  const questions = [
    question('q1', 'c1', 0, false),
    question('q2', 'c2', 0, false),
    question('q3', 'c2', 1, true),
    question('q4', 'c3', 0, true),
  ];
  const ofChapter = (id: string) => questions.filter((q) => q.chapterId === id);

  await page.route('**/api/trpc/*', async (route) => {
    const url = new URL(route.request().url());
    const procedure = url.pathname.split('/').pop();
    const input = JSON.parse(url.searchParams.get('input') || '{}');
    const answer = (): unknown => {
      switch (procedure) {
        case 'lectures.getLecture':
          return { id: lectureId, title: 'Pathology', description: '' };
        case 'chapters.getChapters':
          return ['c1', 'c2', 'c3'].map((id, order) => ({
            id,
            lectureId,
            association: '',
            order,
          }));
        case 'questions.getFirstQuestionsByLecture':
          return Object.fromEntries(
            ['c1', 'c2', 'c3'].map((id) => [id, ofChapter(id)[0]]),
          );
        case 'questions.getAnnotatedQuestionsByLecture':
          return questions.filter((q) => q.isAnnotated);
        case 'questions.getQuestions':
          return ofChapter(input.chapterId);
        case 'questions.getQuestionCountsByLecture':
          return questions.length;
        case 'questions.getQuestionCountsPerChapter':
          return { c1: 1, c2: 2, c3: 1 };
        case 'questions.updateQuestion': {
          const update = route.request().postDataJSON();
          return Object.assign(
            questions.find((q) => q.id === update.id)!,
            update,
          );
        }
      }
    };
    await route.fulfill({ json: { result: { data: answer() } } });
  });

  const chapters = page.getByRole('button', { name: /^\d\. Text/ });
  const review = page.getByRole('button', { name: /^Review \d+$/ });
  const flip = page.getByRole('button', { name: 'Flip card' });

  // Training opens with the flagged cards.
  await page.goto(`/#/train/${lectureId}`);
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/review$`));
  await expect(page.getByText('Text q3', { exact: true })).toBeVisible();
  await expect(page.getByText('Question 1 of 2')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Chapter 2: Text q2' }),
  ).toBeVisible();
  await expect(review).toHaveText(/2$/);

  // Chapters keep their order; the ones with flagged cards are highlighted.
  await expect(chapters).toHaveText(['1. Text q1', '2. Text q2', '3. Text q4']);
  await expect(chapters.nth(0)).not.toHaveClass(/border-l-4/);
  await expect(chapters.nth(1)).toHaveClass(/border-l-4/);
  await expect(chapters.nth(2)).toHaveClass(/border-l-4/);

  // A double click adds one history entry, so one press of Back undoes it.
  // Clicked in the page: the second click comes as soon as the first one ends.
  const historyLength = () => page.evaluate(() => window.history.length);
  const start = await historyLength();
  const doubleClick = (button: Locator) =>
    button.evaluate(async (element: HTMLButtonElement) => {
      element.click();
      await Promise.resolve();
      element.click();
    });
  await doubleClick(page.getByRole('button', { name: 'Chapter 2: Text q2' }));
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c2/q3$`));
  await expect(page.getByText('Question 2 of 2')).toBeVisible();
  expect(await historyLength()).toBe(start + 1);
  await doubleClick(review);
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/review$`));
  await expect(page.getByText('Question 1 of 2')).toBeVisible();
  expect(await historyLength()).toBe(start + 2);
  await doubleClick(chapters.nth(2));
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c3$`));
  await expect(page.getByText('Question 1 of 1')).toBeVisible();
  // Neither does a later click on the chapter that is open now.
  await chapters.nth(2).click();
  expect(await historyLength()).toBe(start + 3);
  await doubleClick(page.getByRole('button', { name: 'Shuffle' }));
  await expect(page).toHaveURL(/\/train-random\/[^/]+\/c\d\?seed=\d+$/);
  expect(await historyLength()).toBe(start + 4);
  await page.goto(`/#/train/${lectureId}/review`);
  await expect(page.getByText('Question 1 of 2')).toBeVisible();

  // A card to practise again comes back at the end of the round.
  await flip.click();
  await page.getByRole('button', { name: 'Review again' }).click();
  await expect(page.getByText('Text q4', { exact: true })).toBeVisible();
  await expect(page.getByText('Question 1 of 2')).toBeVisible();
  await flip.click();
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByText('Text q3', { exact: true })).toBeVisible();
  await expect(page.getByText('Question 2 of 2')).toBeVisible();

  // After the last one it goes on with the first chapter.
  await flip.click();
  await page.getByRole('button', { name: 'Mastered' }).click();
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c1$`));
  await expect(page.getByText('Text q1', { exact: true })).toBeVisible();

  await expect(review).toHaveText(/1$/);
  await expect(chapters.nth(1)).not.toHaveClass(/border-l-4/);

  // Only the review offers to take a card out of it.
  await flip.click();
  await expect(page.getByRole('button', { name: 'Got it' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mastered' })).toHaveCount(0);

  // Shuffling the chapters does not lead back into the review.
  await page.getByRole('button', { name: 'Shuffle' }).click();
  await expect(page).toHaveURL(/\/train-random\/[^/]+\/c\d\?seed=\d+$/);
  await page.getByRole('button', { name: 'Shuffle' }).click();
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c1$`));

  // Another round holds what is still flagged, on its question side, also
  // when it starts on the very card that is open.
  await review.click();
  await expect(page.getByText('Question 1 of 1')).toBeVisible();
  await flip.click();
  await expect(page.getByText('Answer q4')).toBeVisible();
  await page.getByRole('button', { name: 'Review again' }).click();
  await expect(page.getByText('Answer q4')).toBeHidden();
  await expect(page.getByText('Question 1 of 1')).toBeVisible();
  await flip.click();
  await review.click();
  await expect(page.getByText('Answer q4')).toBeHidden();
  await expect(page.getByText('Question 1 of 1')).toBeVisible();

  // An arrow key right after a click in the sidebar starts from the new place.
  // In the page: the key comes as soon as the click ends. The review does not
  // keep the keyboard focus then.
  const clickThenArrowRight = (button: Locator) =>
    button.evaluate(async (element: HTMLButtonElement) => {
      element.focus();
      element.click();
      await Promise.resolve();
      element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    });
  await clickThenArrowRight(chapters.nth(1));
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c2/q3$`));
  await clickThenArrowRight(review);
  await expect(chapters.nth(0)).toHaveClass(/bg-primary-100/);
  await expect(review).not.toBeFocused();
  await review.click();

  await page.getByRole('button', { name: 'Chapter 3: Text q4' }).click();
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c3/q4$`));
  await review.click();
  await flip.click();
  await page.getByRole('button', { name: 'Mastered' }).click();
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/c1$`));
  await expect(review).toHaveCount(0);

  // The end of the training offers the review only if a card is flagged,
  // also if that is the card just rated.
  const finished = page.getByText('Training finished.');
  const startReview = page.getByRole('button', { name: 'Start review' });
  await chapters.nth(2).click();
  await expect(page.getByText('Text q4', { exact: true })).toBeVisible();
  await flip.click();
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(finished).toBeVisible();
  await expect(startReview).toHaveCount(0);
  await page.goBack();
  await flip.click();
  await page.getByRole('button', { name: 'Review again' }).click();
  await expect(finished).toBeVisible();
  await startReview.click();
  await expect(page).toHaveURL(new RegExp(`/train/${lectureId}/review$`));
  await expect(page.getByText('Text q4', { exact: true })).toBeVisible();
  await expect(page.getByText('Question 1 of 1')).toBeVisible();

  // That review ends the training again, instead of starting it over, also after
  // the order was switched.
  await page.getByRole('button', { name: 'Shuffle' }).click();
  await expect(page).toHaveURL(/\/train-random\/[^/]+\/review\?seed=\d+$/);
  await expect(page.getByText('Question 1 of 1')).toBeVisible();
  await flip.click();
  await page.getByRole('button', { name: 'Mastered' }).click();
  await expect(finished).toBeVisible();
  await expect(review).toHaveText(/0$/);
  await expect(startReview).toHaveCount(0);
  await page.reload();
  await expect(finished).toBeVisible();
});
