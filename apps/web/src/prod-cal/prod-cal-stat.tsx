'use client';

import {
  CALENDAR_RANGE_MAX,
  calendarCount,
  calendarLiveSource,
  calendarMonths,
  calendarRangeDays,
  calendarSum,
  calendarYearDays,
  diffDays,
  formatDateRu,
  isLunarHoliday,
  pluralForm,
  type CalendarCount,
  type CalendarCountKey,
  type CalendarView,
  type UiTextKey,
} from '@buhuchet/domain';
import { Box, inputClass, Segments } from '@buhuchet/ui';
import { useT } from '../l10n/provider';
import { loadedYear, monthName, numText } from './prod-cal-data';
import { setProdCal } from './prod-cal-store';

/** Столбцы таблицы: ключ подсчёта и подпись (прототип pcalStatHtml `cols`). */
const COLUMNS: readonly [CalendarCountKey, UiTextKey][] = [
  ['d5', 'prodcal.stat.work'],
  ['w5', 'prodcal.stat.off'],
  ['h', 'prodcal.stat.hol'],
  ['d6', 'prodcal.stat.work'],
  ['w6', 'prodcal.stat.off'],
  ['h40', 'prodcal.stat.h40'],
  ['h36', 'prodcal.stat.h36'],
  ['h24', 'prodcal.stat.h24'],
];
const QUARTERS = ['I', 'II', 'III', 'IV'] as const;

/**
 * «Норма рабочего времени, 2027 год» (прототип pcalStatHtml): месяцы, кварталы и год; «По приказу» —
 * числа из файла года, «С Орозо и Курман айт» — по дням календаря.
 */
