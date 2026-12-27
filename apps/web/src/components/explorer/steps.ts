export const EXPLORER_STEPS = ['discover', 'read', 'recall'] as const;
export type ExplorerStep = (typeof EXPLORER_STEPS)[number];

/** The step named in the URL; anything unknown starts the Chapter. */
export const parseStep = (value: string | null): ExplorerStep =>
  EXPLORER_STEPS.find((step) => step === value) ?? 'discover';
