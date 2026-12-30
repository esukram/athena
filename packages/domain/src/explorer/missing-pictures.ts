import type { PlacePictureView } from './types.js';

/**
 * What painting and labelling one picture costs in USD, measured in December
 * 2026 with the models of the OpenAI adapter. Update it with them.
 */
export const PICTURE_COST_USD = 0.08;

/** No picture is shown, on its way or to be checked, and one would make sense. */
export const isPictureMissing = (view: PlacePictureView | undefined): boolean =>
  !view?.current &&
  (!view?.proposal ||
    (view.proposal.state === 'failed' && view.proposal.error !== 'unsuitable'));
