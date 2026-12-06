'use client';

import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';

/*
 * Поле месяца (аудит 06.12, Н-31). Прототип ставит `<input type="month">`, но Firefox и Safari на ПК
 * такого поля не знают и показывают пустую строку текста: месяц приходится набирать «2026-05» руками,
 * а «май 2026» не принимается. Где браузер поле знает (Chrome, Edge, телефоны), остаётся оно; где
 * нет — два списка «Месяц» и «Год» с тем же значением `YYYY-MM`, `min` и `max`. Тексты списков даёт
 * `MonthLabelsProvider` (оболочка — из словаря); без них — всегда обычное поле.
 */

export interface MonthLabels {
  /** Названия месяцев с января, 12 штук. */
  months: readonly string[];
  /** Подписи списков для чтения с экрана. */
  month: string;
  year: string;
}

const MonthLabelsContext = createContext<MonthLabels | null>(null);

export function MonthLabelsProvider({
  labels,
  children,
}: {
  labels: MonthLabels;
  children: ReactNode;
}) {
  return <MonthLabelsContext.Provider value={labels}>{children}</MonthLabelsContext.Provider>;
}

let nativeMonth: boolean | null = null;

/** Знает ли браузер `<input type="month">` (проверка один раз). */
export function monthInputSupported(): boolean {
  if (nativeMonth === null) {
    const probe = document.createElement('input');
    probe.setAttribute('type', 'month');
    // Незнакомый тип браузер заменяет на `text`; значение не месяца поле с выбором месяца не примет.
    probe.value = 'x';
    nativeMonth = probe.type === 'month' && probe.value === '';
  }
  return nativeMonth;
}

const noSubscribe = () => () => {};
// Сервер рисует обычное поле; списки появляются после загрузки, только где поле не работает.
const serverNative = () => true;

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** «2026-05» → [2026, 5]; не месяц — `null`. */
export function parseMonth(value: string | undefined): [number, number] | null {
  const m = value ? MONTH_RE.exec(value) : null;
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** [2026, 5] → «2026-05». */
export const monthValue = (year: number, month: number) =>
  `${year}-${String(month).padStart(2, '0')}`;

/**
 * Годы списка «Год»: от `min` до `max`; без границы — 10 лет назад и 5 вперёд от выбранного года или
 * `fallbackYear`; выбранный год — всегда в списке.
 */
export function monthYears(
  value: string,
  min: string | undefined,
  max: string | undefined,
  fallbackYear: number,
): number[] {
  const year = parseMonth(value)?.[0] ?? fallbackYear;
  let from = parseMonth(min)?.[0] ?? year - 10;
  let to = parseMonth(max)?.[0] ?? year + 5;
  if (from > to) [from, to] = [to, from];
  from = Math.min(from, year);
  to = Math.max(to, year);
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** Месяц `year-month` вне `min`…`max`. */
export function monthOutside(
  year: number,
  month: number,
  min: string | undefined,
  max: string | undefined,
): boolean {
  const v = monthValue(year, month);
  return (!!parseMonth(min) && v < min!) || (!!parseMonth(max) && v > max!);
}

/** Месяц, который выбрали в списке: подтянуть к границе, если вышел за неё. */
export function clampMonth(value: string, min: string | undefined, max: string | undefined) {
  if (parseMonth(min) && value < min!) return min!;
  if (parseMonth(max) && value > max!) return max!;
  return value;
}

type Rest = Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'value' | 'defaultValue' | 'onChange' | 'multiple' | 'size'
>;

export type MonthInputProps = Rest & {
  /** «YYYY-MM» или пусто. */
  value: string;
  onChange: (value: string) => void;
  min?: string | undefined;
  max?: string | undefined;
  /** Только чтение: обычное поле — `readOnly`, списки — недоступны. */
  readOnly?: boolean | undefined;
};

/** Выбор в списке «Месяц» года `year`: «—» — пусто, иначе месяц, подтянутый к границам. */
export function monthFromSelect(
  year: number,
  raw: string,
  min: string | undefined,
  max: string | undefined,
): string {
  const m = Number(raw);
  return m >= 1 && m <= 12 ? clampMonth(monthValue(year, m), min, max) : '';
}

/**
 * Выбор в списке «Год»: при выбранном месяце — тот же месяц нового года (подтянутый к границам);
 * без месяца — `null`: год ещё не значение и ждёт выбора месяца.
 */
export function monthFromYear(
  year: number,
  value: string,
  min: string | undefined,
  max: string | undefined,
): string | null {
  const parsed = parseMonth(value);
  return parsed ? clampMonth(monthValue(year, parsed[1]), min, max) : null;
}

/** Поле месяца `YYYY-MM`: обычное поле браузера или «Месяц» и «Год» списками. */
export function MonthInput({ value, onChange, min, max, className, ...rest }: MonthInputProps) {
  const labels = useContext(MonthLabelsContext);
  const native = useSyncExternalStore(noSubscribe, monthInputSupported, serverNative);

  if (native || !labels) {
    return (
      <input
        {...(rest as InputHTMLAttributes<HTMLInputElement>)}
        type="month"
        className={className}
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <MonthSelects
      {...rest}
      labels={labels}
      value={value}
      onChange={onChange}
      min={min}
      max={max}
      className={className}
    />
  );
}

/** Запасной вид поля месяца — «Месяц» и «Год» списками (браузер без `<input type="month">`). */
export function MonthSelects({
  labels,
  value,
  onChange,
  min,
  max,
  className,
  ...rest
}: MonthInputProps & { labels: MonthLabels }) {
  // Год без месяца ещё не значение: держим его, пока не выбран месяц.
  const [pendingYear, setPendingYear] = useState<number | null>(null);
  const parsed = parseMonth(value);
  const today = new Date().getFullYear();
  const fallbackYear = parseMonth(clampMonth(monthValue(today, 1), min, max))?.[0] ?? today;
  const year = parsed?.[0] ?? pendingYear ?? fallbackYear;
  const years = monthYears(value, min, max, year);
  const { id, disabled: off, readOnly, required, ...more } = rest;
  const disabled = off || readOnly;

  return (
    <span data-month-input="" className="flex min-w-0 gap-1.5">
      <select
        {...more}
        id={id}
        disabled={disabled}
        required={required}
        aria-label={rest['aria-label'] ?? labels.month}
        className={`${className ?? ''} min-w-0 flex-[3_1_0%]`}
        value={parsed ? String(parsed[1]) : ''}
        onChange={(e) => onChange(monthFromSelect(year, e.target.value, min, max))}
      >
        {!parsed || !required ? <option value="">—</option> : null}
        {labels.months.map((name, i) => (
          <option key={name} value={String(i + 1)} disabled={monthOutside(year, i + 1, min, max)}>
            {name}
          </option>
        ))}
      </select>
      <select
        disabled={disabled}
        aria-label={labels.year}
        className={`${className ?? ''} min-w-0 flex-[2_1_0%]`}
        value={String(year)}
        onChange={(e) => {
          const y = Number(e.target.value);
          setPendingYear(y);
          const next = monthFromYear(y, value, min, max);
          if (next !== null) onChange(next);
        }}
      >
        {years.map((y) => (
          <option key={y} value={String(y)}>
            {y}
          </option>
        ))}
      </select>
    </span>
  );
}
