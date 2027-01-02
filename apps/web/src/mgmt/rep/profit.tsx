'use client';

import { sumOf } from '@buhuchet/domain';
import { Box } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../l10n/provider';
import { QueryGate, som } from '../look';
import { periodQuery, profitQuery, type Period } from './data';
import type { ShowEntries } from './index';
import {
  Formula,
  MonthTable,
  NoPayNote,
  Shares,
  TotalLine,
  TwoColumns,
  type MonthLine,
} from './parts';

/** Суммы выбранных месяцев: колонки ответа — месяцы года. */
export const pickSum =
  (months: readonly string[], period: Period) =>
  (values: readonly number[]): number =>
    sumOf(
      values.filter((_, i) => period.months.includes(months[i]!)),
      (v) => v,
    );

/** «Прибыль» (прототип `maRepProf`): сколько заработала фирма и почему это не равно деньгам. */
export function ProfitReport({
  period,
  title,
  onEntries,
}: {
  period: Period;
  title: string;
  onEntries: ShowEntries;
}) {
  const t = useT();
  const query = useQuery(profitQuery(period.year));
  return (
    <QueryGate query={query}>
      {(data) => {
        const pick = pickSum(data.months, period);
        const [inc, exp, net, cash] = [
          pick(data.inc),
          pick(data.exp),
          pick(data.net),
          pick(data.cash),
        ];
        const open = (side: 'in' | 'out', key: string, name: string, month?: string) =>
          onEntries(
            {
              report: 'profit',
              side,
              key,
              ...(month ? { year: month.slice(0, 4), month: month.slice(5) } : periodQuery(period)),
            },
            name,
          );
        const rows = (lines: typeof data.income) =>
          lines.map((x) => ({ key: x.key, icon: x.icon, name: x.name, sum: pick(x.values) }));
        const lines = (side: 'in' | 'out', from: typeof data.income) =>
          from.map((x): MonthLine => ({
            key: `${side}:${x.key}`,
            icon: x.icon,
            dir: side === 'in' ? 1 : -1,
            name: x.name,
            values: x.values,
            onPick: (i: number) => open(side, x.key, x.name, data.months[i]),
          }));
        return (
          <>
            <NoPayNote
              months={data.noPay.filter((m) => period.months.includes(m))}
              text="mar.rep.no_pay_prof"
            />
            <Formula
              parts={[
                { id: 'income', label: t('mar.rep.income'), value: inc },
                { id: 'expenses', label: t('mar.rep.expenses'), value: exp, sign: '−' },
                {
                  id: 'profit',
                  label: t('mar.rep.profit'),
                  value: net,
                  sign: '=',
                  tone: net < 0 ? 'bad' : 'ok',
                  sub:
                    inc > 0
                      ? t('mar.rep.percent', { percent: Math.round((net / inc) * 100) })
                      : undefined,
                },
              ]}
            />
            <TwoColumns
              left={
                <>
                  <Box title={t('mar.rep.from_income')}>
                    <Shares
                      dir="in"
                      rows={rows(data.income)}
                      onOpen={(x) => open('in', x.key, x.name)}
                    />
                  </Box>
                  <Box title={t('mar.rep.gap')}>
                    <div data-profit-gap="">
                      <TotalLine
                        label={t('mar.rep.profit')}
                        value={t('mar.som', { amount: som(net) })}
                      />
                      {data.gap.map((g) => {
                        const v = pick(g.values);
                        return v ? (
                          <TotalLine
                            key={g.reason}
                            label={t(`mar.rep.gap.${g.reason}`)}
                            value={t('mar.som', { amount: `${v > 0 ? '+' : ''}${som(v)}` })}
                          />
                        ) : null;
                      })}
                      <TotalLine
                        strong
                        label={t(cash < 0 ? 'mar.rep.cash_less' : 'mar.rep.cash_more')}
                        value={t('mar.som', { amount: som(Math.abs(cash)) })}
                      />
                    </div>
                  </Box>
                </>
              }
              right={
                <Box title={t('mar.rep.to_expenses')}>
                  <Shares
                    dir="out"
                    rows={rows(data.expenses)}
                    onOpen={(x) => open('out', x.key, x.name)}
                  />
                </Box>
              }
            />
            <MonthTable
              months={data.months}
              lines={[
                ...lines('in', data.income),
                { key: 'inc', name: t('mar.rep.income'), values: data.inc, total: true },
                ...lines('out', data.expenses),
                { key: 'exp', name: t('mar.rep.expenses'), values: data.exp, total: true },
                { key: 'net', name: t('mar.rep.profit'), values: data.net, total: true },
              ]}
            />
            <span className="sr-only">{title}</span>
          </>
        );
      }}
    </QueryGate>
  );
}
