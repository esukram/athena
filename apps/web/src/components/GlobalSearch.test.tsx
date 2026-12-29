import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { fireEvent, render, screen } from '@testing-library/react';

import { createTrpcTestWrapper } from '../test/trpcTestLink';
import { GlobalSearch } from './GlobalSearch';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

it.each([{ isComposing: true }, { keyCode: 229 }])(
  'leaves the keys of an IME alone (%o)',
  async (imeKey) => {
    // jsdom does not have it.
    Element.prototype.scrollIntoView = vi.fn();
    const { Wrapper } = createTrpcTestWrapper({
      lectures: { getLectures: () => [] },
      chapters: {
        searchChapters: () => [
          {
            id: 'c1',
            lectureId: 'l1',
            order: 0,
            association: 'Biology',
            firstQuestion: undefined,
          },
        ],
      },
    });
    const router = createMemoryRouter([
      { path: '*', element: <GlobalSearch /> },
    ]);
    render(<RouterProvider router={router} />, { wrapper: Wrapper });
    const search = screen.getByRole('textbox');
    fireEvent.change(search, { target: { value: 'b' } });
    await screen.findByText('common.untitled');

    // Not prevented, so that the IME can use the key.
    expect(fireEvent.keyDown(search, { key: 'ArrowDown', ...imeKey })).toBe(
      true,
    );
    fireEvent.keyDown(search, { key: 'Escape', ...imeKey });
    expect(search).toHaveValue('b');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter', ...imeKey });
    expect(router.state.location.pathname).toBe('/');

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(router.state.location.pathname).toBe('/learn/l1/c1');
  },
);
