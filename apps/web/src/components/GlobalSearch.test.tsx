import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { createTrpcTestWrapper } from '../test/trpcTestLink';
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

/** Shows the results of "b": "First" and "Second". The search for another text never ends. */
const renderWithResults = async () => {
  const { Wrapper } = createTrpcTestWrapper({
    lectures: { getLectures: () => [] },
    chapters: {
      searchChapters: ({ query }) =>
        query === 'b'
          ? [chapter('c1', 'First'), chapter('c2', 'Second')]
          : new Promise(() => {}),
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
  return { search, pathname: () => router.state.location.pathname };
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

describe('with the focus outside the search field', () => {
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
