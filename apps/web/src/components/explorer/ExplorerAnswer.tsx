import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';

import { useMemo } from 'react';

import { type Fact, layoutAnswer } from '@athena/domain/explorer';

const Text = ({ children }: { children: string }) => (
  <div className="prose dark:prose-invert max-w-none prose-p:my-2 prose-ul:my-2 prose-li:my-1">
    <ReactMarkdown>{children}</ReactMarkdown>
  </div>
);

const Facts = ({ facts }: { facts: Fact[] }) => (
  <dl className="divide-y divide-border-soft">
    {facts.map((fact) => (
      <div
        key={fact.label}
        className="grid gap-x-4 py-2 sm:grid-cols-[10.5rem_1fr]"
      >
        <dt className="pt-2 font-bold wrap-break-word text-accent-soft-ink hyphens-auto">
          {fact.label}
        </dt>
        <dd className="min-w-0">
          <Text>{fact.text}</Text>
        </dd>
      </div>
    ))}
  </dl>
);

/** One Question's stored answer: with lists of facts if it is written so. */
export const ExplorerAnswer = ({ answer }: { answer: string }) => {
  const { t } = useTranslation();
  const sections = useMemo(() => layoutAnswer(answer), [answer]);

  if (!answer.trim()) {
    return (
      <p className="mt-5 text-ink-soft italic">
        {t('lectureTrain.noAnswerYet')}
      </p>
    );
  }
  return (
    <div className="mt-5 divide-y divide-border-soft rounded-xl border border-border bg-surface px-5 sm:px-6">
      {sections.map((section, index) =>
        section.kind === 'facts' ? (
          // Sections never reorder, and only their index is sure to be unique.
          // eslint-disable-next-line @eslint-react/no-array-index-key
          <Facts key={index} facts={section.facts} />
        ) : (
          // eslint-disable-next-line @eslint-react/no-array-index-key
          <div key={index} className="py-3">
            <Text>{section.text}</Text>
          </div>
        ),
      )}
    </div>
  );
};
