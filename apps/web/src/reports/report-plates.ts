import { addDays, OPEN_REPORT_STATUSES, type ListFilterValue } from '@buhuchet/domain';

/** Плашки «Сдано в этом месяце» и «К уплате за <месяц>» ставят фильтр на «Все отчёты» (адрес `?plate=`). */
export type PlateFilter = 'submitted' | 'to_pay' | 'acting';

export const isPlateFilter = (v: string | null): v is PlateFilter =>
  v === 'submitted' || v === 'to_pay' || v === 'acting';

/** Последний день месяца по его первому числу. */
export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return addDays(next, -1);
}

/** Фильтры плашки (прототип renderReports: `subm` — статус и дата сдачи, `sum` — срок оплаты). */
export function plateFilters(
  plate: PlateFilter,
  month: string,
  /** Кого вошедший замещает — для плашки «Замещаю». */
  acting: readonly string[] = [],
): Record<string, ListFilterValue> {
  if (plate === 'acting') {
    return {
      acting: { type: 'enum', vals: [...acting] },
      status: { type: 'enum', vals: [...OPEN_REPORT_STATUSES] },
    };
  }
  const range = { type: 'date' as const, from: month, to: monthEnd(month) };
  return plate === 'submitted'
    ? { status: { type: 'enum', vals: ['submitted'] }, submitted: range }
    : { payDue: range };
}
