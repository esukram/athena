import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { createTrpcTestWrapper, deferred } from '../test/trpcTestLink';
import { GlobalSearch } from './GlobalSearch';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const chapter = (id: string, association: string) => ({
  id,
  lectureId: 'l1',
  order: 0,
  association,
  firstQuestion: undefined,
});

/**
 * Shows the results of "b": "First" and "Second". The search for "x" finds
 * nothing and fails when it is repeated. The one for another text never ends.
 */
const renderWithResults = async () => {
  let isRepeated = false;
  type Results = ReturnType<typeof chapter>[];
  const response: { b: Results | Promise<Results> } = {
    b: [chapter('c1', 'First'), chapter('c2', 'Second')],
  };
  const { Wrapper } = createTrpcTestWrapper({
    lectures: { getLectures: () => [] },
    chapters: {
      searchChapters: ({ query }) => {
        if (query === 'x') {
          if (isRepeated) throw new Error('unreachable');
          isRepeated = true;
          return [];
        }
        return query === 'b' ? response.b : new Promise(() => {});
      },
    },
  });
  const router = createMemoryRouter([
    {
      path: '*',
      element: (
        <>
          <GlobalSearch />
          <textarea aria-label="other field" />
        </>
      ),
    },
  ]);
  render(<RouterProvider router={router} />, { wrapper: Wrapper });
  const search = screen.getByRole('textbox', {
    name: 'globalSearch.openSearch',
  });
  await userEvent.type(search, 'b');
  await screen.findByRole('button', { name: /First/ });
  return { search, response, pathname: () => router.state.location.pathname };
};

beforeEach(() => {
  // jsdom does not have it.
  Element.prototype.scrollIntoView = vi.fn();
});

it.each([{ isComposing: true }, { keyCode: 229 }])(
  'leaves the keys of an IME alone (%o)',
  async (imeKey) => {
    const { search, pathname } = await renderWithResults();

    // Not prevented, so that the IME can use the key.
    expect(fireEvent.keyDown(search, { key: 'ArrowDown', ...imeKey })).toBe(
      true,
    );
    fireEvent.keyDown(search, { key: 'Escape', ...imeKey });
    expect(search).toHaveValue('b');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter', ...imeKey });
    expect(pathname()).toBe('/');

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(pathname()).toBe('/learn/l1/c1');
  },
);

it('opens no result of the previous text while it searches', async () => {
  const { search, pathname } = await renderWithResults();

  await userEvent.keyboard('{ArrowDown}i{Enter}{ArrowDown}{Enter}');

  const searching = screen.getByText('globalSearch.searching');
  expect(pathname()).toBe('/');

  // A click on the text of the list keeps the keys in the search.
  await userEvent.click(searching);
  expect(search).toHaveFocus();
});

it('says that a search failed, not that it found nothing', async () => {
  const { search } = await renderWithResults();

  await userEvent.clear(search);
  await userEvent.type(search, 'x');
  await screen.findByText('globalSearch.noResults');
  await userEvent.clear(search);
  // Until the search has seen the empty text, "x" is not a new one.
  await new Promise((resolve) => setTimeout(resolve, 350));
  await userEvent.type(search, 'x');

  await screen.findByText('globalSearch.searchFailed');
  expect(screen.queryByText('globalSearch.noResults')).toBeNull();
});

it('asks for changes when the list is opened again', async () => {
  const { search, response, pathname } = await renderWithResults();
  await userEvent.keyboard('{ArrowDown}');
  await userEvent.click(screen.getByRole('textbox', { name: 'other field' }));
  const changed = deferred<ReturnType<typeof chapter>[]>();
  response.b = changed.promise;

  // Nothing is highlighted any more.
  await userEvent.click(search);
  await userEvent.keyboard('{Enter}');
  expect(pathname()).toBe('/');

  // The highlight does not go to another result when the changes arrive.
  await userEvent.keyboard('{ArrowDown}');
  changed.resolve([chapter('c0', 'New'), chapter('c1', 'First')]);
  await screen.findByRole('button', { name: /New/ });
  await userEvent.keyboard('{Enter}');
  expect(pathname()).toBe('/');
  await userEvent.keyboard('{ArrowDown}{Enter}');
  expect(pathname()).toBe('/learn/l1/c0');
});

describe('with the focus outside the search field', () => {
  it('keeps the left and right arrow keys from the page', async () => {
    await renderWithResults();
    const pageShortcut = vi.fn();
    window.addEventListener('keydown', pageShortcut);

    // The clear button, then the first result.
    for (let i = 0; i < 2; i++) {
      await userEvent.tab();
      pageShortcut.mockClear();
      await userEvent.keyboard('{ArrowRight}{ArrowLeft}');
      expect(pageShortcut).not.toHaveBeenCalled();
    }
    window.removeEventListener('keydown', pageShortcut);
  });

  it('clears the search with Enter on the clear button', async () => {
    const { search, pathname } = await renderWithResults();

    await userEvent.keyboard('{ArrowDown}{Tab}{Enter}');

    expect(search).toHaveValue('');
    expect(pathname()).toBe('/');
  });

  it('opens the focused result, not the highlighted one', async () => {
    const { pathname } = await renderWithResults();

    await userEvent.keyboard('{ArrowDown}{Tab}{Tab}{Tab}{Enter}');

    expect(pathname()).toBe('/learn/l1/c2');
  });

  it('clears the search with Escape on a result', async () => {
    const { search } = await renderWithResults();

    await userEvent.keyboard('{Tab}{Tab}{Escape}');

    expect(search).toHaveValue('');
  });

  it('closes the list and leaves the keys to another control', async () => {
    const { search } = await renderWithResults();

    await userEvent.keyboard('{Tab}{Tab}{Tab}{Tab}');

    const other = screen.getByRole('textbox', { name: 'other field' });
    expect(other).toHaveFocus();
    expect(screen.queryByRole('button', { name: /First/ })).toBeNull();
    expect(fireEvent.keyDown(other, { key: 'ArrowDown' })).toBe(true);
    fireEvent.keyDown(other, { key: 'Escape' });
    expect(search).toHaveValue('b');
  });
});
