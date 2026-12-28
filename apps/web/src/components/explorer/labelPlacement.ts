import type { PictureLabel } from '@athena/domain/explorer';

export interface PlacedLabel extends PictureLabel {
  side: 'left' | 'right';
  /** There is no room for the name beside its point without covering another. */
  isNameHidden: boolean;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

// Generous sizes in percent of a picture about 640 pixels wide, 3:2.
const DOT = { x: 3.5, y: 5 };
const NAME = { gap: 4, perLetter: 1.45, padding: 4, halfHeight: 4 };

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Puts each name beside its point, towards the side that has room for it. */
export function placeLabels(labels: readonly PictureLabel[]): PlacedLabel[] {
  const dots = labels.map(({ x, y }) => ({
    left: x - DOT.x,
    right: x + DOT.x,
    top: y - DOT.y,
    bottom: y + DOT.y,
  }));
  const names: Box[] = [];

  return labels.map((label, index) => {
    const width = NAME.padding + label.name.length * NAME.perLetter;
    const boxOn = (side: PlacedLabel['side']): Box => {
      const near = label.x + (side === 'right' ? NAME.gap : -NAME.gap);
      return {
        left: side === 'right' ? near : near - width,
        right: side === 'right' ? near + width : near,
        top: label.y - NAME.halfHeight,
        bottom: label.y + NAME.halfHeight,
      };
    };
    const hasRoom = (side: PlacedLabel['side']) => {
      const box = boxOn(side);
      return (
        box.left >= 0 &&
        box.right <= 100 &&
        !names.some((name) => overlaps(box, name)) &&
        !dots.some((dot, i) => i !== index && overlaps(box, dot))
      );
    };
    const preferred = label.x > 55 ? 'left' : 'right';
    const other = preferred === 'left' ? 'right' : 'left';
    const side = [preferred, other].find((s) => hasRoom(s as 'left')) as
      PlacedLabel['side'] | undefined;
    if (side) names.push(boxOn(side));
    return { ...label, side: side ?? preferred, isNameHidden: !side };
  });
}
