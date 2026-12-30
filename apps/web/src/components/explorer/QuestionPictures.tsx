import { ImagePlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useRef, useState } from 'react';

import type { Question } from '@athena/api';
import {
  type PauseReason,
  type PlacePictureView,
  cardTitle,
  isPictureMissing,
} from '@athena/domain/explorer';

import { useLoadedFresh } from '../../hooks/useLoadedFresh';
import { useRefreshPictures } from '../../hooks/useRefreshPictures';
import { revealMessage } from '../../utils/revealMessage';
import { trpc } from '../../utils/trpc';
import { Button } from '../buttons/Button';
import { ConfirmCostsModal } from './ConfirmCostsModal';
import { PictureEditor, type PictureEditorProps } from './PictureEditor';

type QuestionPicturesProps = Omit<
  PictureEditorProps,
  'place' | 'view' | 'pauseReason' | 'onStart'
> & {
  chapterId: string;
  questions: Question[];
  /** An action starts. The author goes on at `fallback` if its button goes. */
  onStart: (fallback?: HTMLElement) => void;
};

const stateOf = (
  { current, proposal }: PlacePictureView,
  pause: PauseReason | null,
) => {
  if (proposal?.error === 'unsuitable') return 'unsuitable';
  if (proposal?.state === 'waiting') return pause ?? 'waiting';
  return proposal?.state ?? (current ? 'shown' : 'none');
};

/** The pictures beside the exam content, one per Question. */
export const QuestionPictures = ({
  chapterId,
  questions,
  onStart,
  ...props
}: QuestionPicturesProps) => {
  const { t } = useTranslation();
  const { lectureId, isDirty } = props;
  // One at a time: a Chapter can have dozens of Questions.
  const [openId, setOpenId] = useState<string | null>(null);
  const buttonsRef = useRef(new Map<string, HTMLButtonElement>());
  const query = trpc.explorer.getQuestionPictures.useQuery(
    { chapterId },
    {
      refetchInterval: ({ state }) =>
        Object.values(state.data?.pictures ?? {}).some(
          ({ proposal }) => proposal?.state === 'waiting',
        )
          ? 3_000
          : false,
    },
  );
  const refresh = useRefreshPictures(lectureId);
  const request = trpc.explorer.requestPicture.useMutation({
    onSuccess: refresh,
  });
  const requestMissing = trpc.explorer.requestMissingPictures.useMutation({
    onSuccess: refresh,
  });
  const requests = [request, requestMissing];
  const isBusy = requests.some((mutation) => mutation.isPending);
  // As shown when the dialog opened: what is confirmed must not grow meanwhile.
  const [toConfirm, setToConfirm] = useState<string[] | null>(null);
  const isLoaded = useLoadedFresh([query]);
  if (!isLoaded || !query.data || questions.length === 0) return null;
  const { pictures, pauseReason } = query.data;
  const missingIds = questions
    .filter(({ id, answer }) => answer.trim() && isPictureMissing(pictures[id]))
    .map(({ id }) => id);
  /** The actions share one message: starting one removes it. */
  const start = (fallback?: HTMLElement) => {
    onStart(fallback);
    requests.forEach((mutation) => mutation.reset());
  };

  const open = (id: string | null) => {
    if (isDirty && !confirm(t('lessonEdit.confirmDiscard'))) return;
    setOpenId(id);
  };

  return (
    <section
      aria-labelledby="question-pictures"
      className="mt-7 rounded-xl border border-border bg-surface p-5 sm:p-6"
    >
      <h2 id="question-pictures" className="mb-2 text-lg">
        {t('questionPictures.title')}
      </h2>
      <p className="mb-4 max-w-2xl text-sm text-ink-soft">
        {t('questionPictures.hint')}
      </p>
      {missingIds.length > 0 && (
        <Button
          variant="secondary"
          disabled={isBusy}
          onClick={() => setToConfirm(missingIds)}
          className="mb-4 flex items-center gap-2"
        >
          <ImagePlus size={17} />
          {t('questionPictures.createMissing', { count: missingIds.length })}
        </Button>
      )}
      {toConfirm && (
        <ConfirmCostsModal
          count={toConfirm.length}
          onCancel={() => setToConfirm(null)}
          onConfirm={() => {
            setToConfirm(null);
            start(buttonsRef.current.get(toConfirm[0]));
            requestMissing.mutate({ chapterId, questionIds: toConfirm });
          }}
        />
      )}
      {requests.some((mutation) => mutation.isError) && (
        <p
          ref={revealMessage}
          role="alert"
          className="mb-4 text-sm font-medium text-error"
        >
          {t('lessonEdit.saveFailed')}
        </p>
      )}
      <ul className="divide-y divide-border">
        {questions.map(({ id, question }) => {
          const view = pictures[id];
          // The daily limit does not hold up those whose cost is confirmed.
          const pause =
            pauseReason === 'daily-limit' && view?.proposal?.isBulk
              ? null
              : pauseReason;
          const state = view ? stateOf(view, pause) : 'none';
          const isOpen = view !== undefined && id === openId;
          return (
            <li key={id} className="py-3">
              <div className="flex items-center gap-4">
                <div className="min-w-0 flex-1">
                  <h3
                    id={`picture-of-${id}`}
                    tabIndex={-1}
                    className="text-base wrap-break-word"
                  >
                    {cardTitle(question)}
                  </h3>
                  {state !== 'none' && (
                    <p
                      id={`picture-state-${id}`}
                      className={`text-sm font-semibold ${
                        state === 'failed'
                          ? 'text-error'
                          : state === 'ready'
                            ? 'text-accent-soft-ink'
                            : 'text-ink-soft'
                      }`}
                    >
                      {t(`questionPictures.state.${state}`)}
                    </p>
                  )}
                </div>
                {/* One button for all states, so that it keeps the focus. */}
                <Button
                  ref={(button) => {
                    if (button) buttonsRef.current.set(id, button);
                    else buttonsRef.current.delete(id);
                  }}
                  size="sm"
                  className="shrink-0 scroll-mt-below-app-header"
                  variant={state === 'none' ? 'secondary' : 'ghost'}
                  disabled={isBusy}
                  aria-expanded={view && isOpen}
                  aria-describedby={`picture-of-${id} picture-state-${id}`}
                  onClick={() => {
                    if (view) return open(isOpen ? null : id);
                    start();
                    request.mutate({
                      chapterId,
                      questionId: id,
                      isNewWanted: false,
                    });
                  }}
                >
                  {t(
                    !view
                      ? 'pictureEdit.request'
                      : isOpen
                        ? 'questionPictures.close'
                        : 'questionPictures.open',
                  )}
                </Button>
              </div>
              {isOpen && (
                <div className="mt-4">
                  <PictureEditor
                    place={{ chapterId, questionId: id }}
                    view={view}
                    pauseReason={pause}
                    {...props}
                    onStart={() => onStart(buttonsRef.current.get(id))}
                    onAccepted={() => {
                      setOpenId(null);
                      props.onAccepted();
                    }}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
