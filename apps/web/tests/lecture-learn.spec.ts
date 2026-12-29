import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

test.describe('Lecture Learn', () => {
  test('navigation and content display', async ({ page }) => {
    const lectureId = 'lecture-1';
    const lecture = {
      id: lectureId,
      title: 'Learn Physics',
      description: 'A course about physics',
    };

    const chapters = [
      { id: 'c1', lectureId, order: 0, association: 'A' },
      { id: 'c2', lectureId, order: 1, association: 'B' },
      { id: 'c3', lectureId, order: 2, association: 'C' },
    ];

    const firstQuestions = {
      c1: { question: 'Chapter 1 Intro' },
      c2: { question: 'Chapter 2 Middle' },
      c3: { question: 'Chapter 3 End' },
    };

    const c1Questions = [
      {
        id: 'q1',
        chapterId: 'c1',
        question: 'Chapter 1 Intro',
        answer: 'Answer 1',
        order: 0,
      },
      {
        id: 'q2',
        chapterId: 'c1',
        question: 'Detail 1',
        answer: 'Answer Detail 1',
        order: 1,
      },
    ];

    const c2Questions = [
      {
        id: 'q3',
        chapterId: 'c2',
        question: 'Chapter 2 Middle',
        answer: 'Answer 2',
        order: 0,
      },
    ];

    // Mock API calls
    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await route.fulfill({
        json: { result: { data: lecture } },
      });
    });

    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      await route.fulfill({
        json: { result: { data: chapters } },
      });
    });

    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        await route.fulfill({
          json: { result: { data: firstQuestions } },
        });
      },
    );

    await page.route('**/api/trpc/questions.getQuestions?*', async (route) => {
      const url = route.request().url();
      if (url.includes('c1')) {
        await route.fulfill({ json: { result: { data: c1Questions } } });
      } else if (url.includes('c2')) {
        await route.fulfill({ json: { result: { data: c2Questions } } });
      } else {
        await route.fulfill({ json: { result: { data: [] } } });
      }
    });

    await page.route('**/api/trpc/chapters.searchChapters?*', async (route) => {
      const result = route.request().url().includes('Intro')
        ? { ...chapters[0], firstQuestion: firstQuestions.c1 }
        : { ...chapters[2], firstQuestion: firstQuestions.c3 };
      await route.fulfill({ json: { result: { data: [result] } } });
    });

    // Start at the lecture learn page
    await page.goto(`/#/learn/${lectureId}`);

    // Verify Lecture Header
    await expect(page.getByText('Learn Physics')).toBeVisible();

    // Verify Sidebar Chapters (names come from first questions)
    await expect(page.getByText('1. Chapter 1 Intro')).toBeVisible();
    await expect(page.getByText('2. Chapter 2 Middle')).toBeVisible();
    await expect(page.getByText('3. Chapter 3 End')).toBeVisible();

    // Default selection should be first chapter
    // Verify content of first chapter
    await expect(
      page.getByRole('heading', { name: 'Chapter 1 Intro' }),
    ).toBeVisible();
    await expect(page.getByText('Answer 1')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Detail 1' })).toBeVisible();
    await expect(page.getByText('Answer Detail 1')).toBeVisible();

    // A header search result that is already open adds no history entry. Here the
    // first chapter is open without its id in the URL.
    const historyLength = () => page.evaluate(() => window.history.length);
    const headerSearch = page
      .getByRole('banner')
      .getByPlaceholder('Search chapters...');
    const openSearchResult = async (query: string, name: string) => {
      await headerSearch.fill(query);
      await page.getByRole('banner').getByRole('button', { name }).click();
    };
    const lengthAtStart = await historyLength();
    await openSearchResult('Intro', 'Chapter 1 Intro');
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c1$`));
    expect(await historyLength()).toBe(lengthAtStart);

    // Test Navigation: Next Button
    const nextButton = page.getByRole('button', { name: 'Next', exact: true });
    await expect(nextButton).toBeVisible();
    await nextButton.click();

    // URL should update
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c2`));

    // Sidebar selection should update (we can verify content changed)
    await expect(
      page.getByRole('heading', { name: 'Chapter 2 Middle' }),
    ).toBeVisible();
    await expect(page.getByText('Answer 2')).toBeVisible();

    // Arrow keys with a modifier belong to the browser (Alt+Left is "back").
    const lengthBefore = await historyLength();
    for (const modifier of ['Alt', 'Control', 'Meta', 'Shift']) {
      await page.keyboard.press(`${modifier}+ArrowLeft`);
      await page.keyboard.press(`${modifier}+ArrowRight`);
    }
    // In a search field, plain arrow keys only move the text cursor.
    await headerSearch.press('ArrowRight');
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Open search' }).click();
    await main.getByPlaceholder('Search chapters...').press('ArrowRight');
    expect(await historyLength()).toBe(lengthBefore);

    // Test Navigation: Previous Button
    const prevButton = page.getByRole('button', { name: 'Previous' });
    await expect(prevButton).toBeVisible();
    await prevButton.click();

    // Should be back at c1
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c1`));
    await expect(
      page.getByRole('heading', { name: 'Chapter 1 Intro' }),
    ).toBeVisible();

    // An arrow key right after a chapter change starts from the new chapter. Both
    // keys in one task: the second has to arrive before a navigation that renders
    // later.
    const pressInOneTask = (...keys: string[]) =>
      page.evaluate((keys) => {
        for (const key of keys) {
          (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true }),
          );
        }
      }, keys);

    // After Enter opens a header search result (chapter 3).
    await headerSearch.fill('End');
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'Chapter 3 End' }),
    ).toBeVisible();
    await headerSearch.press('ArrowDown');
    await pressInOneTask('Enter', 'ArrowLeft');
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c2$`));

    // After another arrow key.
    await page.keyboard.press('ArrowRight');
    await expect(
      page.getByRole('heading', { name: 'Chapter 3 End' }),
    ).toBeVisible();
    await pressInOneTask('ArrowLeft', 'ArrowLeft');
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c1$`));

    // A double click in the sidebar adds one history entry, and opening the same
    // chapter from the header search adds none: Back returns to chapter 1.
    const lengthAtChapter1 = await historyLength();
    await main.getByRole('button', { name: '3. Chapter 3 End' }).dblclick();
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c3$`));
    expect(await historyLength()).toBe(lengthAtChapter1 + 1);
    await openSearchResult('End', 'Chapter 3 End');
    expect(await historyLength()).toBe(lengthAtChapter1 + 1);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c1$`));
  });

  test('voice auto-play button starts playback and resets on chapter change', async ({
    page,
  }) => {
    const lectureId = 'lecture-1';
    const lecture = {
      id: lectureId,
      title: 'Voice Lecture',
      description: 'Desc',
    };
    const chapters = [
      { id: 'c1', lectureId, order: 0, association: '' },
      { id: 'c2', lectureId, order: 1, association: '' },
    ];
    const firstQuestions = {
      c1: { question: 'Chapter 1 Intro' },
      c2: { question: 'Chapter 2 Middle' },
    };
    const c1Questions = [
      {
        id: 'q1',
        chapterId: 'c1',
        question: 'Chapter 1 Intro',
        answer: 'Answer 1',
        order: 0,
      },
    ];
    const c2Questions = [
      {
        id: 'q3',
        chapterId: 'c2',
        question: 'Chapter 2 Middle',
        answer: 'Answer 2',
        order: 0,
      },
    ];

    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await route.fulfill({ json: { result: { data: lecture } } });
    });
    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      await route.fulfill({ json: { result: { data: chapters } } });
    });
    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        await route.fulfill({ json: { result: { data: firstQuestions } } });
      },
    );
    await page.route('**/api/trpc/questions.getQuestions?*', async (route) => {
      const url = route.request().url();
      await route.fulfill({
        json: {
          result: { data: url.includes('c2') ? c2Questions : c1Questions },
        },
      });
    });

    // Speech service reports as configured so the voice button renders.
    await page.route('**/api/trpc/speech.isConfigured*', async (route) => {
      await route.fulfill({ json: { result: { data: true } } });
    });
    // Keep synthesis pending so playback stays in its loading/active state.
    await page.route('**/api/trpc/speech.synthesize*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      await route.fulfill({
        json: { result: { data: { audioData: '', duration: 0 } } },
      });
    });

    await page.goto(`/#/learn/${lectureId}`);

    const playButton = page.getByRole('button', { name: 'Auto-play chapter' });
    await expect(playButton).toBeVisible();

    await playButton.click();

    // Once started, the control no longer offers "Auto-play chapter".
    await expect(playButton).toHaveCount(0);

    // Changing chapter aborts playback; the control resets to its play state.
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c2`));
    await expect(
      page.getByRole('button', { name: 'Auto-play chapter' }),
    ).toBeVisible();
  });

  test('auto-advance resumes voice playback in the next chapter', async ({
    page,
  }) => {
    const audioData = readFileSync(
      new URL('./fixtures/silence.wav', import.meta.url),
    ).toString('base64');
    await page.addInitScript(() => {
      // Observe real browser media completion, keeping the native Audio
      // implementation and scrolling behavior intact.
      const NativeAudio = window.Audio;
      window.Audio = class extends NativeAudio {
        constructor(src?: string) {
          super(src);
          this.addEventListener('ended', () => {
            const root = document.documentElement;
            root.dataset.audioEnded = String(
              Number(root.dataset.audioEnded ?? 0) + 1,
            );
          });
        }
      };
      const scrollIntoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (options) {
        if (typeof options === 'object' && options.block === 'center') {
          this.setAttribute('data-playback-scrolled', 'true');
        }
        scrollIntoView.call(this, options);
      };
    });
    const lectureId = 'lecture-1';
    const lecture = { id: lectureId, title: 'Auto Lecture', description: 'D' };
    const chapters = [
      { id: 'c1', lectureId, order: 0, association: '' },
      { id: 'c2', lectureId, order: 1, association: '' },
      { id: 'c3', lectureId, order: 2, association: '' },
    ];
    const firstQuestions = {
      c1: { question: 'Chapter 1 Intro' },
      c2: { question: 'Chapter 2 Middle' },
      c3: { question: 'Chapter 3 End' },
    };
    const c1Questions = [
      {
        id: 'q1',
        chapterId: 'c1',
        question: 'Chapter 1 Intro',
        answer: 'Answer 1',
        order: 0,
      },
    ];
    const c2Questions = [
      {
        id: 'q3',
        chapterId: 'c2',
        question: 'Chapter 2 Middle',
        answer: 'Answer 2',
        order: 0,
      },
    ];

    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await route.fulfill({ json: { result: { data: lecture } } });
    });
    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      await route.fulfill({ json: { result: { data: chapters } } });
    });
    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        await route.fulfill({ json: { result: { data: firstQuestions } } });
      },
    );
    await page.route('**/api/trpc/questions.getQuestions?*', async (route) => {
      const url = route.request().url();
      await route.fulfill({
        json: {
          result: { data: url.includes('c2') ? c2Questions : c1Questions },
        },
      });
    });
    await page.route('**/api/trpc/speech.isConfigured*', async (route) => {
      await route.fulfill({ json: { result: { data: true } } });
    });
    // Chapter 1 synthesis resolves immediately so its playback finishes fast;
    // chapter 2 synthesis hangs so the resumed playback stays visibly active.
    await page.route('**/api/trpc/speech.synthesize*', async (route) => {
      const body = route.request().postData() || '';
      if (body.includes('Chapter 2') || body.includes('Answer 2')) {
        await new Promise((resolve) => setTimeout(resolve, 10000));
      }
      await route.fulfill({
        json: { result: { data: { audioData, duration: 100 } } },
      });
    });

    await page.goto(`/#/learn/${lectureId}`);

    // Auto-advance is on by default; just start playback on chapter 1.
    await page.getByRole('button', { name: 'Auto-play chapter' }).click();

    // Chapter 1 finishes -> app advances to chapter 2 and resumes playback.
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c2`), {
      timeout: 15000,
    });
    await expect(
      page.getByRole('button', { name: 'Auto-play chapter' }),
    ).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-audio-ended', '2');
    const spokenQuestion = page.locator(
      '[aria-current="true"][data-playback-scrolled="true"]',
    );
    await expect(spokenQuestion).toBeVisible();
    await expect(spokenQuestion).toBeInViewport();

    // An arrow key right after the automatic change to chapter 2 starts from
    // there.
    await page.getByRole('button', { name: 'Previous' }).click();
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c1$`));
    await page.evaluate(() => {
      const pushState = history.pushState;
      history.pushState = function (...args) {
        history.pushState = pushState;
        pushState.apply(this, args);
        queueMicrotask(() =>
          window.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight' }),
          ),
        );
      };
    });
    await page.getByRole('button', { name: 'Auto-play chapter' }).click();
    await expect(page).toHaveURL(new RegExp(`/learn/${lectureId}/c3$`), {
      timeout: 15000,
    });
  });

  test('auto-advance preference persists across reloads', async ({ page }) => {
    const lectureId = 'lecture-1';
    const lecture = {
      id: lectureId,
      title: 'Persist Lecture',
      description: 'D',
    };
    const chapters = [{ id: 'c1', lectureId, order: 0, association: '' }];
    const firstQuestions = { c1: { question: 'Chapter 1 Intro' } };
    const c1Questions = [
      {
        id: 'q1',
        chapterId: 'c1',
        question: 'Chapter 1 Intro',
        answer: 'Answer 1',
        order: 0,
      },
    ];

    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await route.fulfill({ json: { result: { data: lecture } } });
    });
    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      await route.fulfill({ json: { result: { data: chapters } } });
    });
    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        await route.fulfill({ json: { result: { data: firstQuestions } } });
      },
    );
    await page.route('**/api/trpc/questions.getQuestions?*', async (route) => {
      await route.fulfill({ json: { result: { data: c1Questions } } });
    });
    await page.route('**/api/trpc/speech.isConfigured*', async (route) => {
      await route.fulfill({ json: { result: { data: true } } });
    });

    await page.goto(`/#/learn/${lectureId}`);

    const toggle = page.getByRole('button', {
      name: 'Auto-advance to next chapter',
    });
    // Auto-advance is on by default; toggling it off must persist.
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();

    // The preference is written to localStorage.
    expect(
      await page.evaluate(() => localStorage.getItem('learnAutoAdvance')),
    ).toBe('false');

    // After a reload the toggle restores its state from localStorage.
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Auto-advance to next chapter' }),
    ).toHaveAttribute('aria-pressed', 'false');
  });

  test('auto-advance defaults to on, and a stored preference overrides it', async ({
    page,
  }) => {
    const lectureId = 'lecture-1';
    const lecture = {
      id: lectureId,
      title: 'Default Lecture',
      description: 'D',
    };
    const chapters = [{ id: 'c1', lectureId, order: 0, association: '' }];
    const firstQuestions = { c1: { question: 'Chapter 1 Intro' } };
    const c1Questions = [
      {
        id: 'q1',
        chapterId: 'c1',
        question: 'Chapter 1 Intro',
        answer: 'Answer 1',
        order: 0,
      },
    ];

    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await route.fulfill({ json: { result: { data: lecture } } });
    });
    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      await route.fulfill({ json: { result: { data: chapters } } });
    });
    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        await route.fulfill({ json: { result: { data: firstQuestions } } });
      },
    );
    await page.route('**/api/trpc/questions.getQuestions?*', async (route) => {
      await route.fulfill({ json: { result: { data: c1Questions } } });
    });
    await page.route('**/api/trpc/speech.isConfigured*', async (route) => {
      await route.fulfill({ json: { result: { data: true } } });
    });

    const toggle = page.getByRole('button', {
      name: 'Auto-advance to next chapter',
    });

    // With no stored preference the toggle defaults to on.
    await page.goto(`/#/learn/${lectureId}`);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    // An explicit 'false' preference must override the on-by-default —
    // existing users who turned auto-advance off keep it off.
    await page.evaluate(() =>
      localStorage.setItem('learnAutoAdvance', 'false'),
    );
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');

    // An explicit 'true' preference also wins, matching the default.
    await page.evaluate(() => localStorage.setItem('learnAutoAdvance', 'true'));
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  test('search functionality', async ({ page }) => {
    const lectureId = 'lecture-1';
    const lecture = {
      id: lectureId,
      title: 'Searchable Lecture',
      description: 'Desc',
    };
    const chapters = [
      { id: 'c1', lectureId, order: 0 },
      { id: 'c2', lectureId, order: 1 },
    ];
    const firstQuestions = {
      c1: { question: 'Alpha Chapter' },
      c2: { question: 'Beta Chapter' },
    };

    // simplified mocks
    await page.route('**/api/trpc/lectures.getLecture?*', async (route) => {
      await route.fulfill({ json: { result: { data: lecture } } });
    });
    await page.route('**/api/trpc/chapters.getChapters*', async (route) => {
      await route.fulfill({ json: { result: { data: chapters } } });
    });
    await page.route(
      '**/api/trpc/questions.getFirstQuestionsByLecture*',
      async (route) => {
        await route.fulfill({ json: { result: { data: firstQuestions } } });
      },
    );
    // Mock questions for default load
    await page.route('**/api/trpc/questions.getQuestions?*', async (route) => {
      await route.fulfill({ json: { result: { data: [] } } });
    });

    await page.goto(`/#/learn/${lectureId}`);

    // The header has its own <nav> and search input, so scope to <main>.
    const main = page.getByRole('main');
    const chapterButtons = main.getByRole('navigation').getByRole('button');
    await expect(chapterButtons).toHaveText([
      '1. Alpha Chapter',
      '2. Beta Chapter',
    ]);

    // Sidebar search defaults to closed, click to open.
    await main.getByRole('button', { name: 'Open search' }).click();
    const searchInput = main.getByPlaceholder('Search chapters...');

    await searchInput.fill('Beta');
    await expect(chapterButtons).toHaveText(['2. Beta Chapter']);

    // Clear search
    await searchInput.fill('');
    await expect(chapterButtons).toHaveText([
      '1. Alpha Chapter',
      '2. Beta Chapter',
    ]);
  });
});
