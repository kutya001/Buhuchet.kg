'use client';

import {
  addMonths,
  formatDateRu,
  lastDayOf,
  monthLabel,
  monthOf,
  STATE_HAS,
  type UiTextKey,
  type YearMonth,
} from '@buhuchet/domain';
import type { MgmtBalanceRecordsQuery, MgmtBalanceReport, MgmtStateRecord } from '@buhuchet/shared';
import { Box, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../l10n/provider';
import type { MgmtOpen } from '../cal/windows';
import { KindLabel, type MoneyDir } from '../icons';
import { ListDialog, SumLines } from '../list-dialog';
import { QueryGate, som, whole } from '../look';
import { balanceQuery, balanceRecordsQuery } from './data';
import { Formula, MonthTable, NoPayNote, TwoColumns, type MonthLine } from './parts';
import { RecordLines } from './records';

type Line = (
  MgmtBalanceReport['has'] | MgmtBalanceReport['owe'] | MgmtBalanceReport['capital']
)[number];
type RecordsKey = MgmtBalanceRecordsQuery['key'];
interface Shown {
  key: RecordsKey;
  month: YearMonth;
  title: string;
  sub: string;
}

const CAPITAL_TEXT: Readonly<Record<MgmtBalanceReport['capital'][number]['key'], UiTextKey>> = {
  cap0: 'mar.bal.c.cap0',
  'own+': 'mar.bal.c.own_in',
  'own-': 'mar.bal.c.own_out',
  was: 'mar.bal.c.was',
  net: 'mar.bal.c.net',
  bon: 'mar.bal.c.bon',
};

/**
 * «Баланс» (Ц3; прототип v229 modules/mgmt-bal.js `maRepBal`): что есть у фирмы и за чей это счёт — на конец
 * любого месяца, идущий — на сегодня. Любая строка открывает свои записи, прибыль — отчёт «Прибыль».
 */
export function BalanceReport({
  year,
  month,
  win,
  onProfit,
}: {
  year: string;
  month: YearMonth;
  win: MgmtOpen;
  onProfit: (p: { year: string; month: string | null }) => void;
}) {
  const t = useT();
  const query = useQuery(balanceQuery(year));
  const [shown, setShown] = useState<Shown | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <QueryGate query={query}>
        {(data) => {
          const at = Math.max(0, data.months.indexOf(month));
          const now = month === monthOf(data.today);
          const day = (m: YearMonth) =>
            m === monthOf(data.today)
              ? t('mar.bal.today')
              : cap(t('mar.bal.at', { date: formatDateRu(lastDayOf(m)) }));
          const date = now
            ? t('mar.bal.at_today', { date: formatDateRu(data.today) })
            : t('mar.bal.at', { date: formatDateRu(lastDayOf(month)) });
          const since = formatDateRu(data.since);
          const name = (x: Line, each = false) => {
            if (x.key === 'net' && each) return t('mar.bal.c.net_each');
            if (x.key in CAPITAL_TEXT)
              return t(CAPITAL_TEXT[x.key as keyof typeof CAPITAL_TEXT], {
                date: since,
                month: monthLabel(month),
              });
            return t(`mar.state.${x.key}` as UiTextKey);
          };
          const pick = (x: Line, m: YearMonth) => {
            if (x.key === 'net') return onProfit({ year: m.slice(0, 4), month: m.slice(5) });
            if (x.key === 'was')
              return onProfit({ year: addMonths(m, -1).slice(0, 4), month: null });
            setShown({
              key: x.key,
              month: m,
              title:
                x.key === 'cap0'
                  ? t('mar.bal.start_title')
                  : x.key === 'bon'
                    ? t('mar.state.bonus')
                    : name(x),
              sub:
                x.key === 'cap0'
                  ? t('mar.bal.start_sub', { date: since })
                  : x.key === 'bon'
                    ? t('mar.bal.bonus_title')
                    : day(m),
            });
            setOpen(true);
          };
          const section = (
            id: string,
            title: string,
            total: number,
            lines: readonly Line[],
            dir: (v: number) => MoneyDir,
            nothing: string,
          ) => (
            <div data-balance-part={id} className="mb-2.5">
              <div className="flex items-center justify-between gap-3 border-b border-line px-1 py-1.5 font-bold">
                <span>{title}</span>
                <b className="tabular-nums">{whole(total)}</b>
              </div>
              {lines.some((x) => x.values[at]) ? (
                lines.map((x) => {
                  const v = x.values[at] ?? 0;
                  return v ? (
                    <button
                      key={x.key}
                      type="button"
                      data-balance-line={x.key}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border-0 bg-transparent px-1 py-1.5 text-left text-ink hover:bg-row-hover max-md:min-h-10"
                      onClick={() => pick(x, month)}
                    >
                      <KindLabel icon={x.icon} dir={dir(v)} wrap>
                        {name(x)}
                      </KindLabel>
                      <b
                        className={`font-medium whitespace-nowrap tabular-nums ${v < 0 ? 'text-danger' : ''}`}
                      >
                        {whole(v)}
                      </b>
                    </button>
                  ) : null;
                })
              ) : (
                <span className="text-[13px] text-faint">{nothing}</span>
              )}
            </div>
          );
          const total = (v: number) => (
            <div
              data-balance-total=""
              className="mt-auto flex items-center justify-between gap-3 border-t-2 border-line-strong px-1 pt-2.5 font-bold"
            >
              <span>{t('mar.bal.total')}</span>
              <b className="text-[18px] tabular-nums">
                {whole(v)} <small className="text-[12px] text-muted">{t('mar.unit')}</small>
              </b>
            </div>
          );
          const hint = <span className="text-[12px] font-normal">{date}</span>;
          const [a, b, c] = [
            data.hasTotal[at] ?? 0,
            data.oweTotal[at] ?? 0,
            data.capitalTotal[at] ?? 0,
          ];
          const diff = data.diff[at] ?? 0;
          const table = (lines: readonly Line[], dir: MoneyDir): MonthLine[] =>
            lines
              .filter((x) => x.values.some(Boolean))
              .map((x) => ({
                key: x.key,
                name: name(x, true),
                icon: x.icon,
                dir,
                values: x.values,
                onPick: (i) => pick(x, data.months[i]!),
              }));
          return (
            <div data-balance={month} className="flex min-w-0 flex-col gap-3.5">
              <NoPayNote months={data.noPay.filter((m) => m <= month)} text="mar.rep.no_pay_bal" />
              <Formula
                parts={[
                  { id: 'assets', label: t('mar.bal.assets_card'), value: a },
                  { id: 'owe', label: t('mar.bal.owe_card'), value: b, sign: '=' },
                  {
                    id: 'capital',
                    label: t('mar.bal.capital_card'),
                    value: c,
                    sign: '+',
                    tone: c < 0 ? 'bad' : 'ok',
                  },
                ]}
              />
              <TwoColumns
                left={
                  <Box title={t('mar.bal.has_box')} actions={hint}>
                    {section(
                      'assets',
                      t('mar.bal.assets'),
                      a,
                      data.has,
                      () => 1,
                      t('mar.bal.nothing'),
                    )}
                    {total(a)}
                  </Box>
                }
                right={
                  <Box title={t('mar.bal.whose_box')} actions={hint}>
                    {section(
                      'owe',
                      t('mar.bal.liabilities'),
                      b,
                      data.owe,
                      () => -1,
                      t('mar.bal.no_debts'),
                    )}
                    {section(
                      'capital',
                      t('mar.bal.capital'),
                      c,
                      data.capital,
                      (v) => (v < 0 ? -1 : 1),
                      t('mar.bal.nothing'),
                    )}
                    {total(b + c)}
                  </Box>
                }
              />
              <Note tone={diff ? 'warn' : 'info'} icon={diff ? 'alert' : 'ok'}>
                <span data-balance-check={diff ? 'bad' : 'ok'}>
                  {diff
                    ? t('mar.bal.bad', { amount: t('mar.som', { amount: som(Math.abs(diff)) }) })
                    : t('mar.bal.ok')}
                </span>
              </Note>
              <MonthTable
                months={data.months}
                title={t('mar.bal.by_month', { year })}
                fullLabel={t('mar.bal.by_lines')}
                sums={false}
                lines={[
                  ...table(data.has, 1),
                  { key: 'assets', name: t('mar.bal.assets'), values: data.hasTotal, total: true },
                  ...table(data.owe, -1),
                  {
                    key: 'owe',
                    name: t('mar.bal.liabilities'),
                    values: data.oweTotal,
                    total: true,
                  },
                  ...table(data.capital, 1),
                  {
                    key: 'capital',
                    name: t('mar.bal.capital'),
                    values: data.capitalTotal,
                    total: true,
                  },
                ]}
              />
            </div>
          );
        }}
      </QueryGate>
      <ListDialog
        open={open}
        onClose={() => setOpen(false)}
        title={shown?.title ?? ''}
        sub={shown?.sub}
      >
        {shown ? <Records key={`${shown.key}:${shown.month}`} shown={shown} win={win} /> : null}
      </ListDialog>
    </>
  );
}

