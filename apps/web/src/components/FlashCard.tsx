import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';

import type { ReactNode } from 'react';

export interface FlashCardProps {
  /** The id of the text on the side that is up. */
  textId?: string;
  question: string;
  answer: string | null;
  association?: string | null;
  flipped: boolean;
  onFlip: (event: React.MouseEvent) => void;
  flipping: boolean;
  onFlipEnd: () => void;
  voice?: ReactNode;
  annotateButton?: ReactNode;
}

export const FlashCard = ({
  textId,
  question,
  answer,
  association,
  flipped,
  onFlip,
  flipping,
  onFlipEnd,
  voice,
  annotateButton,
}: FlashCardProps) => {
  const { t } = useTranslation();

  const stopPropagation = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  return (
    <div className="flip-scene">
      <div
        className={'flip-card ' + (flipping ? 'flipping' : '')}
        onClick={onFlip}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) onFlipEnd();
        }}
      >
        {/* During the turn the browser needs both faces, but only the new
            side can receive focus or name the training pane. */}
        {(!flipped || flipping) && (
          <div className="flip-face" inert={flipped}>
            <div className="flex justify-between items-center mb-5 gap-4">
              <div className="flex items-center gap-2 min-w-0">
                {association && (
                  <span className="inline-flex items-center rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-soft-ink">
                    {association}
                  </span>
                )}
                {annotateButton && (
                  <span onClick={stopPropagation}>{annotateButton}</span>
                )}
                {!flipped && voice && (
                  <span onClick={stopPropagation}>{voice}</span>
                )}
              </div>
              <span className="text-xs font-bold uppercase tracking-[0.14em] text-ink-faint shrink-0">
                {t('lectureTrain.sideQuestion')}
              </span>
            </div>
            <div
              id={flipped ? undefined : textId}
              className="flex-1 flex items-center justify-center text-center text-2xl md:text-3xl font-medium leading-tight wrap-anywhere text-ink hyphens-auto"
            >
              {question}
            </div>
            <div className="mt-5 flex items-center justify-center gap-2 text-sm text-ink-faint">
              <kbd className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 text-[11px] font-semibold text-ink-soft">
                Space
              </kbd>
              {t('lectureTrain.tapToReveal')}
            </div>
          </div>
        )}
        {(flipped || flipping) && (
          <div className="flip-face" inert={!flipped}>
            <div className="flex justify-between items-center mb-5 gap-4">
              <span className="inline-flex items-center rounded-full bg-surface-2 px-3 py-1 text-xs font-semibold text-ink-soft truncate max-w-[70%]">
                {question}
              </span>
              <span className="text-xs font-bold uppercase tracking-[0.14em] text-ink-faint shrink-0">
                {t('lectureTrain.sideAnswer')}
              </span>
            </div>
            <div
              id={flipped ? textId : undefined}
              className="flex-1 overflow-y-auto prose prose-lg dark:prose-invert max-w-none wrap-anywhere hyphens-auto"
            >
              {answer ? (
                <ReactMarkdown>{answer}</ReactMarkdown>
              ) : (
                <p className="italic text-ink-faint">
                  {t('lectureTrain.noAnswerYet')}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
