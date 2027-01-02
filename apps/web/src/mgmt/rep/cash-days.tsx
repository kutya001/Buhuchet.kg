'use client';

import { formatDateRu, sumOf, weekdayMondayFirst, type YearMonth } from '@buhuchet/domain';
import { type MgmtEntries, type MgmtCashDays, type MgmtEntriesQuery } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  MiniTable,
  Note,
  PHONE_QUERY,
  Segments,
  useMediaQuery,
  useToast,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiFailure } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { Bars, type BarItem } from '../bars';
import { KindLabel, type MoneyDir } from '../icons';
import { monthTitle, QueryGate, som, whole } from '../look';
import { cashDaysQuery, entriesQuery } from './data';
import type { ShowEntries } from './index';
import { Formula } from './parts';

type Which = 'all' | 'work' | 'off';
type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
/** Какие дни и «Показать по статьям» держатся, пока открыта программа (прототип `S.maCashD`, `S.maDayF`). */
let last: { which: Which; full: boolean } = { which: 'all', full: true };
const remember = (next: Partial<typeof last>) => void (last = { ...last, ...next });

const isOff = (d: MgmtCashDays['days'][number]) => d.kind === 'off' || d.kind === 'holiday';
const FILL = { off: 'bg-pane-alt', holiday: 'bg-danger-bg', work: '', work_sat: '' } as const;

interface DayLine {
  key: string;
  name: string;
  icon?: string;
  dir?: MoneyDir;
  /** По дням месяца, которые уже прошли. */
  values: readonly number[];
  total?: boolean;
  /** Остатки не складываются. */
  noSum?: boolean;
  onPick?: (i: number) => void;
}

/**
 * «Движение денег» по дням (Ц1; прототип v229 `maRepCashD`): та же таблица, что по месяцам, столбцы — дни одного
 * месяца. Выходные и праздники — из производственного календаря.
 */
