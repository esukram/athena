export interface Fact {
  label: string;
  /** Markdown, exactly as the author wrote it. */
  text: string;
}

/** A list of facts, or Markdown that belongs to no label. */
export type AnswerSection =
  { kind: 'facts'; facts: Fact[] } | { kind: 'text'; text: string };

// The colon is required: "**Abduktion** und ..." is a sentence, not a label.
const LABEL = /^\*\*([^*:]{2,40})(?::\*\*|\*\*:)(.*)$/;

// Standing alone, a text can turn into other Markdown: "> 140 mm Hg" into a
// quote without its sign, "[Na+]: 140" into nothing. So only plain beginnings.
const PLAIN_START = /^(?!\d{1,9}[.)])[\p{L}\p{N}("„]/u;

/**
 * Lays out an answer without changing a word of it. Answers written as
 * "**Label:** text" lines become lists of facts; a paragraph without a label
 * stands on its own between them. This is exam content, so whenever it is not
 * certain which label a line belongs to, the answer stays the Markdown the
 * author wrote.
 */
export function layoutAnswer(answer: string): AnswerSection[] {
  const plain: AnswerSection[] = [{ kind: 'text', text: answer }];
  const sections: AnswerSection[] = [];
  const labels: string[] = [];
  let afterBlank = false;

  for (const line of answer.split('\n')) {
    const isBlank = !line.trim();
    const [, label, rest] = LABEL.exec(line) ?? [];
    const section = sections.at(-1);
    const last = section?.kind === 'facts' ? section.facts.at(-1) : section;
    if (label !== undefined) {
      const text = rest.trimStart();
      if (text && !PLAIN_START.test(text)) return plain;
      const fact = { label: label.trim(), text };
      labels.push(fact.label);
      if (section?.kind === 'facts') section.facts.push(fact);
      else sections.push({ kind: 'facts', facts: [fact] });
    } else if (!last) {
      if (!isBlank) return plain;
    } else if (
      section?.kind === 'facts' &&
      afterBlank &&
      !isBlank &&
      last.text.trim()
    ) {
      // After a blank line, a filled fact is complete. A paragraph can stand
      // alone, but a list may belong to the fact or to the whole answer.
      if (!PLAIN_START.test(line)) return plain;
      sections.push({ kind: 'text', text: line });
    } else {
      // Directly below its label this is text; alone, a link definition.
      if (last.text === '' && line.trimStart().startsWith('[')) return plain;
      last.text += `\n${line}`;
    }
    afterBlank = isBlank;
  }

  const hasUniqueLabels = new Set(labels).size === labels.length;
  return labels.length >= 2 && hasUniqueLabels ? sections : plain;
}
