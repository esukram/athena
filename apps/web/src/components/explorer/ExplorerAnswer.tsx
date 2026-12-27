import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';

import { useMemo } from 'react';

import { layoutAnswer } from '@athena/domain/explorer';

const PANEL = 'mt-5 rounded-xl border border-border bg-surface px-5 sm:px-6';

const Text = ({ children }: { children: string }) => (
  <div className="prose dark:prose-invert max-w-none prose-p:my-2 prose-ul:my-2 prose-li:my-1">
    <ReactMarkdown>{children}</ReactMarkdown>
  </div>
);

/** One Question's stored answer: a list of facts if it is written as one. */
export const ExplorerAnswer = ({ answer }: { answer: string }) => {
  const { t } = useTranslation();
  const layout = useMemo(() => layoutAnswer(answer), [answer]);

  if (!answer.trim()) {
    return (
      <p className="mt-5 text-ink-soft italic">
        {t('lectureTrain.noAnswerYet')}
      </p>
    );
  }
  if (layout.kind === 'markdown') {
    return (
      <div className={`${PANEL} py-3`}>
        <Text>{layout.text}</Text>
      </div>
    );
  }
  return (
    <dl className={`${PANEL} divide-y divide-border-soft`}>
      {layout.facts.map((fact) => (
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
};
