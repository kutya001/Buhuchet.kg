'use client';

import {
  PAY_LINE_GROUPS,
  payGroupSum,
  type Translate,
  type Tyiyn,
  type UiTextKey,
} from '@buhuchet/domain';
import type { PayRowView } from '@buhuchet/shared';
import { MiniTable, PHONE_QUERY, useMediaQuery } from '@buhuchet/ui';
import type { KeyboardEvent, ReactNode } from 'react';
import { useT } from '../../l10n/provider';
import { fmt } from './parts';

/*
 * «Подробнее» в документе начисления (доработки 02.01.2027, С1; прототип v229 mgmt-doc.js `maWideG`,
 * `maWideTb`): всё, что показывает «Как посчитано», столбцами по группам. Виды начислений и редкие
 * столбцы — только если в документе они есть. На телефоне — те же суммы карточкой, без прочерков.
 */

interface WideColumn {
  key: string;
  label: string;
  /** Полная подпись: на телефоне группы над столбцом нет. */
  full: string;
  sum: (r: PayRowView) => Tyiyn;
  /** Итог группы: жирный, ноль показывается числом. */
  total?: boolean;
}
export interface WideGroup {
  key: string;
  label: string;
  columns: WideColumn[];
}

export function wideGroups(
  rows: readonly PayRowView[],
  interns: boolean,
  t: Translate,
): WideGroup[] {
  const column = (
    key: string,
    label: UiTextKey,
    sum: WideColumn['sum'],
    o: { full?: UiTextKey; total?: true } = {},
  ): WideColumn => ({
    key,
    label: t(label),
    full: t(o.full ?? label),
    sum,
    ...(o.total ? { total: true } : {}),
  });
  /** Столбец, которого без сумм в документе нет. */
  const rare = (c: WideColumn) => (rows.some((r) => c.sum(r) !== 0) ? [c] : []);
  const total = true as const;
  return [
    {
      key: 'gross',
      label: t('pay.c.gross'),
      columns: [
        ...PAY_LINE_GROUPS.flatMap((k) =>
          rare(
            column(
              k,
              interns && k === 'salary' ? 'pay.line.intern' : (`pay.wk.${k}` as UiTextKey),
              (r) => payGroupSum(r.lines, k),
            ),
          ),
        ),
        column('gross', 'pay.wide.all', (r) => r.gross, { full: 'pay.wide.all_gross', total }),
      ],
    },
    ...(interns
      ? []
      : [
          {
            key: 'held',
            label: t('pay.c.held'),
            columns: [
              column('soc', 'pay.how.soc', (r) => r.soc),
              column('tax', 'pay.how.tax', (r) => r.tax),
              column('held', 'pay.wide.all', (r) => r.soc + r.tax, {
                full: 'pay.wide.all_held',
                total,
              }),
            ],
          },
        ]),
    {
      key: 'net',
      label: t('pay.wide.to_get'),
      columns: [column('net', 'pay.c.net', (r) => r.net, { total })],
    },
    {
      key: 'paid',
      label: t('pay.c.given'),
      columns: [
        // `advance` сервера — вместе с удержанным лишним: здесь это отдельные столбцы.
        column('adv', 'pay.out.adv', (r) => r.advance - r.withheld),
        column('pay', 'pay.out.pay', (r) => r.paid - (r.advance - r.withheld)),
        ...rare(column('over', 'pay.wide.over', (r) => r.withheld)),
        column('left', 'pay.wide.left', (r) => r.left, { total }),
      ],
    },
    {
      key: 'cost',
      label: t('pay.c.cost'),
      columns: [
        ...(interns ? [] : [column('firm', 'pay.c.firm', (r) => r.firm)]),
        ...rare(column('top', 'pay.wide.top', (r) => r.top, { full: 'pay.wide.top_full' })),
        column('cost', 'pay.wide.cost', (r) => r.cost, { full: 'pay.wide.cost_full', total }),
      ],
    },
  ];
}

const shown = (c: WideColumn, sum: Tyiyn) => (sum || c.total ? fmt(sum) : '—');

