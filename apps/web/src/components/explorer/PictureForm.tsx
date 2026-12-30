import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';

import type { PictureLabel, PictureView } from '@athena/domain/explorer';

import { newClientKey } from '../../utils/clientKey';
import { hasModifierKey } from '../../utils/hasModifierKey';
import { pictureUrl } from '../../utils/pictureUrl';
import { Button } from '../buttons/Button';
import { IconButton } from '../buttons/IconButton';

const MAX_LABELS = 8;
const STEP: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const clamp = (value: number) => Math.min(100, Math.max(0, value));
/** The texts are trimmed like on the server, so that a saved picture is equal. */
const changesOf = ({ alt, labels }: Pick<PictureView, 'alt' | 'labels'>) => ({
  alt: alt.trim(),
  labels: labels.map(({ x, y, name, text }) => ({
    x,
    y,
    name: name.trim(),
    text: text.trim(),
  })),
});

const isEqual = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

const withKeys = (labels: readonly PictureLabel[]) =>
  labels.map((label) => ({ ...label, key: newClientKey() }));

interface PictureFormProps {
  picture: PictureView;
  saveLabel: string;
  isBusy: boolean;
  onDirtyChange: (isDirty: boolean) => void;
  onSave: (changes: { alt: string; labels: PictureLabel[] }) => void;
  /** Further actions, next to Save. */
  children?: React.ReactNode;
}

/**
 * Description and labels of a picture. A label is moved by dragging its number,
 * or with the arrow keys. Key it by the picture.
 */
export const PictureForm = ({
  picture,
  saveLabel,
  isBusy,
  onDirtyChange,
  onSave,
  children,
}: PictureFormProps) => {
  const { t } = useTranslation();
  const altId = useId();
  const imageRef = useRef<HTMLImageElement>(null);
  /** By pointer: how far from the center of its label it went down. */
  const gripsRef = useRef(new Map<number, { x: number; y: number }>());
  const [alt, setAlt] = useState(picture.alt);
  const [labels, setLabels] = useState(() => withKeys(picture.labels));
  const changes = changesOf({ alt, labels });
  const saved = changesOf(picture);
  const isDirty = !isEqual(changes, saved);
  // The same picture can be corrected in another place, also on this page. What
  // the author has not changed here follows.
  const [base, setBase] = useState(saved);
  if (!isEqual(saved, base)) {
    setBase(saved);
    if (changes.alt === base.alt) setAlt(picture.alt);
    if (isEqual(changes.labels, base.labels)) {
      setLabels(withKeys(picture.labels));
    }
  }
  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);
  const canSave =
    alt.trim() !== '' && labels.every((label) => label.name.trim() !== '');

  const change = (key: string, changes: Partial<PictureLabel>) =>
    setLabels((all) =>
      all.map((label) =>
        label.key === key ? { ...label, ...changes } : label,
      ),
    );

  /** Position of the pointer on the picture, in percent. */
  const positionOf = (event: PointerEvent) => {
    const box = imageRef.current!.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) / box.width) * 100,
      y: ((event.clientY - box.top) / box.height) * 100,
    };
  };
  const grab =
    (label: PictureLabel) => (event: PointerEvent<HTMLButtonElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      const { x, y } = positionOf(event);
      gripsRef.current.set(event.pointerId, { x: x - label.x, y: y - label.y });
    };
  const drag = (key: string) => (event: PointerEvent<HTMLButtonElement>) => {
    const grip = gripsRef.current.get(event.pointerId);
    if (!grip || !event.currentTarget.hasPointerCapture(event.pointerId)) {
      return;
    }
    const { x, y } = positionOf(event);
    change(key, { x: clamp(x - grip.x), y: clamp(y - grip.y) });
  };
  const nudge =
    (label: PictureLabel & { key: string }) =>
    (event: KeyboardEvent<HTMLButtonElement>) => {
      if (hasModifierKey(event.nativeEvent)) return;
      const step = STEP[event.key];
      if (!step) return;
      event.preventDefault();
      change(label.key, {
        x: clamp(label.x + step[0]),
        y: clamp(label.y + step[1]),
      });
    };

  const field =
    'w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-ink';

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave || isBusy) return;
        onSave(changes);
      }}
    >
      <div className="grid items-start gap-6 lg:grid-cols-[1.25fr_1fr]">
        {/* Both backgrounds, because learners see the picture on either. */}
        <div className="relative aspect-3/2 overflow-hidden rounded-lg border border-border bg-linear-to-r from-[#fbf9fd] from-50% to-[#1b1820] to-50%">
          <img
            ref={imageRef}
            src={pictureUrl(picture.id)}
            alt={alt}
            draggable={false}
            className="absolute inset-0 size-full object-contain"
          />
          {labels.map((label, index) => (
            <button
              key={label.key}
              type="button"
              aria-label={t('pictureEdit.moveLabel', {
                number: index + 1,
                name: label.name,
              })}
              onPointerDown={grab(label)}
              onPointerMove={drag(label.key)}
              onKeyDown={nudge(label)}
              style={{ left: `${label.x}%`, top: `${label.y}%` }}
              className="absolute grid size-8 -translate-1/2 cursor-grab touch-none place-items-center rounded-full border-2 border-white bg-accent text-sm font-bold text-accent-ink shadow-md active:cursor-grabbing"
            >
              {index + 1}
            </button>
          ))}
        </div>

        <div className="space-y-4">
          <div>
            <label
              htmlFor={altId}
              className="mb-1.5 block text-sm font-semibold"
            >
              {t('pictureEdit.alt')}
            </label>
            <textarea
              id={altId}
              value={alt}
              rows={2}
              maxLength={300}
              onChange={(e) => setAlt(e.target.value)}
              className={field}
            />
          </div>
          <fieldset>
            <legend className="text-sm font-semibold">
              {t('pictureEdit.labels')}
            </legend>
            <p className="mb-2 text-sm text-ink-soft">
              {t('pictureEdit.labelsHint')}
            </p>
            <ol className="space-y-3">
              {labels.map((label, index) => (
                <li key={label.key} className="flex items-start gap-2">
                  <span className="mt-1.5 grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-bold text-accent-soft-ink">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <input
                      value={label.name}
                      maxLength={40}
                      aria-label={t('pictureEdit.labelName', {
                        number: index + 1,
                      })}
                      placeholder={t('pictureEdit.name')}
                      onChange={(e) =>
                        change(label.key, { name: e.target.value })
                      }
                      className={field}
                    />
                    <textarea
                      value={label.text}
                      rows={2}
                      maxLength={300}
                      aria-label={t('pictureEdit.labelText', {
                        number: index + 1,
                      })}
                      placeholder={t('pictureEdit.text')}
                      onChange={(e) =>
                        change(label.key, { text: e.target.value })
                      }
                      className={field}
                    />
                  </div>
                  <IconButton
                    icon={Trash2}
                    variant="danger"
                    aria-label={t('pictureEdit.removeLabel', {
                      number: index + 1,
                    })}
                    onClick={() =>
                      setLabels(labels.filter(({ key }) => key !== label.key))
                    }
                  />
                </li>
              ))}
            </ol>
            {labels.length < MAX_LABELS && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  setLabels([
                    ...labels,
                    { key: newClientKey(), x: 50, y: 50, name: '', text: '' },
                  ])
                }
                className="mt-3 flex items-center gap-1.5"
              >
                <Plus size={15} />
                {t('pictureEdit.addLabel')}
              </Button>
            )}
          </fieldset>
        </div>
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button type="submit" size="lg" disabled={!canSave || isBusy}>
          {saveLabel}
        </Button>
        {children}
      </div>
    </form>
  );
};
