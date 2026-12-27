import { ArrowRight, Check, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useState } from 'react';

import type { Question } from '@athena/api';
import { cardTitle } from '@athena/domain/explorer';

import { trpc } from '../../utils/trpc';
import { Button } from '../buttons/Button';
import { ExplorerAnswer } from './ExplorerAnswer';

interface ExplorerRecallProps {
  lectureId: string;
  questions: Question[];
  /** Title of the next Chapter, if there is one. */
  nextTitle?: string;
  onNext: () => void;
  onRead: () => void;
  /** All answered Questions have been recalled. */
  onFinished: () => void;
}

/**
 * Self-check: recall the answer, compare it with the card, say how it went.
 * "Practise again" annotates the Question, which brings its Chapter first in
 * training. "Got it" changes nothing: a flag may be there for another reason.
 */
export const ExplorerRecall = ({
  lectureId,
  questions,
  nextTitle,
  onNext,
  onRead,
  onFinished,
}: ExplorerRecallProps) => {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [isRevealed, setIsRevealed] = useState(false);
  const [flaggedCount, setFlaggedCount] = useState(0);
  const utils = trpc.useUtils();

  const answered = questions.filter((question) => question.answer.trim());
  const question: Question | undefined = answered[index];

  const advance = () => {
    setIsRevealed(false);
    setIndex(index + 1);
    if (index + 1 === answered.length) onFinished();
  };

  const annotate = trpc.questions.updateQuestion.useMutation({
    onSuccess: () => {
      void utils.questions.getAnnotatedChapterIdsByLecture.invalidate({
        lectureId,
      });
      setFlaggedCount(flaggedCount + 1);
      advance();
    },
  });

  const nextButton = nextTitle !== undefined && (
    <Button size="lg" onClick={onNext} className="flex items-center gap-2">
      <span className="line-clamp-1 text-left">
        {t('explorer.nextChapter', { title: nextTitle })}
      </span>
      <ArrowRight size={18} className="shrink-0" />
    </Button>
  );

  if (answered.length === 0) {
    return (
      <>
        <h2 className="explorer-heading">{t('explorer.nothingToRecall')}</h2>
        <p className="explorer-lead">{t('explorer.nothingToRecallHint')}</p>
        <div className="mt-7 flex flex-wrap gap-3">{nextButton}</div>
      </>
    );
  }

  if (!question) {
    return (
      <div role="status">
        <h2 className="explorer-heading">
          {flaggedCount > 0
            ? t('explorer.flagged', {
                count: flaggedCount,
                total: answered.length,
              })
            : t('explorer.allKnown')}
        </h2>
        <p className="explorer-lead">
          {flaggedCount > 0
            ? t('explorer.flaggedHint')
            : t('explorer.allKnownHint')}
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          {nextButton}
          <Button
            variant="ghost"
            size="lg"
            onClick={() => {
              setIndex(0);
              setFlaggedCount(0);
            }}
            className="flex items-center gap-2"
          >
            <RotateCcw size={17} />
            {t('explorer.recallAgain')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <p className="mb-2 text-sm font-semibold text-ink-soft">
        {t('lectureTrain.questionProgress', {
          current: index + 1,
          total: answered.length,
        })}
      </p>
      <h2 className="explorer-heading">{cardTitle(question.question)}</h2>
      {isRevealed ? (
        <>
          <ExplorerAnswer answer={question.answer} />
          {annotate.isError && (
            <p role="alert" className="mt-4 text-sm font-medium text-error">
              {t('explorer.flagFailed')}
            </p>
          )}
          <div className="mt-7 flex flex-wrap gap-3">
            <Button
              size="lg"
              onClick={advance}
              disabled={annotate.isPending}
              className="flex items-center gap-2"
            >
              <Check size={18} />
              {t('explorer.known')}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              onClick={() =>
                annotate.mutate({ id: question.id, isAnnotated: true })
              }
              disabled={annotate.isPending}
              className="flex items-center gap-2"
            >
              <RotateCcw size={17} />
              {t('lectureTrain.reviewAgain')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="explorer-lead">{t('explorer.recallHint')}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button size="lg" onClick={() => setIsRevealed(true)}>
              {t('explorer.reveal')}
            </Button>
            <Button variant="ghost" size="lg" onClick={onRead}>
              {t('explorer.readAgain')}
            </Button>
          </div>
        </>
      )}
    </>
  );
};