const isHas = (k: string) => (STATE_HAS as readonly string[]).includes(k);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Records({ shown, win }: { shown: Shown; win: MgmtOpen }) {
  const query = useQuery(balanceRecordsQuery({ month: shown.month, key: shown.key }));
  return (
    <QueryGate query={query}>
      {(data) =>
        shown.key === 'cap0' ? (
          <StartLines rows={data.items} win={win} />
        ) : (
          <RecordLines rows={data.items} win={win} />
        )
      }
    </QueryGate>
  );
}

/** «Было у фирмы на начало учёта»: строки со знаком, из каждой — её записи. */
function StartLines({ rows, win }: { rows: readonly MgmtStateRecord[]; win: MgmtOpen }) {
  const t = useT();
  const [key, setKey] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const keys = [...new Set(rows.map((x) => x.key))];
  const name = (k: string) => t(`mar.state.${k}` as UiTextKey);
  return (
    <>
      <SumLines
        onOpen={(x) => {
          setKey(x.id);
          setOpen(true);
        }}
        rows={keys
          .map((k) => {
            const own = isHas(k);
            return {
              id: k,
              title: name(k),
              hint: t(own ? 'mar.bal.start_has' : 'mar.bal.start_owe'),
              sum: rows.reduce((a, x) => a + (x.key === k ? x.sum : 0), 0) * (own ? 1 : -1),
              target: null,
            };
          })
          .filter((x) => x.sum)}
      />
      <ListDialog
        open={open}
        onClose={() => setOpen(false)}
        title={key ? name(key) : ''}
        sub={t('mar.bal.start_records')}
      >
        <RecordLines rows={rows.filter((x) => x.key === key)} win={win} />
      </ListDialog>
    </>
  );
}
