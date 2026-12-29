import { readFileSync } from 'node:fs';

import { type Locator, expect, test } from '@playwright/test';

// Space activates a focused button. If Next, Previous, the owl or the read-aloud
// button kept the focus after a click, Space would activate it again instead of
// flipping the card.
test.describe('Lecture Train - card focus', () => {
  let synthesizeRequests: number;

  test.beforeEach(async ({ page }) => {
    const lectureId = 'lecture-focus-2';
    const questions = [1, 2, 3].map((n) => ({
      id: `q${n}`,
      chapterId: 'c1',
      question: `Question text ${n}`,
      answer: `A${n}`,
      order: n - 1,
      isAnnotated: false,
    }));
    const responses: Record<string, () => unknown> = {
      'lectures.getLecture': () => ({
        id: lectureId,
        title: 'Focus',
        description: 'd',
      }),
      'chapters.getChapters': () => [{ id: 'c1', lectureId, order: 0 }],
      'questions.getFirstQuestionsByLecture': () => ({ c1: questions[0] }),
      'questions.getAnnotatedQuestionsByLecture': () =>
        questions.filter((question) => question.isAnnotated),
      'questions.getQuestionCountsByLecture': () => questions.length,
      'questions.getQuestionCountsPerChapter': () => ({ c1: questions.length }),
      'questions.getQuestions': () => questions,
    };
    for (const [procedure, data] of Object.entries(responses)) {
      await page.route(`**/api/trpc/${procedure}?*`, (route) =>
        route.fulfill({ json: { result: { data: data() } } }),
      );
    }
    await page.route('**/api/trpc/questions.updateQuestion*', (route) => {
      const { id, isAnnotated } = route.request().postDataJSON();
      const question = questions.find((q) => q.id === id);
      if (question) question.isAnnotated = isAnnotated;
      return route.fulfill({ json: { result: { data: question } } });
    });

    // Reading aloud never ends by itself.
    synthesizeRequests = 0;
    const audioData = readFileSync(
      new URL('./fixtures/silence.wav', import.meta.url),
    ).toString('base64');
    await page.addInitScript(() => {
      HTMLMediaElement.prototype.play = () => Promise.resolve();
    });
    await page.route('**/api/trpc/speech.isConfigured*', (route) =>
      route.fulfill({ json: { result: { data: true } } }),
    );
    await page.route('**/api/trpc/speech.synthesize*', (route) => {
      synthesizeRequests += 1;
      return route.fulfill({
        json: { result: { data: { audioData, duration: 0 } } },
      });
    });

    await page.goto(`/#/train/${lectureId}/c1/q1`);
    await expect(page.getByText('Question 1 of 3')).toBeVisible();
  });

  test('Space flips the card after a click on its controls', async ({
    page,
  }) => {
    // Both clicks lead to the second question: on the first and the last one the
    // clicked button is disabled, and the browser itself takes the focus away.
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Question 2 of 3')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A2')).toBeVisible();

    // The arrow keys show the next card on its question side.
    await page.keyboard.press('ArrowRight');
    await page.getByRole('button', { name: 'Previous' }).click();
    await expect(page.getByText('Question 2 of 3')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A2')).toBeVisible();

    await page.keyboard.press('ArrowLeft');
    await page.getByTitle('Question not highlighted').click();
    await expect(page.getByTitle('Question highlighted')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeVisible();
  });

  test('a double click counts as one step', async ({ page }) => {
    const count = (n: number) => page.getByText(`Question ${n} of 3`);
    const flip = page.getByRole('button', { name: 'Flip card' });
    // The second click comes when the page has already changed. It hits whatever
    // is at the same place by then.
    const doubleClick = async (button: Locator, changed: Locator) => {
      // Not in the middle: "Flip card" has the gap between the ratings there.
      await button.hover({ position: { x: 30, y: 20 } });
      await page.mouse.down();
      await page.mouse.up();
      await expect(changed).toBeVisible();
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      // Space does nothing while the card is flipping.
      await expect(page.locator('.flipping')).toHaveCount(0);
    };

    // Space only flips the card if the second click left no button focused.
    await doubleClick(page.getByRole('button', { name: 'Next' }), count(2));
    await page.keyboard.press('Space');
    await expect(page.getByText('A2')).toBeVisible();

    // "Flip card" takes the place of the rating buttons...
    const gotIt = page.getByRole('button', { name: 'Got it' });
    await doubleClick(gotIt, count(3));
    await expect(page.getByText('A3')).toBeHidden();

    await doubleClick(page.getByRole('button', { name: 'Previous' }), count(2));

    // ...and the other way round.
    await doubleClick(flip, gotIt);
    await expect(page.getByText('A2')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(flip).toBeVisible();
    await expect(count(2)).toBeVisible();
  });

  test('the controls keep the focus when used with the keyboard', async ({
    page,
  }) => {
    const next = page.getByRole('button', { name: 'Next' });
    await next.focus();
    await page.keyboard.press('Space');
    await expect(page.getByText('Question 2 of 3')).toBeVisible();
    await expect(next).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByText('Question 3 of 3')).toBeVisible();

    const previous = page.getByRole('button', { name: 'Previous' });
    await previous.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Question 2 of 3')).toBeVisible();
    await expect(previous).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Question 1 of 3')).toBeVisible();

    const annotate = page.getByTitle('Question not highlighted');
    await annotate.focus();
    await page.keyboard.press('Space');
    await expect(page.getByTitle('Question highlighted')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(annotate).toBeFocused();
  });

  test('Space flips the card after a click on Stop', async ({ page }) => {
    await page.getByRole('button', { name: 'Read question aloud' }).click();
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(
      page.getByRole('button', { name: 'Read question aloud' }),
    ).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeVisible();
    expect(synthesizeRequests).toBe(1);
  });

  test('reading aloud can be started and stopped with the keyboard', async ({
    page,
  }) => {
    const play = page.getByRole('button', { name: 'Read question aloud' });
    await play.focus();
    await page.keyboard.press('Space');
    // The button is disabled while the audio loads and loses the focus (#507).
    const stop = page.getByRole('button', { name: 'Stop' });
    await stop.focus();
    await page.keyboard.press('Space');
    await expect(play).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(stop).toBeVisible();
    expect(synthesizeRequests).toBe(2);
  });
});
