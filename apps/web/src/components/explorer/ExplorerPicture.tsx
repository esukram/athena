import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useMemo, useState } from 'react';

import type { PictureView } from '@athena/domain/explorer';

import { pictureUrl } from '../../utils/pictureUrl';
import { placeLabels } from './labelPlacement';

/** The picture of a Chapter; each label opens a sentence about it. */
export const ExplorerPicture = ({ picture }: { picture: PictureView }) => {
  const { t } = useTranslation();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const labels = useMemo(() => placeLabels(picture.labels), [picture.labels]);
  const open = openIndex === null ? undefined : labels[openIndex];

  return (
    <div
      className="@container"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpenIndex(null);
      }}
    >
      <div className="relative aspect-3/2">
        <img
          src={pictureUrl(picture.id)}
          alt={picture.alt}
          className="absolute inset-0 size-full object-contain"
        />
        {labels.map((label, index) => {
          const isOpen = index === openIndex;
          return (
            <button
              key={`${label.name}-${label.x}-${label.y}`}
              type="button"
              aria-expanded={isOpen}
              aria-label={label.name}
              onClick={() => setOpenIndex(isOpen ? null : index)}
              style={{ left: `${label.x}%`, top: `${label.y}%` }}
              className={`group absolute grid size-11 -translate-1/2 place-items-center ${isOpen ? 'z-10' : ''}`}
            >
              <span className="explorer-pin" data-open={isOpen || undefined} />
              {!label.isNameHidden && (
                <span
                  aria-hidden
                  className={`absolute top-1/2 hidden -translate-y-1/2 rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap shadow-sm transition-colors @min-[30rem]:block @min-[40rem]:text-sm ${
                    label.side === 'right' ? 'left-9.5' : 'right-9.5'
                  } ${
                    isOpen
                      ? 'border-transparent bg-accent text-accent-ink'
                      : 'border-border bg-surface text-ink group-hover:border-accent'
                  }`}
                >
                  {label.name}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {/* Keeps its place, so that opening a label does not move the page. */}
      <div aria-live="polite" className="min-h-24 @min-[40rem]:min-h-20">
        {open && (
          <div className="mx-auto mt-2 flex max-w-xl items-start gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-md">
            <div className="min-w-0 flex-1">
              <p className="font-bold">{open.name}</p>
              {open.text && (
                <p className="text-sm text-ink-soft">{open.text}</p>
              )}
            </div>
            <button
              type="button"
              aria-label={t('explorer.closeLabel')}
              onClick={() => setOpenIndex(null)}
              className="grid size-8 shrink-0 place-items-center rounded-md text-ink-soft hover:bg-surface-2 hover:text-ink"
            >
              <X size={17} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
