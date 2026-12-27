export interface Fact {
  label: string;
  /** Markdown, exactly as the author wrote it. */
  text: string;
}

export type AnswerLayout =
  { kind: 'markdown'; text: string } | { kind: 'facts'; facts: Fact[] };

// The colon is required: "**Abduktion** und ..." is a sentence, not a label.
const LABEL = /^\*\*([^*:]{2,40})(?::\*\*|\*\*:)(.*)$/;

// Standing alone, a text can turn into other Markdown: "> 140 mm Hg" into a
// quote without its sign, "[Na+]: 140" into nothing. So only plain beginnings.
const PLAIN_START = /^(?!\d{1,9}[.)])[\p{L}\p{N}("„]/u;

/**
 * Lays out an answer without changing a word of it. Answers written as
 * "**Label:** text" lines become a list of facts. This is exam content, so
 * whenever it is not certain which label a line belongs to, the answer stays
 * the Markdown the author wrote.
 */
export function layoutAnswer(answer: string): AnswerLayout {
  const plain: AnswerLayout = { kind: 'markdown', text: answer };
  const facts: Fact[] = [];
  let afterBlank = false;

  for (const line of answer.split('\n')) {
    const isBlank = !line.trim();
    const [, label, rest] = LABEL.exec(line) ?? [];
    const last = facts.at(-1);
    if (label !== undefined) {
      const text = rest.trimStart();
      if (text && !PLAIN_START.test(text)) return plain;
      facts.push({ label: label.trim(), text });
    } else if (last) {
      // After a blank line, a filled fact is complete. What follows may belong
      // to the whole answer.
      if (afterBlank && !isBlank && last.text.trim()) return plain;
      // Directly below its label this is text; alone, a link definition.
      if (last.text === '' && line.trimStart().startsWith('[')) return plain;
      last.text += `\n${line}`;
    } else if (!isBlank) {
      return plain;
    }
    afterBlank = isBlank;
  }

  const hasUniqueLabels =
    new Set(facts.map((fact) => fact.label)).size === facts.length;
  return facts.length >= 2 && hasUniqueLabels
    ? { kind: 'facts', facts }
    : plain;
}
