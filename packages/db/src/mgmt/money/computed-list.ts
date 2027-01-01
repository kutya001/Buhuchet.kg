import type { ListColumnType, ListQuery, ListSort } from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../client';
import { listWhere } from '../../list';
import { rowList, rowListExport, rowListPage, rowListValues, type RowColumn } from '../../row-list';

/*
 * Списки «Учёта» по посчитанным строкам (операции, долги поставщикам, остатки счетов) — поверх общего
 * `rowList`: столбец описан одним местом, где и значение, и подпись на экране.
 */

type Cell = string | number | null | undefined;

export interface ComputedColumn<R> {
  key: string;
  type: ListColumnType;
  /** Ключ словаря: заголовок в Excel. */
  label: string;
  val: (row: R) => Cell;
  /** Текст на экране, если он не само значение. */
  text?: (row: R) => string;
  total?: boolean;
}

const SQL_TYPES = {
  text: 'text',
  enum: 'text',
  int: 'bigint',
  money: 'bigint',
  date: 'date',
  datetime: 'timestamptz',
} as const satisfies Record<ListColumnType, RowColumn['sqlType']>;

/** Значение ячейки: пустая дата и пустое число — null, пустой текст — ''. */
const cell = (type: ListColumnType, v: Cell) =>
  type === 'text' || type === 'enum' ? String(v ?? '') : v === '' ? null : (v ?? null);

export function computedList<R extends { id: string }>(
  rows: readonly R[],
  columns: readonly ComputedColumn<R>[],
  defaultSort: ListSort | null,
) {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const list = rowList(
    rows,
    Object.fromEntries(
      columns.map((c): [string, RowColumn] => [
        c.key,
        {
          type: c.type,
          label: c.label,
          sqlType: SQL_TYPES[c.type],
          ...(c.text ? { display: `${c.key}_text` } : {}),
        },
      ]),
    ),
    (row, key) => {
      const c = byKey.get(key);
      return c ? cell(c.type, c.val(row)) : byKey.get(key.replace(/_text$/, ''))!.text!(row);
    },
  );
  const totals = Object.fromEntries(
    Object.entries(list.columns).map(([k, c]) => [
      k,
      byKey.get(k)!.total ? { ...c, total: true } : c,
    ]),
  );
  const shown = { ...list, columns: totals };
  return {
    page: (tx: Tx, query: ListQuery) => rowListPage(tx, shown, query, defaultSort),
    /** Все строки под фильтрами и поиском — для «Статистики». */
    async filtered(tx: Tx, query: Pick<ListQuery, 'filters' | 'search'>): Promise<R[]> {
      const where = listWhere(shown.columns, query.filters, query.search);
      if (!where) return [...rows];
      const found = await tx
        .select({ n: sql<number>`"r"."_n"` })
        .from(shown.source)
        .where(where);
      return found.map((r) => rows[r.n]!);
    },
    values: (tx: Tx, key: string, q?: string) => rowListValues(tx, shown, key, q),
    export: (tx: Tx, query: ListQuery, keys: readonly string[]) =>
      rowListExport(tx, shown, query, keys, defaultSort),
  };
}

/** Дополнительные столбцы строки — по ключам столбцов, как пойдут на экран. */
export const extraOf = <R>(
  row: R,
  columns: readonly ComputedColumn<R>[],
): Record<string, string | number | null> =>
  Object.fromEntries(
    columns.map((c) => [c.key, c.text ? c.text(row) : (cell(c.type, c.val(row)) ?? null)]),
  );
