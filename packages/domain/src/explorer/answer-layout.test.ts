import { describe, expect, it } from 'vitest';

import { layoutAnswer } from './answer-layout.js';

describe('layoutAnswer', () => {
  it('turns labelled lines into facts and keeps their Markdown', () => {
    const answer = [
      '**Definition:** Entzündung der Bronchien',
      '',
      '**Symptome:**',
      '- Husten',
      '- Auswurf',
      '',
      '**Grenzwert**: mehr als 100/60 mm Hg',
    ].join('\n');

    expect(layoutAnswer(answer)).toEqual({
      kind: 'facts',
      facts: [
        { label: 'Definition', text: 'Entzündung der Bronchien\n' },
        { label: 'Symptome', text: '\n- Husten\n- Auswurf\n' },
        { label: 'Grenzwert', text: 'mehr als 100/60 mm Hg' },
      ],
    });
  });

  it.each([
    [
      'a list after the last fact may belong to the whole answer',
      '**Symptome:** Fleck\n\n**Therapie:** Exzision\n\n- **A**symmetrie\n- **B**egrenzung',
    ],
    [
      'a paragraph after a fact',
      '**Ursache:** Pilze\n\n**Therapie:** Salbe\n\nImmer gut abtrocknen.',
    ],
    ['text before the first label', 'Wichtig!\n**A-Teil:** x\n**B-Teil:** y'],
    [
      'bold words inside a sentence',
      '**Abduktion** und\n**Adduktion** sind Bewegungen',
    ],
    [
      'a sign that would become a quote',
      '**Ursache:** a\n**Wert:** > 140 mm Hg',
    ],
    [
      'a number that would become a list',
      '**Ursprung:** 1. Rippe\n**Ansatz:** b',
    ],
    [
      'a value that would become a link definition',
      '**Probe:** Serum\n**Wert:** [Na+]: 140',
    ],
    ['the same on the next line', '**Probe:** Serum\n**Wert:**\n[Na+]: 140'],
    ['repeated labels', '**Ursache:** a\n**Ursache:** b'],
    ['a single label', '**Definition:** nur eine'],
    ['no labels', 'Nur Text'],
    ['an empty answer', ''],
  ])('keeps the original Markdown: %s', (_reason, answer) => {
    expect(layoutAnswer(answer)).toEqual({ kind: 'markdown', text: answer });
  });
});
