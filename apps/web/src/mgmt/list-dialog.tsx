'use client';

import { formatDateRu, sumOf } from '@buhuchet/domain';
import type { MgmtTarget } from '@buhuchet/shared';
import { buttonClass, Modal } from '@buhuchet/ui';
import { useT } from '../l10n/provider';
import { RowShell } from './cal/plan-rows';
import type { MgmtOpen } from './cal/windows';
import { som } from './look';

export interface SumLine {
  id: string;
  title: string;
  hint: string;
  sum: number;
  bad?: boolean;
  target: MgmtTarget | null;
}

/** Список записей за любой цифрой: название, пояснение, сумма и «Итого» (прототип `maListDlg`). */
export function SumLines({
  rows,
  win,
  total = true,
}: {
  rows: readonly SumLine[];
  win: MgmtOpen;
  total?: boolean;
}) {
  const t = useT();
  if (!rows.length) return <span className="text-[13px] text-faint">{t('mar.rep.nothing')}</span>;
  return (
    <div data-sum-lines="">
      {rows.map((r) => (
        <RowShell
          key={r.id}
          data-sum-line={r.id}
          label={r.title}
          onOpen={win.canOpen(r.target) ? () => win.open(r.target) : undefined}
        >
          <span className="pointer-events-none relative min-w-0 flex-1">
            <b className="block text-[13.5px]">{r.title}</b>
            {r.hint ? <span className="block text-[12.5px] text-muted">{r.hint}</span> : null}
          </span>
          <b
            className={`pointer-events-none relative flex-none whitespace-nowrap tabular-nums ${r.bad ? 'text-danger' : ''}`}
          >
            {som(r.sum)}
          </b>
        </RowShell>
      ))}
      {total ? (
        <div className="flex justify-between gap-3 border-t border-line-strong px-1 pt-2.5 font-semibold">
          <span>{t('mar.state.total')}</span>
          <b data-sum-total="" className="tabular-nums">
            {som(sumOf(rows, (r) => r.sum))}
          </b>
        </div>
      ) : null}
    </div>
  );
}

export function ListDialog({
  open,
  onClose,
  title,
  sub,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  sub?: string;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      sub={sub}
      footer={
        <button type="button" data-list-done="" className={buttonClass('cta')} onClick={onClose}>
          {t('mar.close')}
        </button>
      }
    >
      {children}
    </Modal>
  );
}

/** «за декабрь 2026 · срок 25.12.2026». */
export const withDate = (hint: string, date: string | null) =>
  [date ? formatDateRu(date) : '', hint].filter(Boolean).join(' · ');
