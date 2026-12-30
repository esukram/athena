import { useTranslation } from 'react-i18next';

import { useId } from 'react';

import { PICTURE_COST_USD } from '@athena/domain/explorer';

import { Modal } from '../Modal';
import { Button } from '../buttons/Button';

interface ConfirmCostsModalProps {
  /** How many pictures are missing. */
  count: number;
  onConfirm: () => void;
  onCancel: () => void;
}

/** What it takes to make all missing pictures, before it is paid for. */
export const ConfirmCostsModal = ({
  count,
  onConfirm,
  onCancel,
}: ConfirmCostsModalProps) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const usd = (amount: number) =>
    new Intl.NumberFormat(i18n.language, {
      style: 'currency',
      currency: 'USD',
    }).format(amount);

  const facts = [
    ['pictures', String(count)],
    ['each', usd(PICTURE_COST_USD)],
    ['total', usd(count * PICTURE_COST_USD)],
    ['time', t('confirmCosts.minutes', { count })],
  ] as const;

  return (
    <Modal aria-labelledby={titleId} onCancel={onCancel} className="max-w-md">
      <div className="overflow-y-auto p-6">
        <h2 id={titleId} className="text-xl">
          {t('confirmCosts.title')}
        </h2>
        <dl className="mt-4 divide-y divide-border">
          {facts.map(([key, value]) => (
            <div
              key={key}
              className={`flex justify-between gap-4 py-2 ${key === 'total' ? 'font-bold' : ''}`}
            >
              <dt>{t(`confirmCosts.${key}`)}</dt>
              <dd className="shrink-0">{value}</dd>
            </div>
          ))}
        </dl>
        <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-ink-soft">
          <li>{t('confirmCosts.noLimit')}</li>
          <li>{t('confirmCosts.skipped')}</li>
          <li>{t('confirmCosts.review')}</li>
        </ul>
      </div>
      <div className="flex flex-wrap justify-end gap-3 border-t border-border p-6">
        <Button variant="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button onClick={onConfirm}>{t('confirmCosts.confirm')}</Button>
      </div>
    </Modal>
  );
};
