import { useTranslation } from 'react-i18next';

import { useLoadedFresh } from '../../hooks/useLoadedFresh';
import { trpc } from '../../utils/trpc';
import { PictureEditor, type PictureEditorProps } from './PictureEditor';

type PictureSectionProps = Omit<
  PictureEditorProps,
  'place' | 'view' | 'pauseReason'
> & { chapterId: string };

/** The picture of a Chapter with an accepted lesson. */
export const PictureSection = ({
  chapterId,
  ...props
}: PictureSectionProps) => {
  const { t } = useTranslation();
  const query = trpc.explorer.getPicture.useQuery(
    { chapterId },
    {
      refetchInterval: ({ state }) =>
        state.data?.proposal?.state === 'waiting' ? 3_000 : false,
    },
  );
  const isLoaded = useLoadedFresh([query]);
  if (!isLoaded || !query.data) return null;

  return (
    <section
      aria-labelledby="lesson-picture"
      className="mt-7 rounded-xl border border-border bg-surface p-5 sm:p-6"
    >
      <h2 id="lesson-picture" tabIndex={-1} className="mb-4 text-lg">
        {t('pictureEdit.title')}
      </h2>
      <PictureEditor
        place={{ chapterId, questionId: null }}
        view={query.data}
        pauseReason={query.data.pauseReason}
        {...props}
      />
    </section>
  );
};
