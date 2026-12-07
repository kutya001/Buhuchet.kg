import {
  TDOC_COLUMNS,
  TDOC_SORT,
  type ListColumnType,
  type ListQuery,
  type TdocList,
} from '@buhuchet/domain';
import type { Tx } from '../client';
import {
  rowList,
  rowListExport,
  rowListPage,
  rowListValues,
  type RowColumn,
  type RowList,
} from '../row-list';

// Админка → «Документация платформы» (доработки 29.11.2026, блоки 2–5; прототип v170 admin/techdocs-db.js):
// списки «Таблицы», «Все поля», «Значения полей», «Функции базы» и «Модули». Строк в базе нет — их
// собирает API из описания базы и снимка API (techdocs-source.ts) и отдаёт общему механизму списков
// одним параметром (`jsonb_to_recordset`): поиск, фильтры, сортировка, группы и выгрузка — как у всех.

/** Строка списка: значения столбцов по ключам, подписи кодов (`<ключ>_t`), числа порядка, текст поиска `_q`. */
export interface TdocRow {
  id: string;
  values: Readonly<Record<string, string | number | null>>;
}

const SQL_TYPE: Readonly<Partial<Record<ListColumnType, RowColumn['sqlType']>>> = {
  int: 'integer',
  datetime: 'timestamptz',
};

/** Столбцы списка из домена (`TDOC_COLUMNS`). */
export function tdocRowColumns(list: TdocList): Record<string, RowColumn> {
  const defs: Record<string, RowColumn> = {};
  for (const c of TDOC_COLUMNS[list]) {
    defs[c.key] = {
      type: c.type,
      label: c.label,
      sqlType: SQL_TYPE[c.type] ?? 'text',
      ...(c.sortBy ? { sortBy: { key: c.sortBy, sqlType: 'integer' as const } } : {}),
      ...(c.search ? { searchAlso: '_q' } : {}),
      ...(c.coded ? { display: `${c.key}_t` } : {}),
    };
  }
  return defs;
}

const listOf = (list: TdocList, rows: readonly TdocRow[]): RowList<TdocRow> =>
  rowList(rows, tdocRowColumns(list), (r, k) => r.values[k] ?? null);

/** Страница списка. */
export function listTdocPage(tx: Tx, list: TdocList, rows: readonly TdocRow[], query: ListQuery) {
  return rowListPage(tx, listOf(list, rows), query, TDOC_SORT[list]);
}

/** Значения столбца для фильтра-галочек; `q` — «Найти значение». */
export function listTdocValues(
  tx: Tx,
  list: TdocList,
  rows: readonly TdocRow[],
  key: string,
  q?: string,
) {
  return rowListValues(tx, listOf(list, rows), key, q);
}

/** Список для «В Excel»: все строки под поиском и фильтрами, столбцы `keys`. */
export function exportTdoc(
  tx: Tx,
  list: TdocList,
  rows: readonly TdocRow[],
  query: ListQuery,
  keys: readonly string[],
) {
  return rowListExport(tx, listOf(list, rows), query, keys, TDOC_SORT[list]);
}
