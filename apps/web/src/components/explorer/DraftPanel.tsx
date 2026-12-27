import { Check, Loader2, Sparkles, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { DraftView, PauseReason } from '@athena/domain/explorer';

import { Button } from '../buttons/Button';

interface DraftPanelProps {
  draft: DraftView | null;
  pauseReason: PauseReason | null;
  /** False without an answer on any card. */
  canRequest: boolean;
  isBusy: boolean;
  onRequest: () => void;
  onDiscard: () => void;
}

/** The AI draft of a lesson: ask for one, follow it, check its sources. */
export const DraftPanel = ({
  draft,
  pauseReason,
  canRequest,
  isBusy,
  onRequest,
  onDiscard,
}: DraftPanelProps) => {
  const { t } = useTranslation();

  const request = (label: string) => (
    <Button
      variant="secondary"
      onClick={onRequest}
      disabled={isBusy || !canRequest}
      className="flex items-center gap-2"
    >
      <Sparkles size={16} />
      {label}
    </Button>
  );
  const discard = (label: string) => (
    <Button variant="ghost" onClick={onDiscard} disabled={isBusy}>
      {label}
    </Button>
  );

  if (!draft) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {request(t('lessonDraft.request'))}
        <p className="text-sm text-ink-soft">
          {t(canRequest ? 'lessonDraft.requestHint' : 'lessonDraft.noAnswers')}
        </p>
      </div>
    );
  }

  return (
    <section
      aria-label={t('lessonDraft.title')}
      className="rounded-lg bg-surface-2 px-4 py-4"
    >
      {draft.state === 'waiting' && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="flex items-center gap-2 text-sm">
            {!pauseReason && <Loader2 size={16} className="animate-spin" />}
            {t(`lessonDraft.waiting.${pauseReason ?? 'working'}`)}
          </p>
          {discard(t('common.cancel'))}
        </div>
      )}

      {draft.state === 'scheduled' && (
        <>
          <p className="text-sm">
            {t(canRequest ? 'lessonDraft.scheduled' : 'lessonDraft.noAnswers')}
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {request(t('lessonDraft.now'))}
            {discard(t('common.cancel'))}
          </div>
        </>
      )}

      {draft.state === 'failed' && (
        <>
          <p role="alert" className="text-sm font-medium text-error">
            {t(`lessonDraft.failed.${draft.error ?? 'failed'}`)}
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {request(t('common.retry'))}
            {discard(t('lessonDraft.discard'))}
          </div>
        </>
      )}

      {draft.state === 'ready' && draft.text && (
        <>
          <h2 className="flex items-center gap-2 text-base">
            <Sparkles size={16} className="text-accent" />
            {t('lessonDraft.title')}
          </h2>
          {draft.isStale && (
            <p className="mt-2 text-sm font-medium text-error">
              {t('lessonDraft.stale')}
            </p>
          )}
          <ul className="mt-2 divide-y divide-border">
            {draft.text.sentences.map((sentence) => (
              <li key={sentence.text} className="py-2.5">
                <p className="text-sm">{sentence.text}</p>
                {sentence.quote && (
                  <p className="mt-1 flex gap-1.5 text-sm text-ink-soft">
                    <Check size={15} className="mt-0.5 shrink-0 text-success" />
                    {t('lessonDraft.quoteFound', { quote: sentence.quote })}
                  </p>
                )}
                {sentence.quote === null && (
                  <p className="mt-1 flex gap-1.5 text-sm font-medium text-error">
                    <TriangleAlert size={15} className="mt-0.5 shrink-0" />
                    {t('lessonDraft.quoteMissing')}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-3">
            {request(t('lessonDraft.again'))}
            {discard(t('lessonDraft.discard'))}
          </div>
        </>
      )}
    </section>
  );
};