export function CashDaysReport({ month, onEntries }: { month: YearMonth; onEntries: ShowEntries }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const phone = useMediaQuery(PHONE_QUERY);
  const query = useQuery(cashDaysQuery(month));
  const [which, setWhich] = useState<Which>(last.which);
  const [full, setFull] = useState(last.full);
  return (
    <QueryGate query={query}>
      {(data) => {
        const all = data.days.slice(0, data.start.length);
        const wd = (d: string) => weekdayMondayFirst(d) as Weekday;
        const column = (lines: MgmtCashDays['income']) =>
          all.map((_, i) => sumOf(lines, (x) => x.values[i] ?? 0));
        const [came, went] = [column(data.income), column(data.expenses)];
        const total = (v: readonly number[]) => sumOf(v, (x) => x);
        const about = (d: (typeof all)[number]) =>
          d.kind === 'holiday'
            ? d.name
            : d.kind === 'off'
              ? t('mar.day.off_one')
              : d.kind === 'work_sat'
                ? t('mar.day.sat')
                : '';
        const dayText = (d: (typeof all)[number]) =>
          [t(`mar.day.wd.${wd(d.date)}`), about(d)].filter(Boolean).join(', ');
        const q = (o: Partial<MgmtEntriesQuery>): MgmtEntriesQuery => ({
          report: 'cash',
          year: month.slice(0, 4),
          month: month.slice(5),
          ...o,
        });
        // День без денег не открывает пустой список (прототип: «В этот день движения денег не было»).
        const openDay = async (d: (typeof all)[number]) => {
          const ask = q({ date: d.date });
          try {
            const found: MgmtEntries = await client.fetchQuery(entriesQuery(ask));
            if (found.items.length) onEntries(ask, formatDateRu(d.date), dayText(d));
            else toast(t('mar.day.empty'), { icon: 'info' });
          } catch (e) {
            toast(e instanceof ApiFailure ? errorText(e.error) : t('err.network'), { bad: true });
          }
        };
        const shown = all
          .map((d, i) => ({ d, i }))
          .filter(({ d }) => which === 'all' || isOff(d) === (which === 'off'));
        const line =
          (side: 'in' | 'out') =>
          (x: MgmtCashDays['income'][number]): DayLine => ({
            key: `${side}:${x.key}`,
            name: x.name,
            icon: x.icon,
            dir: side === 'in' ? 1 : -1,
            values: x.values,
            onPick: (i) =>
              onEntries(
                q({ side, key: x.key, date: all[i]!.date }),
                x.name,
                `${formatDateRu(all[i]!.date)}, ${dayText(all[i]!).toLowerCase()}`,
              ),
          });
        const lines: DayLine[] = [
          {
            key: 'start',
            name: t('mar.rep.start'),
            values: data.start,
            total: true,
            noSum: true,
          },
          ...data.income.map(line('in')),
          { key: 'came', name: t('mar.rep.came'), values: came, total: true },
          ...data.expenses.map(line('out')),
          { key: 'went', name: t('mar.rep.went'), values: went, total: true },
          { key: 'end', name: t('mar.rep.end'), values: data.end, total: true, noSum: true },
        ].filter((r: DayLine) => r.total || (full && shown.some(({ i }) => r.values[i])));
        const week = ([0, 1, 2, 3, 4, 5, 6] as const).map((n) => {
          const own = all.map((d, i) => ({ d, i })).filter(({ d }) => wd(d.date) === n);
          return {
            n,
            count: own.length,
            in: sumOf(own, ({ i }) => came[i]!),
            out: sumOf(own, ({ i }) => went[i]!),
          };
        });
        const off = all.map((d, i) => (isOff(d) ? i : -1)).filter((i) => i >= 0);
        const dash = (v: number) => (v ? whole(v) : <span className="text-faint">—</span>);
        return (
          <>
            {data.noAccount.count ? (
              <Note tone="warn">
                {t('mar.rep.no_account', {
                  count: data.noAccount.count,
                  amount: t('mar.som', { amount: som(data.noAccount.sum) }),
                })}
              </Note>
            ) : null}
            <Formula
              parts={[
                { id: 'start', label: t('mar.rep.start'), value: data.start[0] ?? 0 },
                { id: 'came', label: t('mar.rep.came'), value: total(came), sign: '+' },
                { id: 'went', label: t('mar.rep.went'), value: total(went), sign: '−' },
                { id: 'end', label: t('mar.rep.end'), value: data.end.at(-1) ?? 0, sign: '=' },
              ]}
            />
            <div className="max-md:[&_h3]:flex-wrap">
              <Box
                title={t('mar.day.title', { month: monthTitle(month) })}
                actions={
                  <span className="flex flex-wrap items-center justify-end gap-2 max-md:basis-full max-md:justify-start max-md:[&_button]:whitespace-nowrap">
                    <span className="max-w-full max-md:overflow-x-auto">
                      <Segments
                        label={t('mar.day.which')}
                        value={which}
                        options={[
                          { value: 'all', label: t('mar.day.all') },
                          { value: 'work', label: t('mar.day.work') },
                          { value: 'off', label: t('mar.day.off') },
                        ]}
                        onChange={(v) => {
                          remember({ which: v });
                          setWhich(v);
                        }}
                      />
                    </span>
                    <button
                      type="button"
                      data-days-full=""
                      className={buttonClass('default', 'sm')}
                      onClick={() => {
                        remember({ full: !full });
                        setFull(!full);
                      }}
                    >
                      {t(full ? 'mar.rep.totals_only' : 'mar.rep.by_lines')}
                    </button>
                  </span>
                }
              >
                {shown.length ? (
                  <DayTable
                    days={shown}
                    lines={lines}
                    today={data.today}
                    dayText={(d) => `${formatDateRu(d.date)}, ${dayText(d).toLowerCase()}`}
                    weekday={(d) => t(`mar.day.ws.${wd(d.date)}`)}
                    onDay={(d) => void openDay(d)}
                  />
                ) : (
                  <span className="text-[13px] text-faint">{t('mar.day.none')}</span>
                )}
                <div className="flex flex-wrap gap-4 text-[12.5px] text-muted">
                  <span>
                    <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-[3px] border border-line-strong bg-pane-alt" />
                    {t('mar.day.leg_off')}
                  </span>
                  <span>
                    <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-[3px] border border-line-strong bg-danger-bg" />
                    {t('mar.day.leg_hol')}
                  </span>
                </div>
              </Box>
            </div>
            <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] items-start gap-3.5 max-md:grid-cols-1">
              <Box title={t('mar.day.chart')}>
                <Bars
                  attr="data-bar-day"
                  legend={{ in: t('mar.rep.came'), out: t('mar.rep.went') }}
                  onPick={(key) => {
                    const d = all.find((x) => x.date === key);
                    if (d) void openDay(d);
                    else toast(t('mar.day.empty'), { icon: 'info' });
                  }}
                  items={data.days.map((d, i): BarItem<string> => ({
                    key: d.date,
                    in: came[i] ?? 0,
                    out: went[i] ?? 0,
                    label: i % (phone ? 5 : 2) ? '' : String(i + 1),
                    tone: d.kind === 'off' ? 'off' : d.kind === 'holiday' ? 'holiday' : undefined,
                    text: t('mar.day.bar', {
                      day: `${formatDateRu(d.date)}, ${dayText(d).toLowerCase()}`,
                      income: whole(came[i] ?? 0),
                      expense: whole(went[i] ?? 0),
                    }),
                  }))}
                />
              </Box>
              <Box title={t('mar.day.weekdays')}>
                <div data-week-table="">
                  <MiniTable
                    label={t('mar.day.weekdays')}
                    empty=""
                    phoneCards={false}
                    columns={[
                      { key: 'day', label: t('mar.day.day') },
                      { key: 'in', label: t('mar.rep.came'), numeric: true },
                      { key: 'out', label: t('mar.rep.went'), numeric: true },
                    ]}
                    rows={week.map((x) => ({
                      key: String(x.n),
                      cells: {
                        day: (
                          <>
                            {t(`mar.day.wd.${x.n}`)}{' '}
                            <small className="ml-1 text-[12px] text-muted">
                              {t('mar.day.count', { count: x.count })}
                            </small>
                          </>
                        ),
                        in: dash(x.in),
                        out: dash(x.out),
                      },
                    }))}
                    onOpen={(key) => {
                      const x = week[Number(key)]!;
                      if (x.in || x.out)
                        onEntries(q({ weekday: x.n }), t(`mar.day.wd.${x.n}`), monthTitle(month));
                    }}
                  />
                </div>
                <span className="text-[12px] text-muted">
                  {t('mar.day.off_sum', {
                    in: whole(sumOf(off, (i) => came[i]!)),
                    out: whole(sumOf(off, (i) => went[i]!)),
                  })}
                </span>
              </Box>
            </div>
          </>
        );
      }}
    </QueryGate>
  );
}