export function NormTable({
  view,
  year,
  byOrder,
}: {
  view: CalendarView;
  year: number;
  byOrder: boolean;
}) {
  const t = useT();
  const info = view.info(year);
  const hasNorm = !!info?.norm;
  const months = calendarMonths(view, year, byOrder);
  const total = calendarSum(months);
  const lunar = calendarYearDays(year).filter((d) => isLunarHoliday(view.holiday(d)));
  const average = (k: 'h40' | 'h36' | 'h24') =>
    t('prodcal.stat.avg.h', {
      n: numText((byOrder && info?.averages?.[k]) || Math.round((total[k] / 12) * 10) / 10),
    });
  const row = (key: string, title: string, r: CalendarCount, className?: string) => (
    <tr key={key} className={className} data-pcal-row={key}>
      <th scope="row">{title}</th>
      <td className="num">{numText(r.cal)}</td>
      {COLUMNS.map(([k]) => (
        <td key={k} className="num" data-pcal-col={k}>
          {numText(r[k])}
        </td>
      ))}
    </tr>
  );
  const lunarNote = lunar.length
    ? t('prodcal.stat.note.lunar', { dates: lunar.map(formatDateRu).join(', ') })
    : t('prodcal.stat.note.lunar_none');
  const orderNote = [
    hasNorm ? t('prodcal.stat.note.order') : '',
    t('prodcal.stat.note.no_lunar'),
  ].filter(Boolean);
  return (
    <div className="pcal-stat scroll-mt-3" data-pcal-stat="">
      <Box
        title={t('prodcal.stat.title', { y: year })}
        actions={
          <Segments
            label={t('prodcal.stat.how')}
            value={byOrder ? 'order' : 'calc'}
            options={[
              {
                value: 'order',
                label: t(hasNorm ? 'prodcal.stat.order' : 'prodcal.stat.no_lunar'),
              },
              { value: 'calc', label: t('prodcal.stat.lunar') },
            ]}
            onChange={(v) => setProdCal({ byOrder: v === 'order' })}
          />
        }
      >
        <div className="overflow-x-auto" data-no-swipe="">
          <table
            className="pcal-t bu-vlines w-full border-collapse text-[13px] tabular-nums"
            aria-label={t('prodcal.stat.title', { y: year })}
          >
            <thead>
              <tr>
                <th rowSpan={2}>{t('prodcal.stat.month')}</th>
                <th rowSpan={2} className="num">
                  {t('prodcal.stat.cal')}
                </th>
                <th colSpan={3}>{t('prodcal.stat.week5')}</th>
                <th colSpan={2}>{t('prodcal.stat.week6')}</th>
                <th colSpan={3}>{t('prodcal.stat.hours')}</th>
              </tr>
              <tr>
                {COLUMNS.map(([k, label]) => (
                  <th key={k} className="num">
                    {t(label)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.flatMap((r, i) => {
                const q = (i + 1) / 3;
                const rows = [row(`m${i + 1}`, monthName(t, i + 1), r)];
                if (Number.isInteger(q))
                  rows.push(
                    row(
                      `q${q}`,
                      t('prodcal.stat.quarter', { q: QUARTERS[q - 1]! }),
                      calendarSum(months.slice(i - 2, i + 1)),
                      'q',
                    ),
                  );
                return rows;
              })}
              {row('year', t('prodcal.stat.year', { y: year }), total, 'y')}
            </tbody>
          </table>
        </div>
        <div className="pcal-avg flex flex-wrap items-baseline">
          <span>{t('prodcal.stat.avg')}</span>
          <b>{average('h40')}</b>
          <span className="text-muted">{t('prodcal.stat.avg.40')}</span>
          <b>{average('h36')}</b>
          <span className="text-muted">{t('prodcal.stat.avg.n', { n: 36 })}</span>
          <b>{average('h24')}</b>
          <span className="text-muted">{t('prodcal.stat.avg.n', { n: 24 })}</span>
        </div>
        <div className="text-[12px] text-faint">
          {[...(byOrder ? orderNote : [lunarNote]), loadedYear(view, year)?.note ?? '']
            .filter(Boolean)
            .join(' ')}
        </div>
      </Box>
    </div>
  );
}

/** «Рабочие дни между датами» (прототип pcalRangeHtml): обе даты включительно, не больше четырёх лет. */
export function RangeBox({
  view,
  range,
}: {
  view: CalendarView;
  range: { from: string; to: string };
}) {
  const t = useT();
  const { from, to } = range;
  const n = from && to ? diffDays(to, from) + 1 : 0;
  let result;
  if (!from || !to) result = <span className="text-faint">{t('prodcal.range.need')}</span>;
  else if (n < 1) result = <span className="text-danger">{t('prodcal.range.order')}</span>;
  else if (n > CALENDAR_RANGE_MAX)
    result = <span className="text-danger">{t('prodcal.range.max')}</span>;
  else {
    const c = calendarCount(calendarRangeDays(from, n), calendarLiveSource(view, false));
    result = (
      <>
        <b>{t(`prodcal.range.days.${pluralForm(c.d5)}`, { n: c.d5 })}</b>{' '}
        {t('prodcal.range.rest', {
          h: numText(c.h40),
          cal: c.cal,
          w: c.w5,
          hol: c.h,
          sh: c.sh,
        })}
      </>
    );
  }
  const input = (key: 'from' | 'to', label: UiTextKey) => (
    <input
      type="date"
      className={`${inputClass()} w-auto! max-md:min-w-0 max-md:flex-[1_1_130px]`}
      aria-label={t(label)}
      data-pcal-range={key}
      value={range[key]}
      min="2000-01-01"
      max="2100-12-31"
      onChange={(e) => setProdCal({ range: { ...range, [key]: e.target.value } })}
    />
  );
  return (
    <div data-pcal-between="">
      <Box title={t('prodcal.range.title')}>
        <div className="flex flex-wrap items-center gap-2">
          {input('from', 'prodcal.range.from')}
          <span className="text-muted">{t('prodcal.range.and')}</span>
          {input('to', 'prodcal.range.to')}
        </div>
        <div aria-live="polite" data-pcal-range-result="">
          {result}
        </div>
      </Box>
    </div>
  );
}
