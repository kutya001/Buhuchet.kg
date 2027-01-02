'use client';

import { sumOf, type YearMonth } from '@buhuchet/domain';
import { Box, buttonClass, Note } from '@buhuchet/ui';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { tabHref } from '../../shell/modules';
import { KindLabel, type MoneyDir } from '../icons';
import { BAR_IN, BAR_OUT, monthName, monthTitle, whole } from '../look';

/** Формула карточками: было + пришло − ушло = стало (прототип `maFx`). */
export interface FormulaPart {
  id: string;
  label: string;
  value: number;
  sign?: '+' | '−' | '=';
  tone?: 'ok' | 'bad';
  sub?: string;
}
export function Formula({ parts }: { parts: readonly FormulaPart[] }) {
  const t = useT();
  const n = parts.length;
  return (
    <div
      data-formula=""
      className="flex items-stretch gap-2.5 max-md:grid max-md:grid-cols-2 max-md:gap-2"
    >
      {parts.map((p, i) => [
        p.sign ? (
          <i
            key={`${p.id}-s`}
            aria-hidden="true"
            className="self-center text-[20px] text-muted not-italic max-md:hidden"
          >
            {p.sign}
          </i>
        ) : null,
        <div
          key={p.id}
          data-formula-part={p.id}
          className={`flex min-w-0 flex-1 flex-col gap-[3px] rounded-xl border border-line bg-raised px-3.5 py-2.5 max-md:px-3 max-md:py-[9px] ${n % 2 && i === n - 1 ? 'max-md:col-span-2' : ''}`}
        >
          <span className="text-[12.5px] font-semibold text-muted">{p.label}</span>
          <b
            className={`text-[21px] font-bold whitespace-nowrap tabular-nums max-md:text-[18px] ${p.tone === 'bad' ? 'text-danger' : p.tone === 'ok' ? 'text-ok' : ''}`}
          >
            {whole(p.value)}{' '}
            <small className="text-[12px] font-medium text-muted">{t('mar.unit')}</small>
          </b>
          {p.sub ? <span className="text-[12px] text-muted">{p.sub}</span> : null}
        </div>,
      ])}
    </div>
  );
}

export interface ShareRow {
  key: string;
  /** Значок вида денег (Х4). */
  icon: string;
  name: string;
  sum: number;
}
/** «Название — полоса — сумма — доля», самые большие сверху (прототип `maLn`). */
export function Shares({
  rows,
  dir,
  onOpen,
}: {
  rows: readonly ShareRow[];
  dir: 'in' | 'out';
  onOpen: (row: ShareRow) => void;
}) {
  const t = useT();
  const shown = rows.filter((x) => x.sum).sort((a, b) => b.sum - a.sum);
  if (!shown.length) return <span className="text-[13px] text-faint">{t('mar.rep.nothing')}</span>;
  const total = sumOf(shown, (x) => Math.max(0, x.sum));
  const max = Math.max(1, ...shown.map((x) => x.sum));
  const share = (v: number) => {
    const k = Math.round((v / total) * 100);
    return `${k < 1 ? '<1' : k} %`;
  };
  return (
    <div data-shares={dir} className="flex flex-col">
      {shown.map((x) => (
        <button
          key={x.key}
          type="button"
          data-share={x.key}
          className="grid cursor-pointer grid-cols-[minmax(0,1.3fr)_minmax(40px,1fr)_88px_40px] items-center gap-2.5 rounded-md border-0 bg-transparent px-1 py-1.5 text-left text-[13.5px] text-ink hover:bg-row-hover max-md:min-h-10 max-md:grid-cols-[minmax(0,1fr)_auto_36px]"
          onClick={() => onOpen(x)}
        >
          <KindLabel icon={x.icon} dir={dir === 'in' ? 1 : -1} wrap>
            {x.name}
          </KindLabel>
          <span className="block h-2 overflow-hidden rounded bg-pane-alt max-md:col-span-full max-md:row-start-2">
            <i
              className={`block h-full rounded ${dir === 'in' ? BAR_IN : BAR_OUT}`}
              style={{ width: `${Math.max(0, (x.sum / max) * 100)}%` }}
            />
          </span>
          <b className="text-right tabular-nums">{whole(x.sum)}</b>
          <small className="text-right text-muted">{total && x.sum > 0 ? share(x.sum) : ''}</small>
        </button>
      ))}
    </div>
  );
}

export interface MonthLine {
  key: string;
  name: string;
  /** Значок вида денег; у итоговых строк его нет. */
  icon?: string;
  dir?: MoneyDir;
  values: readonly number[];
  /** Итоговая строка: «Доходы», «Прибыль» — видна и в «Только итоги». */
  total?: boolean;
  /** Остатки по месяцам не складываются. */
  noSum?: boolean;
  onPick?: (index: number) => void;
}
/** «Показать по статьям» держится, пока открыта программа (прототип `S.maRepFull`). */
let fullShown = false;

