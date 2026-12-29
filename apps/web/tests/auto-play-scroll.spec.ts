import { readFileSync } from 'node:fs';

import { type Locator, expect, test } from '@playwright/test';

// Regression test for #467: auto-play scrolled to the middle of a long answer,
// and the page scrolled with an animation although reduced motion was set.
for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test(`auto-play and chapter changes scroll to the right place with reduced motion "${reducedMotion}"`, async ({
    page,
  }) => {
    const audioData = readFileSync(
      new URL('./fixtures/silence.wav', import.meta.url),
    ).toString('base64');
    const lectureId = 'lecture-1';
    const chapterIds = ['c1', 'c2'];
    // The first answer just fits in the window together with its heading.
    const questions = (chapterId: string) =>
      ['First\n\n'.repeat(6), 'Short answer', 'Long answer\n\n'.repeat(40)].map(
        (answer, order) => ({
          id: `${chapterId}-q${order + 1}`,
          chapterId,
          question: `Question ${order + 1} of ${chapterId}`,
          answer,
          order,
        }),
      );
    await page.route('**/api/trpc/*', async (route) => {
      const url = new URL(route.request().url());
      const { chapterId = 'c1' } = JSON.parse(
        url.searchParams.get('input') || '{}',
      );
      const responses: Record<string, unknown> = {
        'lectures.getLecture': {
          id: lectureId,
          title: 'Scroll',
          description: '',
        },
        'chapters.getChapters': chapterIds.map((id, order) => ({
          id,
          lectureId,
          association: '',
          order,
        })),
        'questions.getFirstQuestionsByLecture': Object.fromEntries(
          chapterIds.map((id) => [id, questions(id)[0]]),
        ),
        'questions.getQuestions': questions(chapterId),
        'speech.isConfigured': true,
      };
      await route.fulfill({
        json: {
          result: { data: responses[url.pathname.split('/').pop()!] ?? null },
        },
      });
    });
    // Auto-play stays at a question until the test lets it be spoken.
    const spoken = [1, 2, 3].map(() => Promise.withResolvers<void>());
    await page.route('**/api/trpc/speech.synthesize*', async (route) => {
      const number = /Question (\d)/.exec(
        route.request().postData() ?? '',
      )?.[1];
      if (number) await spoken[Number(number) - 1].promise;
      await route.fulfill({
        json: { result: { data: { audioData, duration: 100 } } },
      });
    });

    await page.emulateMedia({ reducedMotion });
    await page.setViewportSize({ width: 390, height: 600 });
    await page.goto(`/#/learn/${lectureId}`);

    const main = page.getByRole('main');
    const heading = (number: number, chapterId: string) =>
      main.getByRole('heading', {
        name: `Question ${number} of ${chapterId}`,
      });
    const current = main.locator('[aria-current="true"].ring-2');

    // The page positions since the last call, without the one at the start.
    const positions = () =>
      page.evaluate(async () => {
        // The event of a scroll comes only with the next frame. Without the
        // wait, the next call could count it.
        await new Promise(requestAnimationFrame);
        const { scrolled = [] } = window as { scrolled?: number[] };
        (window as { scrolled?: number[] }).scrolled = [];
        return scrolled;
      });
    await page.evaluate(() =>
      window.addEventListener('scroll', () =>
        (window as { scrolled?: number[] }).scrolled?.push(window.scrollY),
      ),
    );
    const expectScrollTo = async (element: Locator) => {
      const header = (await page.getByRole('banner').boundingBox())!;
      const bottom = header.y + header.height;
      // The gap below the header is 1.5rem, less its 1px border.
      await expect
        .poll(async () => (await element.boundingBox())!.y - bottom)
        .toBeCloseTo(23, 0);
      const count = new Set(await positions()).size;
      if (reducedMotion === 'reduce') expect(count).toBe(1);
      else expect(count).toBeGreaterThan(1);
    };

    // Load both chapters. The page is short while a chapter loads.
    await expect(heading(3, 'c1')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(heading(3, 'c2')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(heading(3, 'c1')).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 900));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(900);
    await positions();
    await page.keyboard.press('ArrowRight');
    await expectScrollTo(main.getByRole('button', { name: /^2\./ }));

    // Not with `click()`, which scrolls to the button first.
    await main
      .getByRole('button', { name: 'Auto-play chapter' })
      .dispatchEvent('click');
    await expectScrollTo(heading(1, 'c2'));
    await expect(current).toBeInViewport({ ratio: 1 });

    spoken[0].resolve();
    await expect(current).toContainText('Short answer');
    await expect(current).toBeInViewport({ ratio: 1 });
    // Waits for the end of the scroll, which the next one would continue.
    await expect
      .poll(async () => {
        const { y, height } = (await current.boundingBox())!;
        return y + height / 2;
      })
      .toBeCloseTo((96 + 600) / 2, 0);
    await positions();

    spoken[1].resolve();
    await expect(current).toContainText('Long answer');
    await expectScrollTo(current);
  });
}
