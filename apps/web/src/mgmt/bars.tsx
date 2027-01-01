'use client';

import { chartStep, type YearMonth } from '@buhuchet/domain';
import { useT } from '../l10n/provider';
import { BAR_IN, BAR_OUT, monthShort, monthTitle, shortSom, whole } from './look';

/** Столбики по месяцам: у каждого приход и расход (прототип `maBars`), нажатие — этот месяц. */
export function MonthBars({
  months,
  income,
  expense,
  legend,
  onPick,
}: {
  months: readonly YearMonth[];
  income: readonly number[];
  expense: readonly number[];
  legend: { in: string; out: string };
  onPick: (month: YearMonth) => void;
}) {
  const t = useT();
  const max = Math.max(100, ...income, ...expense);
  const step = chartStep(max);
  const top = Math.ceil(max / step) * step;
  const lines = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i);
  const at = (i: number) => `${(i / (lines.length - 1)) * 100}%`;
  const height = (v: number) => `${(Math.max(0, v) / top) * 100}%`;
  return (
    <div data-month-bars="">
      <div className="flex gap-4 text-[12.5px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <i className={`h-2.5 w-2.5 rounded-[3px] ${BAR_IN}`} />
          {legend.in}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className={`h-2.5 w-2.5 rounded-[3px] ${BAR_OUT}`} />
          {legend.out}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-[52px_minmax(0,1fr)] grid-rows-[170px_auto] gap-x-2 gap-y-1.5 max-md:grid-cols-[44px_minmax(0,1fr)]">
        <div aria-hidden="true" className="relative text-[11.5px] text-muted">
          {lines.map((i) => (
            <span
              key={i}
              className="absolute right-0 translate-y-1/2 whitespace-nowrap"
              style={{ bottom: at(i) }}
            >
              {i ? shortSom(t, i * step) : 0}
            </span>
          ))}
        </div>
        <div className="relative flex border-b border-line-strong">
          {lines.map((i) => (
            <i
              key={i}
              className="absolute right-0 left-0 h-px bg-line opacity-70"
              style={{ bottom: at(i) }}
            />
          ))}
          {months.map((m, i) => {
            const text = t('mar.bars.tip', {
              month: monthTitle(m),
              inName: legend.in,
              in: whole(income[i] ?? 0),
              outName: legend.out,
              out: whole(expense[i] ?? 0),
            });
            return (
              <button
                key={m}
                type="button"
                data-bar-month={m}
                title={text}
                aria-label={text}
                className="relative flex h-full min-w-0 flex-1 cursor-pointer items-end justify-center gap-0.5 border-0 bg-transparent p-0 hover:bg-row-hover"
                onClick={() => onPick(m)}
              >
                <b
                  className={`w-[min(18px,34%)] rounded-t ${BAR_IN}`}
                  style={{ height: height(income[i] ?? 0) }}
                />
                <b
                  className={`w-[min(18px,34%)] rounded-t ${BAR_OUT}`}
                  style={{ height: height(expense[i] ?? 0) }}
                />
              </button>
            );
          })}
        </div>
        <div aria-hidden="true" className="col-start-2 flex text-[11.5px] text-muted">
          {months.map((m) => (
            <span key={m} className="min-w-0 flex-1 text-center">
              {monthShort(m)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
