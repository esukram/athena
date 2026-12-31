import { readFileSync } from 'node:fs';

import { type Locator, expect, test } from '@playwright/test';

// Space activates a focused button. If a control of the page kept the focus after
// a click, Space would activate it again instead of flipping the card.
test.describe('Lecture Train - card focus', () => {
  let synthesizeRequests: number;
  let flagUpdates: boolean[];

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
    flagUpdates = [];
    await page.route('**/api/trpc/questions.updateQuestion*', (route) => {
      const { id, isAnnotated } = route.request().postDataJSON();
      flagUpdates.push(isAnnotated);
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
    // The focused pane is named by the text that is up, for screen readers.
    await expect(
      page.getByRole('group', { name: 'A2', exact: true }),
    ).toBeFocused();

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

  test('a second click on the owl undoes the first one while it is being saved', async ({
    page,
  }) => {
    let save = () => {};
    const saved = new Promise<void>((resolve) => (save = resolve));
    await page.route('**/api/trpc/questions.updateQuestion*', async (route) => {
      await saved;
      await route.fallback();
    });
    const flagged = page.getByTitle('Question highlighted');
    const notFlagged = page.getByTitle('Question not highlighted');

    await notFlagged.click();
    await flagged.click();
    await expect(notFlagged).toBeVisible();

    save();
    await expect.poll(() => flagUpdates).toEqual([true, false]);
    await expect(notFlagged).toBeVisible();

    // Held down, Enter counts once. Checked after leaving the card and coming
    // back, as the flag could also be right for a moment in between.
    await notFlagged.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('Question 2 of 3')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByText('Question 1 of 3')).toBeVisible();
    await expect(flagged).toBeVisible();
    expect(flagUpdates).toEqual([true, false, true]);
  });

  test('a double click counts as one step', async ({ page }) => {
    const count = (n: number) => page.getByText(`Question ${n} of 3`);
    const flip = page.getByRole('button', { name: 'Flip card' });
    // The second click comes when the page has already changed. It hits whatever
    // is at the same place by then.
    const doubleClick = async (
      button: Locator,
      changed: Locator,
      // Not in the middle: "Flip card" has the gap between the ratings there.
      position = { x: 30, y: 20 },
    ) => {
      await button.hover({ position });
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
    await expect(page.locator('.flipping')).toHaveCount(0);

    // The owl and "Shuffle" are not switched back, but a later click does that.
    const flagged = page.getByTitle('Question highlighted');
    await doubleClick(page.getByTitle('Question not highlighted'), flagged, {
      x: 10,
      y: 10,
    });
    await page.keyboard.press('Space');
    await expect(page.getByText('A2')).toBeVisible();
    await expect(page.locator('.flipping')).toHaveCount(0);
    await page.keyboard.press('Space');
    await flagged.click();
    await expect(page.getByTitle('Question not highlighted')).toBeVisible();
    expect(flagUpdates).toEqual([true, false]);

    const shuffle = page.getByRole('button', { name: 'Shuffle' });
    const shuffled = page.getByText('Chapter 1/1 · Question 1/3');
    // Without scrolling, "Shuffle" is at the same place on the page it opens.
    await page.setViewportSize({ width: 1280, height: 1000 });
    await doubleClick(shuffle, shuffled);
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeVisible();
    await expect(shuffled).toBeVisible();
    await shuffle.click();
    await expect(count(1)).toBeVisible();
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

    // "Shuffle" opens another page, with a button of its own.
    const shuffle = page.getByRole('button', { name: 'Shuffle' });
    await shuffle.focus();
    for (const pressed of ['true', 'false', 'true']) {
      await page.keyboard.press('Space');
      await expect(shuffle).toHaveAttribute('aria-pressed', pressed);
      await expect(shuffle).toBeFocused();
    }

    // Held down, Enter counts once.
    for (let i = 0; i < 4; i++) {
      await page.keyboard.down('Enter');
      await expect(shuffle).toHaveAttribute('aria-pressed', 'false');
      await expect(shuffle).toBeFocused();
    }
    await page.keyboard.up('Enter');

    // Only the switch itself moves the focus there, not a reload of its page.
    await page.reload();
    await expect(shuffle).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeVisible();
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
    let synthesize = () => {};
    const synthesized = new Promise<void>((resolve) => (synthesize = resolve));
    await page.route('**/api/trpc/speech.synthesize*', async (route) => {
      await synthesized;
      await route.fallback();
    });
    const play = page.getByRole('button', { name: 'Read question aloud' });
    const loading = page.getByRole('button', { name: 'Preparing audio' });
    const stop = page.getByRole('button', { name: 'Stop' });
    await play.focus();
    await page.keyboard.press('Space');
    await expect(loading).toBeFocused();
    await page.keyboard.press('Space');
    // Held down until after the start, Enter must not stop the audio again.
    await page.keyboard.down('Enter');
    synthesize();
    await expect(stop).toBeFocused();
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(stop).toBeVisible();
    expect(synthesizeRequests).toBe(1);
    await page.keyboard.press('Space');
    await expect(play).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(stop).toBeVisible();
    expect(synthesizeRequests).toBe(2);
  });

  test('Space flips the card after a click in the app header', async ({
    page,
  }) => {
    const header = page.getByRole('banner');
    const theme = header.getByRole('button', { name: 'Toggle theme' });
    const language = header.getByRole('button', { name: 'Select language' });
    const menu = header.getByRole('button', { name: 'Menu' });
    const english = header.getByRole('option', { name: 'English' });
    const flipsCard = async () => {
      await expect(page.getByText('A1')).toBeHidden();
      await page.keyboard.press('Space');
      await expect(page.getByText('A1')).toBeVisible();
      await expect(page.locator('.flipping')).toHaveCount(0);
      await page.keyboard.press('Space');
      await expect(page.getByText('A1')).toBeHidden();
      await expect(page.locator('.flipping')).toHaveCount(0);
    };

    await theme.click();
    await flipsCard();

    await language.click();
    await english.click();
    await flipsCard();

    for (const button of [language, menu]) {
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      await flipsCard();
      await expect(button).toHaveAttribute('aria-expanded', 'false');
    }

    // With the keyboard the focus stays.
    await theme.focus();
    await page.keyboard.press('Space');
    await expect(theme).toBeFocused();
    for (const button of [language, menu]) {
      await button.focus();
      for (const expanded of ['true', 'false']) {
        await page.keyboard.press('Space');
        await expect(button).toHaveAttribute('aria-expanded', expanded);
        await expect(button).toBeFocused();
      }
    }
    // The chosen language disappears with the menu.
    await language.focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await expect(english).toBeFocused();
    await page.keyboard.press('Space');
    await expect(english).toBeHidden();
    await expect(language).toBeFocused();
  });

  test('Space flips the card after a click on the description', async ({
    page,
  }) => {
    const header = page.getByRole('button', { name: 'Focus' });
    await header.click();
    await expect(header).toContainText('Show Less');
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeVisible();
    await expect(header).toContainText('Show Less');

    // With the keyboard the focus stays, so that it can be toggled again.
    // Holding the key repeats its keydown event, but toggles only once.
    await header.focus();
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await expect(header).toContainText('Read More');
    await page.keyboard.press('Enter');
    await expect(header).toContainText('Show Less');
    await expect(header).toBeFocused();
  });

  test('Space flips the card after the filter is closed with a click', async ({
    page,
  }) => {
    // The app header has a search of its own.
    const main = page.getByRole('main');
    const open = main.getByRole('button', { name: 'Open search' });
    const close = main.getByRole('button', { name: 'Close search' });
    const field = main.getByPlaceholder('Search chapters');
    await open.click();
    await expect(field).toBeFocused();
    await close.click();
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeVisible();
    await expect(field).toHaveCount(0);

    // With the keyboard the focus stays, so that it can be opened again.
    for (const key of ['Enter', 'Space']) {
      await open.focus();
      await page.keyboard.press(key);
      await expect(field).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press(key);
      await expect(open).toBeFocused();
    }
  });

  test('Space flips the next card after a rating with the keyboard', async ({
    page,
  }) => {
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: 'Review again' }).focus();
    await page.keyboard.press('Space');
    await expect(page.getByText('Question 2 of 3')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A2')).toBeVisible();
  });

  test('the card turns past its edge with only the new side accessible', async ({
    page,
  }) => {
    // Sample the turn without racing the browser's frame rate.
    await page.addStyleTag({
      content: '.flip-card.flipping { animation-play-state: paused; }',
    });
    await page.keyboard.press('Space');
    const card = page.locator('.flip-card');
    await expect(card.locator('.flip-face')).toHaveCount(2);
    await expect(page.getByRole('group', { name: 'A1' })).toBeVisible();
    // Tab skips the question's highlight button during the turn.
    await page.getByRole('button', { name: 'Shuffle' }).focus();
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'Review again' }),
    ).toBeFocused();

    const [before, after] = await card.evaluate((element) => {
      const [turn] = element.getAnimations();
      const duration = Number(turn.effect!.getComputedTiming().duration);
      return [0.25, 0.75].map((fraction) => {
        turn.currentTime = duration * fraction;
        // The horizontal axis points left once the card passes 90 degrees.
        return new DOMMatrix(getComputedStyle(element).transform).m11;
      });
    });
    expect(before).toBeGreaterThan(0);
    expect(after).toBeLessThan(0);
    await card.evaluate((element) => element.getAnimations()[0].finish());
    await expect(card.locator('.flip-face')).toHaveCount(1);
    await expect(card.getByText('A1')).toBeVisible();
  });

  test('Space can flip back with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // The browser sometimes fires no animationend for an animation of 0s, so
    // the card must not wait for one.
    await page.addStyleTag({
      content: '.flip-card { animation: none !important; }',
    });
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByText('A1')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Flip card' })).toBeVisible();
  });

  test('holding Space flips the card once', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 300 });
    const answer = page.getByText('A1');
    await page.keyboard.down('Space');
    await expect(answer).toBeVisible();
    // Space does nothing while the card is flipping.
    await expect(page.locator('.flipping')).toHaveCount(0);
    // While a key is held, the browser repeats its keydown event.
    await page.keyboard.down('Space');
    await expect(page.locator('.flipping')).toHaveCount(0);
    await expect(answer).toBeVisible();
    await page.keyboard.up('Space');

    await page.keyboard.press('Space');
    await expect(answer).toBeHidden();
    // Last, as the browser scrolls with a delay.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('Space scrolls the page when no card is shown', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 300 });
    await page.goto('/#/train/lecture-focus-2/c1/q3');
    await expect(page.getByText('Question 3 of 3')).toBeVisible();
    await page.getByRole('button', { name: 'Flip card' }).click();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByText('Training finished.')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.keyboard.press('Space');
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0);
  });
});
