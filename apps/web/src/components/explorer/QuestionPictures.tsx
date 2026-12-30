import { useTranslation } from 'react-i18next';

import { useRef, useState } from 'react';

import type { Question } from '@athena/api';
import { type PlacePictureView, cardTitle } from '@athena/domain/explorer';

import { useLoadedFresh } from '../../hooks/useLoadedFresh';
import { useRefreshPictures } from '../../hooks/useRefreshPictures';
import { revealMessage } from '../../utils/revealMessage';
import { trpc } from '../../utils/trpc';
import { Button } from '../buttons/Button';
import { PictureEditor, type PictureEditorProps } from './PictureEditor';

type QuestionPicturesProps = Omit<
  PictureEditorProps,
  'place' | 'view' | 'pauseReason' | 'onAccepted'
> & {
  chapterId: string;
  questions: Question[];
  /** A picture was accepted; `next` is where the author goes on. */
  onAccepted: (next: HTMLElement | null) => void;
};

const stateOf = ({ current, proposal }: PlacePictureView) =>
  proposal?.state ?? (current ? 'shown' : 'none');

/** The pictures beside the exam content, one per Question. */
export const QuestionPictures = ({
  chapterId,
  questions,
  onAccepted,
  ...props
}: QuestionPicturesProps) => {
  const { t } = useTranslation();
  const { lectureId, isDirty, onStart } = props;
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
  const isLoaded = useLoadedFresh([query]);
  if (!isLoaded || !query.data || questions.length === 0) return null;
  const { pictures, pauseReason } = query.data;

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
      {request.isError && (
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
          const state = view ? stateOf(view) : 'none';
          const isOpen = view !== undefined && id === openId;
          return (
            <li key={id} className="py-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <h3
                  id={`picture-of-${id}`}
                  className="min-w-0 flex-1 basis-48 text-base wrap-break-word"
                >
                  {cardTitle(question)}
                </h3>
                {state !== 'none' && (
                  <span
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
                  </span>
                )}
                {/* One button for all states, so that it keeps the focus. */}
                <Button
                  ref={(button) => {
                    if (button) buttonsRef.current.set(id, button);
                    else buttonsRef.current.delete(id);
                  }}
                  size="sm"
                  variant={state === 'none' ? 'secondary' : 'ghost'}
                  disabled={request.isPending}
                  aria-expanded={view && isOpen}
                  aria-describedby={`picture-of-${id} picture-state-${id}`}
                  onClick={() => {
                    if (view) return open(isOpen ? null : id);
                    onStart();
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
                    pauseReason={pauseReason}
                    {...props}
                    onAccepted={() => {
                      setOpenId(null);
                      onAccepted(buttonsRef.current.get(id) ?? null);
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
