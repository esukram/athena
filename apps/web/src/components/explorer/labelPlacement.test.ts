import { describe, expect, it } from 'vitest';

import { placeLabels } from './labelPlacement';

const label = (x: number, y: number, name: string) => ({
  x,
  y,
  name,
  text: '',
});

describe('placeLabels', () => {
  it('puts names towards the side that has room', () => {
    const placed = placeLabels([
      label(10, 20, 'Aorta'),
      label(90, 50, 'Kranzarterie'),
    ]);
    expect(placed.map((l) => [l.side, l.isNameHidden])).toEqual([
      ['right', false],
      ['left', false],
    ]);
  });

  it('moves a name to the other side when it would cover another point', () => {
    const [first] = placeLabels([label(40, 50, 'Lumen'), label(48, 50, 'X')]);
    expect(first).toMatchObject({ side: 'left', isNameHidden: false });
  });

  it('hides a name that fits nowhere; its point stays', () => {
    const placed = placeLabels([
      label(50, 50, 'Ein ziemlich langer Name'),
      label(42, 50, 'Links'),
      label(58, 50, 'Rechts'),
    ]);
    expect(placed[0]).toMatchObject({ x: 50, y: 50, isNameHidden: true });
  });
});
