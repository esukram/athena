import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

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

  test('Space flips the card as soon as the next question shows', async ({
    page,
  }) => {
    // A real key press rarely hits the gap between the new card and the effects
    // that follow it. A mutation observer always runs in that gap.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (!document.body.innerText.includes('Question 2 of 3')) return;
        observer.disconnect();
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      });
      observer.observe(document.body, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });

    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('A2', { exact: true })).toBeVisible();
  });

  test('a flip that has not finished does not turn the next card', async ({
    page,
  }) => {
    await page.evaluate(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      // Longer than a complete flip.
      await new Promise((resolve) => setTimeout(resolve, 600));
    });

    await expect(page.getByText('Question 2 of 3')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Flip card' })).toBeVisible({
      timeout: 1,
    });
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
