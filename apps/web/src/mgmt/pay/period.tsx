'use client';

import type { YearMonth } from '@buhuchet/domain';
import type { PayOptions } from '@buhuchet/shared';
import { inputClass } from '@buhuchet/ui';
import { useState } from 'react';
import { useT } from '../../l10n/provider';
import { monthText, monthTitle } from './parts';

/*
 * Срок: год и месяц отдельными списками (прототип v229 `maPer`): «Весь год» — все его месяцы, «Все годы» —
 * всё время учёта.
 */

export interface PayPeriod {
  year: string;
  /** «01»…«12»; пусто — весь год. */
  month: string;
  from: YearMonth;
  to: YearMonth;
  /** Месяцы года по порядку. */
  title: string;
  /** Один месяц. */
  one: boolean;
}

export function usePeriod(
  o: PayOptions,
  rules: { whole?: boolean; all?: boolean; start: 'year' | 'month'; def?: YearMonth },
) {
  const t = useT();
  const { whole = true, all = false } = rules;
  const months = [...o.months.map((m) => m.month)].sort();
  const def = rules.def && months.includes(rules.def) ? rules.def : months.at(-1)!;
  const [at, set] = useState({
    year: def.slice(0, 4),
    month: rules.start === 'year' ? '' : def.slice(5),
  });
  const inYear = at.year ? months.filter((m) => m.startsWith(at.year)) : months;
  const month =
    at.year && inYear.includes(`${at.year}-${at.month}`)
      ? at.month
      : whole || !at.year
        ? ''
        : inYear.at(-1)!.slice(5);
  const from = month ? `${at.year}-${month}` : inYear[0]!;
  const to = month ? from : inYear.at(-1)!;
  const period: PayPeriod = {
    year: at.year,
    month,
    from,
    to,
    one: !!month,
    title: month
      ? monthText(from)
      : at.year
        ? t('pay.w.year_of', { year: at.year })
        : t('pay.w.all_time'),
  };
  const node = (
    <>
      <select
        data-pay-year=""
        aria-label={t('pay.w.year')}
        className={`${inputClass({ full: false })} max-w-[190px]`}
        value={at.year}
        onChange={(e) => set({ year: e.target.value, month })}
      >
        {all ? <option value="">{t('pay.w.all_years')}</option> : null}
        {[...new Set(months.map((m) => m.slice(0, 4)))].reverse().map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
      {at.year ? (
        <select
          data-pay-month=""
          aria-label={t('pay.w.month')}
          className={`${inputClass({ full: false })} max-w-[190px]`}
          value={month}
          onChange={(e) => set({ year: at.year, month: e.target.value })}
        >
          {whole ? <option value="">{t('pay.w.whole_year')}</option> : null}
          {[...inYear].reverse().map((m) => (
            <option key={m} value={m.slice(5)}>
              {monthTitle(m).split(' ')[0]}
            </option>
          ))}
        </select>
      ) : null}
    </>
  );
  return {
    period,
    node,
    setMonth: (m: YearMonth) => set({ year: m.slice(0, 4), month: m.slice(5) }),
  };
}
