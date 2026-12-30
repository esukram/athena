import { ArrowDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { Question } from '@athena/api';
import type { PlacePictureView } from '@athena/domain/explorer';

import { useLoadedFresh } from '../../hooks/useLoadedFresh';
import { centerBelowHeader } from '../../utils/scrollBelowHeader';
import { trpc } from '../../utils/trpc';
import { Button } from '../buttons/Button';

interface PicturesToReviewProps {
  chapterId: string;
  questions: Question[];
  /** Only then does the page show the picture of the Chapter. */
  hasLesson: boolean;
}

/** Done or failed, like in the review list of the Lecture. */
const isToReview = (view: PlacePictureView | undefined) =>
  !!view?.proposal &&
  view.proposal.state !== 'waiting' &&
  view.proposal.error !== 'unsuitable';

/** Leads to the pictures that await the author, far below the text. */
export const PicturesToReview = ({
  chapterId,
  questions,
  hasLesson,
}: PicturesToReviewProps) => {
  const { t } = useTranslation();
  // The sections below keep both up to date.
  const pictureQuery = trpc.explorer.getPicture.useQuery({ chapterId });
  const questionQuery = trpc.explorer.getQuestionPictures.useQuery({
    chapterId,
  });
  const isLoaded = useLoadedFresh([pictureQuery, questionQuery]);
  if (!isLoaded) return null;

  const headingIds = [
    ...(hasLesson && isToReview(pictureQuery.data) ? ['lesson-picture'] : []),
    ...questions
      .filter(({ id }) => isToReview(questionQuery.data?.pictures[id]))
      .map(({ id }) => `picture-of-${id}`),
  ];
  if (headingIds.length === 0) return null;

  return (
    <Button
      variant="secondary"
      onClick={() => {
        const heading = document.getElementById(headingIds[0]);
        if (!heading) return;
        centerBelowHeader(heading);
        heading.focus({ preventScroll: true });
      }}
      className="mt-4 flex items-center gap-2"
    >
      <ArrowDown size={16} />
      {t('lessonEdit.picturesToReview', { count: headingIds.length })}
    </Button>
  );
};
