'use client';

import { formatDateRu, formatSomWithUnit, monthLabel } from '@buhuchet/domain';
import type { MgmtTarget } from '@buhuchet/shared';
import { buttonClass, KeyValues, Modal, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../l10n/provider';
import { ListDialog, SumLines } from '../list-dialog';
import { QueryGate } from '../look';
import { loansQuery } from './data';

/** «Уплачено больше, чем начислено»: после исправления ведомости (прототип `maTaxOver`). */
export function TaxOverDialog({
  target: x,
  open,
  onClose,
}: {
  target: Extract<MgmtTarget, { kind: 'taxover' }>;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('mar.debt.tax_over.title')}
      sub={`${t(x.tax === 'soc' ? 'mar.debt.socfund' : 'mar.debt.tax_office')}, ${monthLabel(x.month)}`}
      footer={
        <button type="button" className={buttonClass('cta')} onClick={onClose}>
          {t('mar.close')}
        </button>
      }
    >
      <div data-tax-over="" className="flex flex-col gap-3">
        <KeyValues
          items={[
            {
              id: 'due',
              label: t('mar.debt.tax_over.due'),
              value: formatSomWithUnit(x.sum),
            },
            { id: 'paid', label: t('mar.debt.tax_over.paid'), value: formatSomWithUnit(x.paid) },
            {
              id: 'left',
              label: t('mar.debt.tax_over.left'),
              value: <b>{formatSomWithUnit(x.paid - x.sum)}</b>,
            },
          ]}
        />
        <Note>{t(`mar.debt.tax_over.${x.tax}`)}</Note>
      </div>
    </Modal>
  );
}

/** «Займы»: из чего сложился долг, строка открывает операцию. */
export function LoansDialog({
  open,
  onClose,
  onMove,
}: {
  open: boolean;
  onClose: () => void;
  onMove: (id: string) => void;
}) {
  const t = useT();
  const query = useQuery(loansQuery);
  return (
    <ListDialog open={open} onClose={onClose} title={t('mar.debt.k.loan')}>
      <QueryGate query={query}>
        {(data) => (
          <SumLines
            onOpen={(x) => onMove(x.id)}
            rows={data.items.map((x) => ({
              ...x,
              hint: [x.date ? formatDateRu(x.date) : '', x.hint].filter(Boolean).join(' · '),
            }))}
          />
        )}
      </QueryGate>
    </ListDialog>
  );
}