export function WideRows({
  label,
  rows,
  interns,
  name,
  edit,
  onOpen,
}: {
  label: string;
  rows: readonly PayRowView[];
  interns: boolean;
  name: (r: PayRowView) => ReactNode;
  /** Карандаш строки; нет права или документ утверждён — нет столбца. */
  edit?: (r: PayRowView) => ReactNode;
  onOpen: (personId: string) => void;
}) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  const groups = wideGroups(rows, interns, t);
  const columns = groups.flatMap((g) => g.columns.map((c, i) => ({ ...c, first: i === 0 })));
  const all = (c: WideColumn) => rows.reduce((a, r) => a + c.sum(r), 0);
  if (phone) {
    const blank = (sum: (c: WideColumn) => Tyiyn) =>
      columns.filter((c) => !c.total && !sum(c)).map((c) => c.key);
    const cells = (sum: (c: WideColumn) => Tyiyn) =>
      Object.fromEntries(
        columns.map((c) => [
          c.key,
          c.total ? <b key={c.key}>{shown(c, sum(c))}</b> : shown(c, sum(c)),
        ]),
      );
    return (
      <MiniTable
        label={label}
        empty=""
        columns={[
          { key: 'name', label: t('pay.c.who') },
          ...columns.map((c) => ({ key: c.key, label: c.full, numeric: true })),
          ...(edit ? [{ key: 'edit', label: '', actions: true }] : []),
        ]}
        rows={[
          ...rows.map((r) => ({
            key: r.personId,
            cells: { name: name(r), ...cells((c) => c.sum(r)), edit: edit?.(r) },
            blank: blank((c) => c.sum(r)),
          })),
          {
            key: 'total',
            total: true,
            cells: { name: t('pay.w.total'), ...cells(all) },
            blank: blank(all),
          },
        ]}
        onOpen={onOpen}
      />
    );
  }
  const line = (c: { first: boolean }) => (c.first ? 'border-l border-l-line' : '');
  const stay = 'sticky left-0 z-[1] min-w-[140px] bg-raised px-2 text-left';
  const sums = (sum: (c: WideColumn) => Tyiyn) =>
    columns.map((c) => (
      <td
        key={c.key}
        data-wide={c.key}
        className={`px-[5px] py-[7px] text-right ${line(c)} ${c.total ? 'font-bold' : ''}`}
      >
        {shown(c, sum(c))}
      </td>
    ));
  return (
    <div className="overflow-x-auto">
      <table
        aria-label={label}
        data-pay-wide=""
        className="w-full border-separate border-spacing-0 text-[13px] tabular-nums [&_td]:border-b [&_td]:border-b-line [&_tr:last-child>td]:border-b-0"
      >
        <thead className="text-[11.5px] font-[650] text-faint [&_th]:font-[650]">
          <tr>
            <th scope="col" rowSpan={2} className={`${stay} border-b border-b-line py-1.5`}>
              {t('pay.c.who')}
            </th>
            {groups.map((g) => (
              <th
                key={g.key}
                scope="colgroup"
                colSpan={g.columns.length}
                className="border-l border-l-line px-[5px] py-1.5 text-center"
              >
                {g.label}
              </th>
            ))}
            {edit ? <td rowSpan={2} className="border-b border-b-line" /> : null}
          </tr>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                aria-label={c.full}
                className={`min-w-[58px] border-b border-b-line px-[5px] py-1.5 text-right align-bottom ${line(c)}`}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.personId}
              data-mini-row={r.personId}
              tabIndex={0}
              className="cursor-pointer hover:bg-row-hover focus-visible:bg-row-hover focus-visible:outline-none"
              onClick={() => onOpen(r.personId)}
              onKeyDown={(e: KeyboardEvent<HTMLTableRowElement>) => {
                if (e.key !== 'Enter' || e.target !== e.currentTarget) return;
                e.preventDefault();
                onOpen(r.personId);
              }}
            >
              <td className={`${stay} py-[7px]`}>{name(r)}</td>
              {sums((c) => c.sum(r))}
              {edit ? <td className="w-10 px-1 text-center">{edit(r)}</td> : null}
            </tr>
          ))}
          <tr data-mini-total="" className="font-bold">
            <td className={`${stay} py-[7px]`}>{t('pay.w.total')}</td>
            {sums(all)}
            {edit ? <td /> : null}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
