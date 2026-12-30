import { ArrowRight, Check, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useState } from 'react';

import type { Question } from '@athena/api';
import { cardTitle } from '@athena/domain/explorer';

import { trpc } from '../../utils/trpc';
import { Button } from '../buttons/Button';
import { ExplorerAnswer } from './ExplorerAnswer';
import type { RecallProgress } from './steps';

interface ExplorerRecallProps {
  lectureId: string;
  chapterId: string;
  /** The answered Questions of the Chapter. */
  questions: Question[];
  /** The one to recall. None if there are no answered Questions. */
  question: Question | undefined;
  progress?: RecallProgress;
  /** Goes to a Question, by default the first, with what was achieved so far. */
  onProgress: (
    questionId: string | undefined,
    progress?: RecallProgress,
  ) => void;
  /** Title of the next Chapter, if there is one. */
  nextTitle?: string;
  onNext: () => void;
  onRead: () => void;
  /** All answered Questions have been recalled. */
  onFinished: () => void;
}

/**
 * Self-check: recall the answer, compare it with the card, say how it went.
 * "Practise again" annotates the Question, which puts it into the Review of
 * training. "Got it" changes nothing: a flag may be there for another reason.
 */
export const ExplorerRecall = ({
  lectureId,
  chapterId,
  questions,
  question,
  progress: { flaggedCount, isFinished } = {
    flaggedCount: 0,
    isFinished: false,
  },
  onProgress,
  nextTitle,
  onNext,
  onRead,
  onFinished,
}: ExplorerRecallProps) => {
  const { t } = useTranslation();
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const isRevealed = question !== undefined && question.id === revealedId;
  const index = question ? questions.indexOf(question) : 0;
  const utils = trpc.useUtils();

  // `FlagSaveFailedToast` reports a failure, also after the step is left.
  const annotate = trpc.questions.updateQuestion.useMutation({
    onSuccess: () => {
      void utils.questions.getAnnotatedQuestionsByLecture.invalidate({
        lectureId,
      });
      void utils.questions.getQuestions.invalidate({ chapterId });
    },
  });

  const advance = (newFlaggedCount: number) => {
    const next: Question | undefined = questions[index + 1];
    setRevealedId(null);
    onProgress(next?.id, { flaggedCount: newFlaggedCount, isFinished: !next });
    if (!next) onFinished();
  };

  const nextButton = nextTitle !== undefined && (
    <Button size="lg" onClick={onNext} className="flex items-center gap-2">
      <span className="line-clamp-1 text-left">
        {t('explorer.nextChapter', { title: nextTitle })}
      </span>
      <ArrowRight size={18} className="shrink-0" />
    </Button>
  );

  if (questions.length === 0) {
    return (
      <>
        <h2 className="explorer-heading">{t('explorer.nothingToRecall')}</h2>
        <p className="explorer-lead">{t('explorer.nothingToRecallHint')}</p>
        <div className="mt-7 flex flex-wrap gap-3">{nextButton}</div>
      </>
    );
  }

  if (isFinished || !question) {
    return (
      <div role="status">
        <h2 className="explorer-heading">
          {flaggedCount > 0
            ? t('explorer.flagged', {
                count: flaggedCount,
                total: questions.length,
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
            onClick={() => onProgress(undefined)}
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
          total: questions.length,
        })}
      </p>
      <h2 className="explorer-heading">{cardTitle(question.question)}</h2>
      {isRevealed ? (
        <>
          <ExplorerAnswer answer={question.answer} />
          {annotate.isPaused && (
            <p role="status" className="mt-4 text-sm font-medium text-error">
              {t('lectureTrain.savesWhenOnline')}
            </p>
          )}
          <div className="mt-7 flex flex-wrap gap-3">
            <Button
              size="lg"
              onClick={() => advance(flaggedCount)}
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
                annotate.mutate(
                  { id: question.id, isAnnotated: true },
                  // Not called once the learner has left the step.
                  { onSuccess: () => advance(flaggedCount + 1) },
                )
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
            <Button size="lg" onClick={() => setRevealedId(question.id)}>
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
