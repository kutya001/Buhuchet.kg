'use client';

import './mgmt.css';
import { chartStep, formatSom, monthLabel, type Tyiyn, type YearMonth } from '@buhuchet/domain';
import { useT } from '../l10n/provider';

/* Столбики по месяцам: у каждого месяца приход и расход рядом (прототип v229 maBars, MA_LEG). */

const monthShort = (m: YearMonth) => monthLabel(m).slice(0, 3).toLowerCase();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Подпись шкалы коротко: 1,2 млн, 40 тыс. */
function shortSom(t: ReturnType<typeof useT>, v: Tyiyn): string {
  const som = v / 100;
  const n = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');
  if (som >= 1_000_000) return t('ma.bar.mln', { n: n(som / 1_000_000) });
  if (som >= 1000) return t('ma.bar.k', { n: n(som / 1000) });
  return n(som);
}

/** Один столбец: приход и расход рядом, подпись под ним (пустая — место без подписи). */
export interface BarItem<K extends string> {
  key: K;
  in: Tyiyn;
  out: Tyiyn;
  /** Подсказка и имя для диктора. */
  text: string;
  label: string;
  /** Выходной или праздник: фон столбца. */
  tone?: 'off' | 'holiday';
}
const BAR_TONE = { off: 'bg-pane-alt', holiday: 'bg-danger-bg' } as const;

export function MonthBars({
  months,
  income,
  expense,
  legend,
  onPick,
}: {
  months: readonly YearMonth[];
  income: readonly Tyiyn[];
  expense: readonly Tyiyn[];
  legend: { in: string; out: string };
  onPick: (month: YearMonth) => void;
}) {
  const t = useT();
  return (
    <Bars
      attr="data-bar-month"
      legend={legend}
      onPick={onPick}
      items={months.map((month, i) => {
        const [inc, out] = [income[i] ?? 0, expense[i] ?? 0];
        return {
          key: month,
          in: inc,
          out,
          label: monthShort(month),
          text: t('ma.main.bar_label', {
            month: cap(monthLabel(month)),
            income: formatSom(inc),
            expense: formatSom(out),
            net: formatSom(inc - out),
          }),
        };
      })}
    />
  );
}

export function Bars<K extends string>({
  items,
  legend,
  onPick,
  attr,
}: {
  items: readonly BarItem<K>[];
  legend: { in: string; out: string };
  onPick: (key: K) => void;
  attr: 'data-bar-month' | 'data-bar-day';
}) {
  const t = useT();
  const max = Math.max(100, ...items.flatMap((x) => [x.in, x.out]));
  const step = chartStep(max);
  const top = Math.ceil(max / step) * step;
  const lines = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const height = (v: Tyiyn) => `${((Math.max(0, v) / top) * 100).toFixed(2)}%`;
  return (
    <div data-month-bars="">
      <div className="flex gap-4 text-[12.5px] text-muted">
        <span>
          <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-[3px] bg-[var(--bu-ma-in)]" />
          {legend.in}
        </span>
        <span>
          <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-[3px] bg-[var(--bu-ma-out)]" />
          {legend.out}
        </span>
      </div>
      <div className="mt-1.5 grid grid-cols-[52px_minmax(0,1fr)] grid-rows-[170px_auto] gap-x-2 gap-y-1.5 max-md:grid-cols-[44px_minmax(0,1fr)]">
        <div aria-hidden="true" className="relative text-[11.5px] text-muted">
          {lines.map((v) => (
            <span
              key={v}
              className="absolute right-0 translate-y-1/2 whitespace-nowrap"
              style={{ bottom: height(v) }}
            >
              {v ? shortSom(t, v) : 0}
            </span>
          ))}
        </div>
        <div className="relative flex border-b border-line-strong">
          {lines.map((v) => (
            <i
              key={v}
              aria-hidden="true"
              className="absolute inset-x-0 h-px bg-line opacity-70"
              style={{ bottom: height(v) }}
            />
          ))}
          {items.map((r) => (
            <button
              key={r.key}
              type="button"
              {...{ [attr]: r.key }}
              title={r.text}
              aria-label={r.text}
              onClick={() => onPick(r.key)}
              className={`relative flex h-full min-w-0 flex-[1_1_0] cursor-pointer items-end justify-center gap-0.5 border-0 p-0 hover:bg-row-hover ${r.tone ? BAR_TONE[r.tone] : 'bg-transparent'}`}
            >
              <b
                className="block w-[min(18px,34%)] rounded-t bg-[var(--bu-ma-in)]"
                style={{ height: height(r.in) }}
              />
              <b
                className="block w-[min(18px,34%)] rounded-t bg-[var(--bu-ma-out)]"
                style={{ height: height(r.out) }}
              />
            </button>
          ))}
        </div>
        <div aria-hidden="true" className="col-start-2 flex text-[11.5px] text-muted">
          {items.map((r) => (
            <span key={r.key} className="min-w-0 flex-[1_1_0] text-center">
              {r.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
