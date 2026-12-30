import { ImagePlus, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type {
  PauseReason,
  PicturePlace,
  PlacePictureView,
} from '@athena/domain/explorer';

import { useRefreshPictures } from '../../hooks/useRefreshPictures';
import { revealMessage } from '../../utils/revealMessage';
import { trpc } from '../../utils/trpc';
import { Button } from '../buttons/Button';
import { PictureForm } from './PictureForm';

export interface PictureEditorProps {
  lectureId: string;
  place: PicturePlace;
  view: PlacePictureView;
  pauseReason: PauseReason | null;
  /** There are corrections that have not been saved. */
  isDirty: boolean;
  /** An action starts. */
  onStart: () => void;
  /** The picture was accepted, or its corrections were saved. */
  onAccepted: () => void;
  onDirtyChange: (isDirty: boolean) => void;
}

/** The picture of one place: ask, follow, check. */
export const PictureEditor = ({
  lectureId,
  place,
  view,
  pauseReason,
  isDirty,
  onStart,
  onAccepted,
  onDirtyChange,
}: PictureEditorProps) => {
  const { t } = useTranslation();
  const refresh = useRefreshPictures(lectureId);
  const request = trpc.explorer.requestPicture.useMutation({
    onSuccess: refresh,
  });
  const discard = trpc.explorer.discardPicture.useMutation({
    onSuccess: refresh,
  });
  const remove = trpc.explorer.removePicture.useMutation({
    onSuccess: refresh,
  });
  const save = trpc.explorer.savePicture.useMutation({
    onSuccess: async () => {
      await refresh();
      onAccepted();
    },
  });
  const mutations = [request, discard, remove, save];
  const isBusy = mutations.some((mutation) => mutation.isPending);

  const { current, proposal, placeCount } = view;
  // The daily limit does not hold up those whose cost is confirmed.
  const pause =
    proposal?.isBulk && pauseReason === 'daily-limit' ? null : pauseReason;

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
      onClick={unlessUnsaved(() => request.mutate({ ...place, isNewWanted }))}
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
      onClick={unlessUnsaved(() => discard.mutate(place))}
    >
      {label}
    </Button>
  );
  // A proposal counts the others; the current picture counts this one, too.
  const others = proposal ? placeCount : placeCount - 1;
  const sharedHint = others > 0 && (
    <p className="mb-4 text-sm font-medium text-accent-soft-ink">
      {t('pictureEdit.shared', { count: others })}
    </p>
  );

  return (
    <>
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
            {!pause && <Loader2 size={16} className="animate-spin" />}
            {t(`pictureEdit.waiting.${pause ?? 'working'}`)}
          </p>
          {discardButton(t('common.cancel'))}
        </div>
      )}
      {proposal?.state === 'failed' && (
        <>
          <p
            role={proposal.error === 'unsuitable' ? undefined : 'alert'}
            className={`mb-4 text-sm font-medium ${proposal.error === 'unsuitable' ? 'text-ink-soft' : 'text-error'}`}
          >
            {t(`pictureEdit.failed.${proposal.error ?? 'failed'}`)}
          </p>
          <div className="flex flex-wrap gap-3">
            {requestButton(
              t(
                proposal.error === 'unsuitable'
                  ? 'pictureEdit.request'
                  : 'common.retry',
              ),
              proposal.isNewWanted,
            )}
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
                  ...place,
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
                  ...place,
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
              onClick={unlessUnsaved(() => remove.mutate(place))}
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
    </>
  );
};
