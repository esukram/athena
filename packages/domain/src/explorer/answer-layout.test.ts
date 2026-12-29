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

    expect(layoutAnswer(answer)).toEqual([
      {
        kind: 'facts',
        facts: [
          { label: 'Definition', text: 'Entzündung der Bronchien\n' },
          { label: 'Symptome', text: '\n- Husten\n- Auswurf\n' },
          { label: 'Grenzwert', text: 'mehr als 100/60 mm Hg' },
        ],
      },
    ]);
  });

  it('keeps a paragraph without a label apart from the facts around it', () => {
    const answer = [
      '**Merke** gut!',
      '',
      '**Definition:** Entzündung durch Keime',
      '',
      'Frauen sind anfälliger:',
      '',
      '- kürzere Harnröhre',
      '',
      '**Ursache:** Harnstau',
      '**Erreger:** E.coli',
      '',
      'Immer viel trinken.',
    ].join('\n');

    expect(layoutAnswer(answer)).toEqual([
      { kind: 'text', text: '**Merke** gut!\n' },
      {
        kind: 'facts',
        facts: [{ label: 'Definition', text: 'Entzündung durch Keime\n' }],
      },
      {
        kind: 'text',
        text: 'Frauen sind anfälliger:\n\n- kürzere Harnröhre\n',
      },
      {
        kind: 'facts',
        facts: [
          { label: 'Ursache', text: 'Harnstau' },
          { label: 'Erreger', text: 'E.coli\n' },
        ],
      },
      { kind: 'text', text: 'Immer viel trinken.' },
    ]);
  });

  it('keeps a list apart from the filled fact above it', () => {
    const answer = [
      '**Ursache:** Allergien',
      '',
      '- **Akut:** wenige Tage',
      '',
      '- **Chronisch:** ab sechs Wochen',
      '',
      '**Therapie:** Kortison',
    ].join('\n');

    expect(layoutAnswer(answer)).toEqual([
      { kind: 'facts', facts: [{ label: 'Ursache', text: 'Allergien\n' }] },
      {
        kind: 'list',
        text: '- **Akut:** wenige Tage\n\n- **Chronisch:** ab sechs Wochen\n',
      },
      { kind: 'facts', facts: [{ label: 'Therapie', text: 'Kortison' }] },
    ]);
  });

  it('splits lists only where Markdown does', () => {
    const answer = [
      '**Symptome:**',
      '',
      '- akut: Fieber',
      '  1. hoch',
      '',
      '- chronisch: Müdigkeit',
      '',
      '1. Abstrich',
      '',
      '**Therapie:** Ruhe',
    ].join('\n');

    expect(layoutAnswer(answer)).toEqual([
      {
        kind: 'facts',
        facts: [
          {
            label: 'Symptome',
            text: '\n\n- akut: Fieber\n  1. hoch\n\n- chronisch: Müdigkeit\n',
          },
        ],
      },
      { kind: 'list', text: '1. Abstrich\n' },
      { kind: 'facts', facts: [{ label: 'Therapie', text: 'Ruhe' }] },
    ]);
  });

  it.each([
    [
      'a list before the first label',
      '- Polypen\n\n**Symptome:** Blut\n**Therapie:** OP',
    ],
    [
      'an indented item that may continue a list',
      '**Symptome:**\n  - Fieber\n\n  1. Abstrich\n\n**Therapie:** Ruhe',
    ],
    [
      'an item that may continue an indented list',
      '**Symptome:**\n  - Fieber\n\n- Husten\n\n**Therapie:** Ruhe',
    ],
    [
      'a paragraph below a list that follows a fact',
      '**Symptome:**\nTyp 1:\n\n- a\n\nTyp 2:\n\n- b\n\n**Therapie:** c',
    ],
    [
      'a line across the page that looks like a list item',
      '**Ursache:** a\n\n* * *\n\n**Therapie:** b',
    ],
    [
      'an indented paragraph that continues a list',
      '**Ursache:** Pilze\n\n**Therapie:**\n- Salbe\n\n  Immer gut abtrocknen.',
    ],
    [
      'a second paragraph below a label on its own line',
      '**Symptome:**\nTyp 1:\n- a\n\nTyp 2:\n- b\n\n**Therapie:** c',
    ],
    [
      'a link that is defined below a paragraph',
      '**Quelle:** siehe [Leitlinie]\n\n**Stand:** 2024\n\nMehr online.\n\n[Leitlinie]: https://example.com',
    ],
    [
      'a label inside a code block',
      '**A-Teil:** x\n\nBeispiel:\n\n```\n**B-Teil:** y\n```',
    ],
    [
      'text directly above the first label',
      'Wichtig!\n**A-Teil:** x\n**B-Teil:** y',
    ],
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
    [
      'the same on two lines',
      '**Probe:** Serum\n**Wert:**\n[Na+\nim Serum]: 140',
    ],
    ['repeated labels', '**Ursache:** a\n**Ursache:** b'],
    ['a single label', '**Definition:** nur eine'],
    ['no labels', 'Nur Text'],
    ['an empty answer', ''],
  ])('keeps the original Markdown: %s', (_reason, answer) => {
    expect(layoutAnswer(answer)).toEqual([{ kind: 'text', text: answer }]);
  });
});
