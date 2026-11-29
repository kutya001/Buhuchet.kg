import { addMonths, type YearMonth } from '../common/months';
import {
  inMonthPlan,
  monthPlanItem,
  monthPlanQuick,
  reportMonth,
  type MonthPlanOptions,
  type MonthPlanQuick,
  type MonthPlanReport,
} from './month-plan';

/**
 * Обзор «Какие отчёты в каком месяце» вкладки «По месяцам» (доработки 29.11.2026, «Отчеты для сдачи»,
 * п. 3; прототип v176 `rmOvWin`, `rmOvHtml`): строки — виды отчётов, столбцы — 12 месяцев, в клетке —
 * сколько отчётов вида в месяце и сколько из них закрыто (сдано и оплачено) и просрочено. Месяц отчёта
 * и «закрыто» — то же правило «к сдаче и к оплате по месяцам» (`reportMonth`, `monthPlanItem`).
 */

/** Сколько месяцев в окне обзора и за сколько месяцев до текущего оно начинается. */
export const MONTH_OVERVIEW_SIZE = 12;
export const MONTH_OVERVIEW_BACK = 9;

/**
 * Окно из 12 месяцев (прототип `rmOvWin`): начинается за 9 месяцев до месяца, который сдаётся сейчас
 * (`now` — `currentPlanMonth`), и сдвигается так, чтобы выбранный месяц был виден.
 */
export function monthOverviewWindow(month: YearMonth, now: YearMonth): YearMonth[] {
  let from = addMonths(now, -MONTH_OVERVIEW_BACK);
  if (month < from) from = month;
  if (month > addMonths(from, MONTH_OVERVIEW_SIZE - 1))
    from = addMonths(month, -(MONTH_OVERVIEW_SIZE - 1));
  return Array.from({ length: MONTH_OVERVIEW_SIZE }, (_, i) => addMonths(from, i));
}

/** Клетка обзора: всего отчётов, закрыто (сдано и оплачено), с просрочкой. */
export type MonthOverviewCell = { n: number; done: number; late: number };

/** Цвет клетки (прототип `.rm-ob`): всё закрыто — `ok`, есть просрочка — `late`, иначе — `open`. */
export type MonthOverviewTone = 'ok' | 'late' | 'open';

export const monthOverviewTone = (c: MonthOverviewCell): MonthOverviewTone =>
  c.done === c.n ? 'ok' : c.late ? 'late' : 'open';

/** Отчёт для обзора: строка плана месяца и его вид. */
export type MonthOverviewReport = MonthPlanReport & {
  typeCode: string;
  typeShort: string;
  typeName: string;
  /** Место вида в каталоге: строки обзора идут в его порядке (прототип — порядок `RT`). */
  typeOrder: number;
};

export type MonthOverviewRow = {
  code: string;
  short: string;
  name: string;
  /** По месяцам окна; отчётов вида в месяце нет — `null`. */
  cells: (MonthOverviewCell | null)[];
};

export type MonthOverview = {
  months: YearMonth[];
  /** Только виды, у которых в окне есть хоть один отчёт; нет ни одного — блока нет. */
  rows: MonthOverviewRow[];
  /** Строка «Всего» по месяцам окна. */
  total: (MonthOverviewCell | null)[];
};

/**
 * Обзор месяцев окна. Отчёты — без прежних версий и «Не требуется» (`inMonthPlan`), с плашкой «Все /
 * Сдать / Уплатить» (`monthPlanQuick`, прототип `actQ`).
 */
export function monthOverview(
  reports: readonly MonthOverviewReport[],
  o: MonthPlanOptions & { months: readonly YearMonth[]; quick: MonthPlanQuick },
): MonthOverview {
  const at = new Map(o.months.map((m, i) => [m, i]));
  const by = new Map<string, { r: MonthOverviewReport; cells: (MonthOverviewCell | null)[] }>();
  for (const r of reports) {
    if (!inMonthPlan(r) || !monthPlanQuick(r, o.quick)) continue;
    const i = at.get(reportMonth(r));
    if (i === undefined) continue;
    const row = by.get(r.typeCode) ?? { r, cells: o.months.map(() => null) };
    by.set(r.typeCode, row);
    const c = (row.cells[i] ??= { n: 0, done: 0, late: 0 });
    const x = monthPlanItem(r, o);
    c.n += 1;
    if (x.submitDone && x.payDone) c.done += 1;
    if (x.late) c.late += 1;
  }
  const rows = [...by.values()]
    .sort((a, b) => a.r.typeOrder - b.r.typeOrder || (a.r.typeCode < b.r.typeCode ? -1 : 1))
    .map(({ r, cells }) => ({ code: r.typeCode, short: r.typeShort, name: r.typeName, cells }));
  const total = o.months.map((_, i) => {
    const c = { n: 0, done: 0, late: 0 };
    for (const row of rows) {
      const x = row.cells[i];
      if (!x) continue;
      c.n += x.n;
      c.done += x.done;
      c.late += x.late;
    }
    return c.n ? c : null;
  });
  return { months: [...o.months], rows, total };
}
