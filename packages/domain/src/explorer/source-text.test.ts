import { describe, expect, it } from 'vitest';

import { sourceTextOf } from './source-text.js';

const a = { question: 'A', answer: '1' };
const b = { question: 'B', answer: '2' };

describe('sourceTextOf', () => {
  it('ignores order and outer whitespace', () => {
    expect(sourceTextOf([{ question: ' B', answer: '2\n' }, a])).toBe(
      sourceTextOf([a, b]),
    );
  });

  it('changes with every question, answer, addition and removal', () => {
    const variants = [
      [a, b],
      [a],
      [],
      [a, { ...b, answer: '3' }],
      [a, { ...b, question: 'C' }],
      // The same letters, split differently.
      [{ question: 'A1', answer: '' }, b],
    ].map(sourceTextOf);
    expect(new Set(variants).size).toBe(variants.length);
  });
});
