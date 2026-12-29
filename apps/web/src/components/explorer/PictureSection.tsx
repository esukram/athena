import { ImagePlus, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useLoadedFresh } from '../../hooks/useLoadedFresh';
import { revealMessage } from '../../utils/revealMessage';
import { trpc } from '../../utils/trpc';
import { Button } from '../buttons/Button';
import { PictureForm } from './PictureForm';

interface PictureSectionProps {
  lectureId: string;
  chapterId: string;
  /** There are corrections that have not been saved. */
  isDirty: boolean;
  /** An action of this section starts. */
  onStart: () => void;
  /** The picture of the Chapter was accepted. */
  onAccepted: () => void;
  onDirtyChange: (isDirty: boolean) => void;
}

/** The picture of a Chapter with an accepted lesson: ask, follow, check. */
export const PictureSection = ({
  lectureId,
  chapterId,
  isDirty,
  onStart,
  onAccepted,
  onDirtyChange,
}: PictureSectionProps) => {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const query = trpc.explorer.getPicture.useQuery(
    { chapterId },
    {
      refetchInterval: ({ state }) =>
        state.data?.proposal?.state === 'waiting' ? 3_000 : false,
    },
  );
  const isLoaded = useLoadedFresh([query]);
  const onSuccess = () =>
    Promise.all([
      utils.explorer.getPicture.invalidate({ chapterId }),
      utils.explorer.getReviewList.invalidate({ lectureId }),
      // The picture may be shown in other Chapters, too.
      utils.explorer.getLesson.invalidate(),
    ]);
  const request = trpc.explorer.requestPicture.useMutation({ onSuccess });
  const discard = trpc.explorer.discardPicture.useMutation({ onSuccess });
  const remove = trpc.explorer.removePicture.useMutation({ onSuccess });
  const save = trpc.explorer.savePicture.useMutation({
    onSuccess: async () => {
      await onSuccess();
      onAccepted();
    },
  });
  const mutations = [request, discard, remove, save];
  const isBusy = mutations.some((mutation) => mutation.isPending);

  if (!isLoaded || !query.data) return null;
  const { current, proposal, pauseReason, usedInChapters } = query.data;

  // The actions share one message. Starting one removes it, so that it appears
  // anew if this one fails, too.
  const start = (action: () => void) => {
    onStart();
    mutations.forEach((mutation) => mutation.reset());
    action();
  };
  const unlessUnsaved = (action: () => void) => () => {
    if (!isDirty || confirm(t('lessonEdit.confirmDiscard'))) start(action);
  };
  const requestButton = (label: string, isNewWanted: boolean) => (
    <Button
      variant="secondary"
      size="lg"
      disabled={isBusy}
      onClick={unlessUnsaved(() => request.mutate({ chapterId, isNewWanted }))}
      className="flex items-center gap-2"
    >
      <ImagePlus size={17} />
      {label}
    </Button>
  );
  const discardButton = (label: string) => (
    <Button
      variant="ghost"
      size="lg"
      disabled={isBusy}
      onClick={unlessUnsaved(() => discard.mutate({ chapterId }))}
    >
      {label}
    </Button>
  );
  // A proposal counts the others; the current picture counts this one, too.
  const others = proposal ? usedInChapters : usedInChapters - 1;
  const sharedHint = others > 0 && (
    <p className="mb-4 text-sm font-medium text-accent-soft-ink">
      {t('pictureEdit.shared', { count: others })}
    </p>
  );

  return (
    <section
      aria-labelledby="lesson-picture"
      className="mt-7 rounded-xl border border-border bg-surface p-5 sm:p-6"
    >
      <h2 id="lesson-picture" className="mb-4 text-lg">
        {t('pictureEdit.title')}
      </h2>
      {mutations.some((mutation) => mutation.isError) && (
        <p
          ref={revealMessage}
          role="alert"
          className="mb-4 text-sm font-medium text-error"
        >
          {t('lessonEdit.saveFailed')}
        </p>
      )}

      {proposal?.state === 'waiting' && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="flex items-center gap-2 text-sm">
            {!pauseReason && <Loader2 size={16} className="animate-spin" />}
            {t(`pictureEdit.waiting.${pauseReason ?? 'working'}`)}
          </p>
          {discardButton(t('common.cancel'))}
        </div>
      )}
      {proposal?.state === 'failed' && (
        <>
          <p role="alert" className="mb-4 text-sm font-medium text-error">
            {t(`pictureEdit.failed.${proposal.error ?? 'failed'}`)}
          </p>
          <div className="flex flex-wrap gap-3">
            {requestButton(t('common.retry'), proposal.isNewWanted)}
            {discardButton(t('pictureEdit.without'))}
          </div>
        </>
      )}
      {proposal?.state === 'ready' && proposal.picture && (
        <>
          <p className="mb-4 max-w-2xl text-sm text-ink-soft">
            {t('pictureEdit.proposal')}
          </p>
          {sharedHint}
          <PictureForm
            key={proposal.picture.id}
            picture={proposal.picture}
            saveLabel={t('pictureEdit.accept')}
            isBusy={isBusy}
            onDirtyChange={onDirtyChange}
            onSave={(changes) =>
              start(() =>
                save.mutate({
                  chapterId,
                  illustrationId: proposal.picture!.id,
                  ...changes,
                }),
              )
            }
          >
            {requestButton(t('pictureEdit.another'), true)}
            {discardButton(t('lessonDraft.discard'))}
          </PictureForm>
        </>
      )}

      {!proposal && current && (
        <>
          {sharedHint}
          <PictureForm
            key={current.id}
            picture={current}
            saveLabel={t('common.save')}
            isBusy={isBusy}
            onDirtyChange={onDirtyChange}
            onSave={(changes) =>
              start(() =>
                save.mutate({
                  chapterId,
                  illustrationId: current.id,
                  ...changes,
                }),
              )
            }
          >
            {requestButton(t('pictureEdit.another'), true)}
            <Button
              variant="ghost"
              size="lg"
              disabled={isBusy}
              onClick={unlessUnsaved(() => remove.mutate({ chapterId }))}
            >
              {t('pictureEdit.remove')}
            </Button>
          </PictureForm>
        </>
      )}
      {!proposal && !current && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {requestButton(t('pictureEdit.request'), false)}
          <p className="text-sm text-ink-soft">
            {t('pictureEdit.requestHint')}
          </p>
        </div>
      )}
    </section>
  );
};
