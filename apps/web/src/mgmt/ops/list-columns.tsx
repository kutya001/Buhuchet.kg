'use client';

import {
  formatDateRu,
  formatSom,
  type ListColumnType,
  type ListSort,
  type UiTextKey,
} from '@buhuchet/domain';
import type { ExtraCells } from '@buhuchet/shared';
import type { GridColumn } from '@buhuchet/ui';
import type { Translate } from '../../l10n/translate';

/* Столбцы списков денег фирмы: обычные и дополнительные — сначала скрыты (О2, О7). */

export const DATE_DESC: ListSort = { key: 'd', dir: 'desc' };
export const NAME_ASC: ListSort = { key: 'name', dir: 'asc' };

/** Дополнительный столбец: значение пришло готовым в `extra`. */
export const extraColumn = <R extends { extra: ExtraCells }>(
  t: Translate,
  key: string,
  label: UiTextKey,
  type: ListColumnType,
  o: { width?: number; total?: boolean } = {},
): GridColumn<R> => ({
  key,
  label: t(label),
  type,
  width: o.width ?? (type === 'money' ? 150 : type === 'date' ? 130 : 170),
  ...(o.total ? { total: (v: number) => formatSom(v) } : {}),
  text: (r) => {
    const v = r.extra[key];
    if (v === null || v === undefined || v === '') return '';
    if (type === 'money') return formatSom(Number(v));
    if (type === 'date') return formatDateRu(String(v));
    return String(v);
  },
});

/** Контрагент, поставщик и — только с «Видеть зарплату всех» — сотрудник. */
const SHARED: readonly (readonly [string, UiTextKey, ListColumnType])[] = [
  ['c_inn', 'mac.c_inn', 'text'],
  ['c_ph', 'mac.c_ph', 'text'],
  ['c_resp', 'mac.c_resp', 'enum'],
  ['c_form', 'mac.c_form', 'enum'],
  ['c_reg', 'mac.c_reg', 'enum'],
  ['c_ctr', 'mac.c_ctr', 'text'],
  ['c_last', 'mac.c_last', 'date'],
  ['s_inn', 'mac.s_inn', 'text'],
  ['s_ph', 'mac.s_ph', 'text'],
  ['s_rq', 'mac.s_rq', 'text'],
  ['s_last', 'mac.s_last', 'date'],
];
const PERSON: typeof SHARED = [
  ['e_post', 'mac.e_post', 'text'],
  ['e_role', 'mac.e_role', 'enum'],
  ['e_kind', 'mac.e_kind', 'enum'],
  ['e_ph', 'mac.e_ph', 'text'],
  ['e_rq', 'mac.e_rq', 'text'],
];
export const sharedExtraColumns = <R extends { extra: ExtraCells }>(
  t: Translate,
  payView: boolean,
): GridColumn<R>[] =>
  [...SHARED, ...(payView ? PERSON : [])].map(([key, label, type]) =>
    extraColumn<R>(t, key, label, type),
  );
