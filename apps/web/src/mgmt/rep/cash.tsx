'use client';

import { lastDayOf, monthLabel, monthOf, sumOf, type IsoDate } from '@buhuchet/domain';
import { Box, Note, PHONE_QUERY, useMediaQuery } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../l10n/provider';
import { MonthBars } from '../bars';
import { QueryGate, som } from '../look';
import { OpsTable } from '../ops/ops-table';
import { useMoneyWindows } from '../ops/windows';
import { cashQuery, periodQuery, type Period } from './data';
import type { ShowEntries } from './index';
import { Formula, MonthTable, Shares, TwoColumns, type MonthLine } from './parts';
import { pickSum } from './profit';

/** «Движение денег» (прототип `maRepCash`): сколько пришло и ушло на самом деле. */
export function CashReport({
  period,
  onEntries,
  onMonth,
}: {
  period: Period;
  onEntries: ShowEntries;
  onMonth: (p: { year: string; month: string }) => void;
}) {
  const t = useT();
  const query = useQuery(cashQuery(period.year));
  return (
    <QueryGate query={query}>
      {(data) => {
        const pick = pickSum(data.months, period);
        const first = Math.max(0, data.months.indexOf(period.months[0]!));
        const lastOne = Math.max(0, data.months.indexOf(period.months.at(-1)!));
        const column = (lines: typeof data.income) =>
          data.months.map((_, i) => sumOf(lines, (x) => x.values[i] ?? 0));
        const [came, went] = [column(data.income), column(data.expenses)];
        const free = data.noAccount.filter((_, i) => period.months.includes(data.months[i]!));
        const freeCount = sumOf(free, (x) => x.count);
        const open = (side: 'in' | 'out', key: string, name: string, month?: string) =>
          onEntries(
            {
              report: 'cash',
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
            {freeCount ? (
              <Note tone="warn">
                {t('mar.rep.no_account', {
                  count: freeCount,
                  amount: t('mar.som', { amount: som(sumOf(free, (x) => x.sum)) }),
                })}
              </Note>
            ) : null}
            <Formula
              parts={[
                { id: 'start', label: t('mar.rep.start'), value: data.start[first] ?? 0 },
                { id: 'came', label: t('mar.rep.came'), value: pick(came), sign: '+' },
                { id: 'went', label: t('mar.rep.went'), value: pick(went), sign: '−' },
                { id: 'end', label: t('mar.rep.end'), value: data.end[lastOne] ?? 0, sign: '=' },
              ]}
            />
            <TwoColumns
              left={
                <>
                  <Box title={t('mar.rep.from_cash')}>
                    <Shares
                      dir="in"
                      rows={rows(data.income)}
                      onOpen={(x) => open('in', x.key, x.name)}
                    />
                  </Box>
                  <Box title={t('mar.rep.year_bars', { year: period.year })}>
                    <MonthBars
                      months={data.months}
                      income={came}
                      expense={went}
                      legend={{ in: t('mar.rep.came'), out: t('mar.rep.went') }}
                      onPick={(m) => onMonth({ year: m.slice(0, 4), month: m.slice(5) })}
                    />
                  </Box>
                </>
              }
              right={
                <Box title={t('mar.rep.to_cash')}>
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
                {
                  key: 'start',
                  name: t('mar.rep.start'),
                  values: data.start,
                  total: true,
                  noSum: true,
                },
                ...lines('in', data.income),
                { key: 'came', name: t('mar.rep.came'), values: came, total: true },
                ...lines('out', data.expenses),
                { key: 'went', name: t('mar.rep.went'), values: went, total: true },
                {
                  key: 'end',
                  name: t('mar.rep.end'),
                  values: data.end,
                  total: true,
                  noSum: true,
                },
              ]}
            />
            <CashEntries
              key={period.months.join()}
              from={`${period.months[0]!}-01`}
              to={lastDayOf(period.months.at(-1)!)}
            />
          </>
        );
      }}
    </QueryGate>
  );
}

/** «Все записи за …» — на компьютере; на телефоне они во вкладке «Операции» (прототип `maRepCash`). */
export function CashEntries({ from, to }: { from: IsoDate; to: IsoDate }) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  const windows = useMoneyWindows();
  if (phone) return null;
  return (
    <section data-cash-entries="">
      <h3 className="mb-2 text-base font-semibold">
        {monthOf(from) === monthOf(to)
          ? t('mar.rep.ops_month', { month: monthLabel(monthOf(from)) })
          : t('mar.rep.ops_year', { year: from.slice(0, 4) })}
      </h3>
      <OpsTable windows={windows} from={from} to={to} flowOnly plates={false} />
      {windows.dialogs}
    </section>
  );
}
