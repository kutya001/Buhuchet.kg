'use client';

import {
  calendarView,
  formatDateRu,
  type CalendarView,
  type CalendarViewKind,
  type CalendarYearInfo,
  type IsoDate,
  type UiTextKey,
} from '@buhuchet/domain';
import { ProductionCalendarState } from '@buhuchet/shared';
import type { IconName, Pill } from '@buhuchet/ui';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useCallback, type ComponentProps } from 'react';
import { api, apiFailure } from '../api-client';
import type { Translate } from '../l10n/translate';

/*
 * Данные модуля «Производственный календарь» (доработки 23.12.2026, П2; прототип v215
 * modules/prod-cal.js): записи и годы приходят целиком, год, день и статистику считает домен
 * (`calendarView`, `calendarMonths`) — одни и те же функции на экране и на сервере.
 */

export const prodCalStateQuery = queryOptions({
  queryKey: ['production-calendar', 'state'],
  queryFn: async () => {
    const res = await api.api['production-calendar'].state.$get();
    if (!res.ok) throw await apiFailure(res);
    return ProductionCalendarState.parse(await res.json());
  },
  staleTime: 5 * 60_000,
});

/** После правки: календарь целиком, особые дни, план копирования и «История изменений». */
export function useProdCalRefresh() {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: ['production-calendar'] });
    void client.invalidateQueries({ queryKey: ['list', 'prodcal.days'] });
    void client.invalidateQueries({ queryKey: ['admin', 'pdicts'] });
  }, [client]);
}

export type { CalendarView };
export const viewOf = (state: ProductionCalendarState): CalendarView => calendarView(state);

/** Метка вида дня: цвет и значок (прототип `PCAL_K`). */
export const KIND_PILL: Readonly<
  Record<CalendarViewKind, { tone: ComponentProps<typeof Pill>['tone']; icon: IconName }>
> = {
  std: { tone: 'ok', icon: 'check' },
  short: { tone: 'warn', icon: 'clock' },
  sth: { tone: 'violet', icon: 'star' },
  wk: { tone: 'plain', icon: 'home' },
  hol: { tone: 'bad', icon: 'star' },
  mov: { tone: 'caution', icon: 'refresh' },
  off: { tone: 'caution', icon: 'home' },
  work: { tone: 'info', icon: 'briefcase' },
};

/** «1 992» и «165,3» — числа статистики без лишних нулей (прототип `pcalN`). */
export const numText = (n: number): string =>
  String(n)
    .replace('.', ',')
    .replace(/^(\d+)(\d{3})(?=,|$)/, '$1 $2');

/** «23 декабря 2026» (прототип `pcalLong`). */
export const longDate = (t: Translate, d: IsoDate): string =>
  `${Number(d.slice(8))} ${t(`rule.month_gen.${Number(d.slice(5, 7))}` as UiTextKey)} ${d.slice(0, 4)}`;

export const monthName = (t: Translate, month: number): string =>
  t(`report.month.${month}` as UiTextKey);

/** Название праздника без пояснения в скобках. */
export const plainName = (name: string): string => name.replace(/\s*\(.*$/, '');

export const isPreliminary = (name: string): boolean => /предварительн/.test(name);

/** «Приказ Министерства труда, социального обеспечения и миграции № 313 от 01.12.2026». */
export function orderText(t: Translate, y: CalendarYearInfo): string {
  if (!y.orderNo) return t('prodcal.src.order');
  return y.orderDate
    ? t('prodcal.src.order_no_date', { no: y.orderNo, date: formatDateRu(y.orderDate) })
    : t('prodcal.src.order_no', { no: y.orderNo });
}

/** Год из файла приказа: год с одними ручными отметками файлом не считается. */
export const loadedYear = (view: CalendarView, year: number): CalendarYearInfo | null => {
  const info = view.info(year);
  return info?.loaded ? info : null;
};

/** «Рабочий день» или «Нерабочий праздничный день, Нооруз» — вид дня с названием. */
export function dayText(t: Translate, view: CalendarView, d: IsoDate, join = ', '): string {
  const kind = t(`prodcal.kind.${view.kind(d)}`);
  const name = view.name(d);
  return name && name !== kind ? `${kind}${join}${name}` : kind;
}
