export interface Fact {
  label: string;
  /** Markdown, exactly as the author wrote it. */
  text: string;
}

/**
 * A list of facts, or Markdown that belongs to no label. A `list` may belong to
 * the fact above it or to the whole answer, so nothing should separate the two.
 */
export type AnswerSection =
  { kind: 'facts'; facts: Fact[] } | { kind: 'text' | 'list'; text: string };

// The colon is required: "**Abduktion** und ..." is a sentence, not a label.
const LABEL = /^\*\*([^*:]{2,40})(?::\*\*|\*\*:)(.*)$/;

// Standing alone, a text can turn into other Markdown: "> 140 mm Hg" into a
// quote without its sign, "[Na+]: 140" into nothing. So only plain beginnings,
// also in bold or italics.
const PLAIN_START = /^[*_]{0,3}(?!\d{1,9}[.)])[\p{L}\p{N}("„]/u;

// "* * *" is a line across the page, not a list item.
const LIST_ITEM = /^\s*(?!(?:[-*][ \t]*){3,}$)(?:[-*+]|\d{1,9}[.)])\s/m;

/** The sign of the last list item that is not indented: "-", "." and so on. */
const lastMarker = (text: string) =>
  text
    .match(/^(?:[-*+]|\d{1,9}[.)])(?=\s)/gm)
    ?.at(-1)
    ?.at(-1);

// Code blocks and link definitions can reach beyond their own section.
const CODE_FENCE_OR_LINK = /^\s*(?:```|~~~)|\]:/;

/**
 * Lays out an answer without changing a word of it. Answers written as
 * "**Label:** text" lines become lists of facts; a paragraph or list without a
 * label stands on its own between them. This is exam content, so whenever it is
 * not certain which label a line belongs to, the answer stays the Markdown the
 * author wrote.
 */
export function layoutAnswer(answer: string): AnswerSection[] {
  const plain: AnswerSection[] = [{ kind: 'text', text: answer }];
  const sections: AnswerSection[] = [];
  const labels: string[] = [];
  let afterBlank = false;

  for (const line of answer.split('\n')) {
    if (CODE_FENCE_OR_LINK.test(line)) return plain;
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
      // Directly below a paragraph, the label is a part of it.
      else if (section && !afterBlank) return plain;
      else sections.push({ kind: 'facts', facts: [fact] });
    } else if (isBlank) {
      if (last) last.text += `\n${line}`;
    } else if (
      !last ||
      (section?.kind === 'facts' && afterBlank && last.text.trim())
    ) {
      if (last && LIST_ITEM.test(line)) {
        const marker = lastMarker(line);
        const markerAbove = lastMarker(last.text);
        const hasList = LIST_ITEM.test(last.text);
        // With indented items it is not certain where one list ends.
        if (hasList && !(marker && markerAbove)) return plain;
        // Blank lines do not end a list, but an item with another marker does.
        if (hasList && marker === markerAbove) {
          last.text += `\n${line}`;
        } else {
          sections.push({ kind: 'list', text: line });
        }
      } else {
        // A paragraph can stand alone, but below a label on its own line it may
        // still belong to that label.
        if (last?.text.startsWith('\n') || !PLAIN_START.test(line))
          return plain;
        sections.push({ kind: 'text', text: line });
      }
    } else if (
      section?.kind === 'list' &&
      afterBlank &&
      !LIST_ITEM.test(line)
    ) {
      // It may belong to the list, to the fact above or to the whole answer.
      return plain;
    } else {
      last.text += `\n${line}`;
    }
    afterBlank = isBlank;
  }

  const hasUniqueLabels = new Set(labels).size === labels.length;
  return labels.length >= 2 && hasUniqueLabels ? sections : plain;
}
