import { describe, expect, it } from 'vitest';

import { isOnCards } from './quote.js';

const cards = [
  {
    question: 'Tumore',
    answer:
      '**benigne** Tumore\n- z.B. Basali**om**\n_Dosis_ 2*3 mg, 2**3 ml, char *name',
  },
];

describe('isOnCards', () => {
  it.each(['benigne Tumore', '**benigne** Tumore', 'Basaliom', 'Dosis 2*3 mg'])(
    'finds %s',
    (quote) => expect(isOnCards(quote, cards)).toBe(true),
  );

  it.each(['23 mg', '23 ml', 'char name', 'maligne Tumore', '', '**'])(
    'does not find "%s"',
    (quote) => expect(isOnCards(quote, cards)).toBe(false),
  );
});