/** Статьи слева и «Всего» справа стоят на месте, дни прокручиваются вбок; на телефоне — только статьи. */
function DayTable({
  days,
  lines,
  today,
  dayText,
  weekday,
  onDay,
}: {
  days: readonly { d: MgmtCashDays['days'][number]; i: number }[];
  lines: readonly DayLine[];
  today: string;
  dayText: (d: MgmtCashDays['days'][number]) => string;
  weekday: (d: MgmtCashDays['days'][number]) => string;
  onDay: (d: MgmtCashDays['days'][number]) => void;
}) {
  const t = useT();
  const cell = (v: number) => (v ? whole(v) : '—');
  const num = 'min-w-[54px] px-1.5 py-[7px] text-right whitespace-nowrap tabular-nums';
  const first =
    'sticky left-0 z-[1] min-w-[168px] max-w-[190px] border-r border-line-strong px-2 text-left max-md:min-w-[112px] max-md:max-w-[112px] max-md:break-words';
  const end = 'md:sticky md:right-0 md:z-[1] border-l border-line-strong';
  return (
    <div
      data-day-table=""
      className="overflow-x-auto"
      tabIndex={0}
      role="region"
      aria-label={t('mar.day.table')}
    >
      <table className="w-full border-separate border-spacing-0 text-[12.5px]">
        <thead>
          <tr className="text-[12px] text-muted">
            <th scope="col" className={`${first} bg-pane-alt py-1.5 align-bottom`}>
              {t('mar.day.item')}
            </th>
            {days.map(({ d }) => {
              const text = dayText(d);
              const holiday = d.kind === 'holiday';
              return (
                <th
                  key={d.date}
                  scope="col"
                  data-day-kind={d.kind}
                  className={`${num} align-bottom ${FILL[d.kind]}`}
                >
                  <button
                    type="button"
                    data-day={d.date}
                    title={text}
                    aria-label={text}
                    className="cursor-pointer border-0 bg-transparent p-0.5 text-right leading-[1.2] max-md:min-h-10 max-md:min-w-10"
                    onClick={() => onDay(d)}
                  >
                    <b
                      className={`inline-block text-[13.5px] ${d.date === today ? 'rounded-full bg-accent px-1.5 text-on-accent' : holiday ? 'text-danger' : 'text-ink'}`}
                    >
                      {Number(d.date.slice(8))}
                    </b>
                    <small
                      className={`block text-[11px] ${holiday ? 'text-danger' : 'text-muted'}`}
                    >
                      {weekday(d)}
                    </small>
                  </button>
                </th>
              );
            })}
            <th scope="col" className={`${num} ${end} bg-pane-alt align-bottom`}>
              {t('mar.rep.total')}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((r) => {
            const back = r.total ? 'bg-pane-alt font-semibold' : 'bg-raised';
            return (
              <tr key={r.key} data-day-line={r.key}>
                <th
                  scope="row"
                  className={`${first} border-t border-t-line py-[7px] font-normal ${back}`}
                >
                  {r.icon ? (
                    <span className="max-md:[&_[data-ma-kind]]:hidden">
                      <KindLabel icon={r.icon} dir={r.dir ?? 0} wrap>
                        {r.name}
                      </KindLabel>
                    </span>
                  ) : (
                    r.name
                  )}
                </th>
                {days.map(({ d, i }) => {
                  const v = r.values[i] ?? 0;
                  return (
                    <td
                      key={d.date}
                      className={`${num} border-t border-line ${FILL[d.kind] || (r.total ? 'bg-pane-alt' : '')} ${r.total ? 'font-semibold' : ''} ${v < 0 && r.total ? 'text-danger' : v ? '' : 'text-faint'}`}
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
                  );
                })}
                <td className={`${num} ${end} border-t border-t-line font-semibold ${back}`}>
                  {r.noSum ? '' : cell(sumOf(days, ({ i }) => r.values[i] ?? 0))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
