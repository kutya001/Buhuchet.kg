'use client';

import {
  dayInMonth,
  formatDateRu,
  lastDayOf,
  monthOf,
  recurWeekday,
  type IsoDate,
} from '@buhuchet/domain';
import type { MgmtCalendar } from '@buhuchet/shared';
import { Icon, PHONE_QUERY, useMediaQuery } from '@buhuchet/ui';
import { useT } from '../../l10n/provider';
import { monthName, monthTitle, shortSom, signed, whole } from '../look';
import { setCalendar } from './data';

/** Итог над сеткой: «За 2027 год по плану +… −… = …» (прототип `.ma-ty`). */
const TOTAL = 'flex flex-wrap items-baseline gap-x-3 gap-y-1.5 px-0.5 text-[13.5px] text-muted';
const BIG = 'mr-2 whitespace-nowrap text-[16px] tabular-nums';
const PICKED = 'border-accent shadow-[inset_0_0_0_1px_var(--bu-accent)]';

/** Год: 12 месяцев на одной странице (прототип `maYearCal`). */
export function YearGrid({ data }: { data: MgmtCalendar }) {
  const t = useT();
  const { year, month, today } = data;
  const now = monthOf(today);
  const net = year.in - year.out;
  return (
    <>
      <div className={TOTAL}>
        <span>{t('mar.cal.year_total', { year: month.slice(0, 4) })}</span>
        <b className={`${BIG} text-ok`}>{signed(year.in, 1)}</b>
        <b className={`${BIG} text-danger`}>{signed(year.out, -1)}</b>
        <b className={`${BIG} text-ink`}>= {t('mar.som', { amount: whole(net) })}</b>
      </div>
      <div className="grid grid-cols-4 gap-2.5 max-[1100px]:grid-cols-3 max-md:grid-cols-2 max-md:gap-2">
        {year.months.map((m) => (
          <button
            key={m.month}
            type="button"
            data-cal-month={m.month}
            disabled={m.off}
            aria-pressed={m.month === month}
            aria-label={t('mar.cal.month_aria', {
              month: monthTitle(m.month),
              in: whole(m.in),
              out: whole(m.out),
            })}
            className={`flex min-w-0 flex-col gap-[3px] rounded-[10px] border bg-raised p-3 text-left text-ink enabled:cursor-pointer enabled:hover:border-line-strong disabled:opacity-50 max-md:p-2.5 ${m.month === month ? PICKED : 'border-line'}`}
            onClick={() => setCalendar({ month: m.month, day: '' })}
          >
            <span className="flex min-h-[22px] items-center justify-between gap-1.5">
              <b className="text-[14px]">{monthName(m.month)}</b>
              {m.overdue ? (
                <span
                  title={t('mar.cal.overdue', { count: m.overdue })}
                  className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-danger-btn px-1 text-[11px] font-semibold text-white"
                >
                  {m.overdue}
                </span>
              ) : m.month === now ? (
                <span className="rounded-md bg-label-bg px-1.5 text-[11.5px] text-label">
                  {t('mar.cal.now')}
                </span>
              ) : null}
            </span>
            {m.off ? (
              <span className="text-[12px] text-muted">{t('mar.cal.off')}</span>
            ) : (
              <>
                <span className="text-[16px] font-semibold text-ok tabular-nums max-md:text-[14.5px]">
                  {signed(m.in, 1)}
                </span>
                <span className="text-[16px] font-semibold text-danger tabular-nums max-md:text-[14.5px]">
                  {signed(m.out, -1)}
                </span>
                {m.end === null ? (
                  <span className="text-[12px] text-muted">
                    {t('mar.cal.went', { in: signed(m.factIn, 1), out: signed(m.factOut, -1) })}
                  </span>
                ) : (
                  <span className={`text-[12px] ${m.end < 0 ? 'text-danger' : 'text-muted'}`}>
                    {t('mar.cal.end', { amount: whole(m.end) })}
                  </span>
                )}
              </>
            )}
          </button>
        ))}
      </div>
    </>
  );
}

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Месяц: в клетке дня — сколько придёт и уйдёт (прототип `maMonCal`). */
export function MonthGrid({ data, day }: { data: MgmtCalendar; day: string }) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  const { month, today } = data;
  const rows = data.rows.filter((x) => x.status !== 'skipped');
  const sum = (dir: 'in' | 'out', key: 'sum' | 'left', on?: IsoDate) =>
    rows.reduce((n, x) => n + (x.dir === dir && (!on || x.date === on) ? x[key] : 0), 0);
  const off = new Set(data.daysOff);
  const free = new Set(data.unplanned.map((x) => x.date));
  const count = Number(lastDayOf(month).slice(8));
  const blanks = recurWeekday(`${month}-01`);
  const short = (v: number) => (phone ? shortSom(t, v) : whole(v));
  return (
    <>
      <div className={TOTAL}>
        <span>{t('mar.cal.month_total')}</span>
        <b className={`${BIG} text-ok`}>{signed(sum('in', 'sum'), 1)}</b>
        <b className={`${BIG} text-danger`}>{signed(sum('out', 'sum'), -1)}</b>
        <span className="text-[12px]">
          {t('mar.cal.month_left', {
            in: whole(sum('in', 'left')),
            out: whole(sum('out', 'left')),
          })}
        </span>
      </div>
      <div className="grid grid-cols-7 gap-1.5 max-md:gap-[3px]">
        {DAYS.map((d) => (
          <span key={d} className="text-center text-[12px] font-semibold text-muted">
            {t(`shell.dow.${d}`)}
          </span>
        ))}
        {Array.from({ length: blanks }, (_, i) => (
          <span key={`b${i}`} aria-hidden="true" />
        ))}
        {Array.from({ length: count }, (_, i) => {
          const d = dayInMonth(month, i + 1);
          const list = rows.filter((x) => x.date === d);
          const inn = sum('in', 'sum', d);
          const out = sum('out', 'sum', d);
          const late = list.some((x) => x.status === 'overdue');
          const done =
            list.length > 0 && list.every((x) => x.status === 'paid' || x.status === 'received');
          return (
            <button
              key={d}
              type="button"
              data-cal-day={d}
              aria-pressed={day === d}
              aria-label={t('mar.cal.month_aria', {
                month: formatDateRu(d),
                in: whole(inn),
                out: whole(out),
              })}
              className={`flex min-h-[92px] min-w-0 cursor-pointer flex-col gap-px overflow-hidden rounded-lg border px-2 py-[7px] text-left text-[12.5px] text-ink hover:border-line-strong max-md:min-h-[60px] max-md:gap-0 max-md:px-[3px] max-md:py-1 max-md:text-[10.5px] ${off.has(d) ? 'bg-pane-alt' : 'bg-raised'} ${day === d ? PICKED : 'border-line'}`}
              onClick={() => setCalendar({ day: day === d ? '' : d })}
            >
              <span className="flex items-center gap-[5px] max-md:gap-[3px] max-md:text-[12px]">
                <b className={d === today ? 'rounded-full bg-accent px-[7px] text-on-accent' : ''}>
                  {i + 1}
                </b>
                {late ? (
                  <i
                    title={t('mar.cal.late_dot')}
                    className="inline-block h-[7px] w-[7px] rounded-full bg-danger-btn"
                  />
                ) : done ? (
                  <Icon name="check" size="sm" className="text-ok" />
                ) : null}
                {free.has(d) ? (
                  <i
                    title={t('mar.cal.free_dot')}
                    className="inline-block h-[7px] w-[7px] rounded-full bg-warn"
                  />
                ) : null}
              </span>
              {inn ? (
                <span className="font-semibold whitespace-nowrap text-ok tabular-nums max-md:tracking-[-.03em]">
                  +{short(inn)}
                </span>
              ) : null}
              {out ? (
                <span className="font-semibold whitespace-nowrap text-danger tabular-nums max-md:tracking-[-.03em]">
                  −{short(out)}
                </span>
              ) : null}
              {phone
                ? null
                : list
                    .filter((x) => x.groupKey !== 'fee')
                    .slice(0, 2)
                    .map((x) => (
                      <span key={x.id} className="truncate text-[11.5px] text-muted">
                        {x.title}
                      </span>
                    ))}
            </button>
          );
        })}
      </div>
    </>
  );
}
