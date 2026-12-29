import { expect, test } from '@playwright/test';

test('the header search keeps its text, results and focus while the page loads', async ({
  page,
}) => {
  const chapter = { id: 'c1', lectureId: 'l1', order: 0, association: '' };
  const question = {
    id: 'q1',
    chapterId: 'c1',
    question: 'What is force?',
    answer: 'Mass times acceleration',
    order: 0,
    isAnnotated: false,
  };
  let finishCheck = () => {};
  const checked = new Promise<void>((resolve) => (finishCheck = resolve));
  let finishLoading = () => {};
  const loaded = new Promise<void>((resolve) => (finishLoading = resolve));

  await page.route('**/api/trpc/**', async (route) => {
    const reply = (data: unknown) =>
      route.fulfill({ json: { result: { data } } });
    const { pathname } = new URL(route.request().url());
    switch (pathname.split('/').pop()) {
      case 'explorer.getStatus':
        await checked;
        return reply('off');
      case 'lectures.getLecture':
        await loaded;
        return reply({ id: 'l1', title: 'Physics', description: '' });
      case 'lectures.getLectures':
        return reply([]);
      case 'chapters.getChapters':
        return reply([chapter]);
      case 'chapters.searchChapters':
        return reply([{ ...chapter, firstQuestion: question }]);
      case 'questions.getFirstQuestionsByLecture':
        return reply({ c1: question });
      case 'questions.getQuestions':
        return reply([question]);
      default:
        return route.abort();
    }
  });

  // Without Explorer, its link leads to Learn: the search outlives two loading
  // screens and a change of the page.
  await page.goto('/#/explore/l1');
  const header = page.getByRole('banner');
  const search = header.getByPlaceholder('Search chapters...');
  const result = header.getByRole('button', { name: 'What is force?' });
  await search.fill('force');
  await expect(result).toBeVisible();

  finishCheck();
  await expect(page).toHaveURL(/#\/learn\/l1$/);
  await expect(page.getByText('Loading...')).toBeVisible();
  finishLoading();
  await expect(page.getByText('Mass times acceleration')).toBeVisible();

  await expect(search).toHaveValue('force');
  await expect(search).toBeFocused();
  await expect(result).toBeVisible();
});