/** «По месяцам»: сначала только итоги, статьи — по кнопке (прототип `maTbMon`, `maRepTbl`). */
export function MonthTable({
  months,
  lines,
  title,
  fullLabel,
  sums = true,
}: {
  months: readonly YearMonth[];
  lines: readonly MonthLine[];
  /** Заголовок вместо «По месяцам» и подпись кнопки вместо «Показать по статьям» — у «Баланса». */
  title?: string;
  fullLabel?: string;
  /** Столбец «Всего»: остатки «Баланса» не складываются. */
  sums?: boolean;
}) {
  const t = useT();
  const [full, setFull] = useState(fullShown);
  const cell = (v: number) => (v ? whole(v) : '—');
  const many = sums && months.length > 1;
  const num = 'px-2 py-[7px] text-right whitespace-nowrap tabular-nums';
  return (
    <div data-month-table="">
      <Box
        title={title ?? t('mar.rep.by_month')}
        actions={
          <button
            type="button"
            data-month-full=""
            className={buttonClass('default', 'sm')}
            onClick={() => {
              fullShown = !full;
              setFull(!full);
            }}
          >
            {full ? t('mar.rep.totals_only') : (fullLabel ?? t('mar.rep.by_lines'))}
          </button>
        }
      >
        <div
          className="overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label={title ?? t('mar.rep.by_month')}
        >
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-pane-alt text-[12px] text-muted">
                <th aria-label={t('mar.state.line')} className="px-2 py-1.5" />
                {months.map((m) => (
                  <th key={m} scope="col" className={num}>
                    {monthName(m)}
                  </th>
                ))}
                {many ? (
                  <th scope="col" className={num}>
                    {t('mar.rep.total')}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {lines
                .filter((r) => full || r.total)
                .map((r) => (
                  <tr
                    key={r.key}
                    data-month-line={r.key}
                    className={`border-t border-line ${r.total ? 'bg-pane-alt font-semibold' : ''}`}
                  >
                    <th
                      scope="row"
                      className="min-w-[170px] px-2 py-[7px] text-left font-[inherit]"
                    >
                      {r.icon ? (
                        <KindLabel icon={r.icon} dir={r.dir ?? 0} wrap>
                          {r.name}
                        </KindLabel>
                      ) : (
                        r.name
                      )}
                    </th>
                    {r.values.map((v, i) => (
                      <td
                        key={months[i]}
                        className={`${num} ${v < 0 && r.total ? 'text-danger' : v ? '' : 'text-faint'}`}
                      >
                        {r.onPick && v ? (
                          <button
                            type="button"
                            className="cursor-pointer border-0 bg-transparent p-0 text-link tabular-nums hover:underline"
                            onClick={() => r.onPick?.(i)}
                          >
                            {cell(v)}
                          </button>
                        ) : (
                          cell(v)
                        )}
                      </td>
                    ))}
                    {many ? (
                      <td className={`${num} font-semibold`}>
                        {r.noSum ? '' : cell(sumOf(r.values, (v) => v))}
                      </td>
                    ) : null}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Box>
    </div>
  );
}

/** Строка итога: слева название, справа сумма (прототип `maTotal`). */
export function TotalLine({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-3.5 py-[5px] ${strong ? 'mt-0.5 border-t border-line-strong pt-2 text-[15px] font-[650]' : 'border-b border-line last:border-b-0'}`}
    >
      <span>{label}</span>
      <b className="whitespace-nowrap tabular-nums">{value}</b>
    </div>
  );
}

/** «Ноябрь 2026: зарплата не утверждена…» с «Открыть зарплату» (прототип `maNoPayNote`). */
export function NoPayNote({
  months,
  text,
}: {
  months: readonly YearMonth[];
  text: 'mar.rep.no_pay_prof' | 'mar.rep.no_pay_cp' | 'mar.rep.no_pay_bal';
}) {
  const t = useT();
  const router = useRouter();
  const { access } = useShell();
  if (!months.length) return null;
  return (
    <Note tone="warn" center>
      <span data-no-pay="" className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1">
          {t(text, { months: months.map(monthTitle).join(', ') })}
        </span>
        {access.can('payView') ? (
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            onClick={() => router.push(tabHref('ma', 'pay'))}
          >
            {t('mar.rep.open_pay')}
          </button>
        ) : null}
      </span>
    </Note>
  );
}

export function TwoColumns({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="grid grid-cols-2 items-start gap-3.5 max-md:grid-cols-1">
      <div className="flex min-w-0 flex-col gap-3.5">{left}</div>
      <div className="flex min-w-0 flex-col gap-3.5">{right}</div>
    </div>
  );
}
