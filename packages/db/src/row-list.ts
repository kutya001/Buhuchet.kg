import type { ListQuery, ListSort } from '@buhuchet/domain';
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from './client';
import {
  selectListExport,
  selectListPage,
  selectListValues,
  type ListColumn,
  type ListColumns,
  type ListFrom,
} from './list';

/* ───────────── Списки из посчитанных строк ───────────── */

type SqlType = 'text' | 'integer' | 'bigint' | 'real' | 'date' | 'timestamptz' | 'boolean';

/** Столбец списка из посчитанных строк: тип, подпись, тип в SQL и поле сортировки. */
export interface RowColumn {
  type: ListColumn['type'];
  label: string;
  sqlType: SqlType;
  /** Сортировать по другому полю строки (число, порядок), а не по тексту столбца. */
  sortBy?: { key: string; sqlType: SqlType };
  /** Искать ещё и по другому полю строки (название — и по описанию, прототип `searchText`). */
  searchAlso?: string;
  /** Значение — код, на экране — подпись из другого поля строки (фильтр — по коду, поиск — по подписи). */
  display?: string;
}

/** Поле строки `jsonb_to_recordset`: имена — постоянные, не ввод пользователя. */
const field = (key: string) => sql.raw(`"r"."${key}"`);

export interface RowList<R extends { id: string }> {
  rows: readonly R[];
  source: SQL;
  columns: ListColumns;
}

/**
 * Строки, посчитанные в коде, одним параметром запроса (`jsonb_to_recordset`): поиск, фильтры,
 * сортировка, группы и выгрузка — общим механизмом списков (как «Уровни сотрудников»).
 */
export function rowList<R extends { id: string }>(
  rows: readonly R[],
  defs: Readonly<Record<string, RowColumn>>,
  cell: (row: R, key: string) => unknown,
): RowList<R> {
  const keys = Object.keys(defs);
  const records = rows.map((r, n) => {
    const out: Record<string, unknown> = { id: r.id, _n: n };
    for (const k of keys) {
      out[k] = cell(r, k);
      const by = defs[k]!.sortBy;
      if (by) out[by.key] = cell(r, by.key);
      const also = defs[k]!.searchAlso;
      if (also) out[also] = cell(r, also);
      const shown = defs[k]!.display;
      if (shown) out[shown] = cell(r, shown);
    }
    return out;
  });
  const types = new Map<string, SqlType>([
    ['id', 'text'],
    ['_n', 'integer'],
  ]);
  for (const k of keys) {
    types.set(k, defs[k]!.sqlType);
    const by = defs[k]!.sortBy;
    if (by) types.set(by.key, by.sqlType);
    const also = defs[k]!.searchAlso;
    if (also) types.set(also, 'text');
    const shown = defs[k]!.display;
    if (shown) types.set(shown, 'text');
  }
  const defsSql = [...types].map(([k, t]) => `"${k}" ${t}`).join(', ');
  const columns: Record<string, ListColumn> = {};
  for (const k of keys) {
    const d = defs[k]!;
    columns[k] = {
      type: d.type,
      label: d.label,
      value: field(k),
      ...(d.sortBy ? { sort: { value: field(d.sortBy.key), text: false } } : {}),
      ...(d.display ? { display: field(d.display) } : {}),
      ...(d.searchAlso
        ? {
            searchDisplay: sql`concat_ws(' ', ${field(d.display ?? k)}, ${field(d.searchAlso)})`,
          }
        : {}),
    };
  }
  return {
    rows,
    columns,
    source: sql`jsonb_to_recordset(${JSON.stringify(records)}::jsonb) as r(${sql.raw(defsSql)})`,
  };
}

/** Без сортировки по умолчанию (`null`) — порядок строк, как их посчитали (прототип `ordered`). */
const queryOf = (query: ListQuery, defaultSort: ListSort | null): ListQuery =>
  query.sort === undefined && defaultSort === null ? { ...query, sort: null } : query;

const fromOf =
  (tx: Tx, source: SQL): ListFrom =>
  (fields) =>
    tx.select(fields).from(source).$dynamic();

export async function rowListPage<R extends { id: string }>(
  tx: Tx,
  list: RowList<R>,
  query: ListQuery,
  defaultSort: ListSort | null,
) {
  const byId = new Map(list.rows.map((r) => [r.id, r]));
  const page = await selectListPage({
    query: queryOf(query, defaultSort),
    columns: list.columns,
    natural: [field('_n')],
    defaultSort,
    scope: undefined,
    select: ({ window, where, orderBy, limit, offset }) =>
      tx
        .select({ id: sql<string>`${field('id')}`, ...window })
        .from(list.source)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: fromOf(tx, list.source),
  });
  return { ...page, rows: page.rows.map((r) => byId.get(r.id)!) };
}

export function rowListValues<R extends { id: string }>(
  tx: Tx,
  list: RowList<R>,
  key: string,
  q?: string,
) {
  return selectListValues({
    columns: list.columns,
    key,
    scope: undefined,
    from: fromOf(tx, list.source),
    q,
  });
}

export function rowListExport<R extends { id: string }>(
  tx: Tx,
  list: RowList<R>,
  query: ListQuery,
  keys: readonly string[],
  defaultSort: ListSort | null,
) {
  return selectListExport({
    query: queryOf(query, defaultSort),
    columns: list.columns,
    keys,
    natural: [field('_n')],
    defaultSort,
    scope: undefined,
    from: fromOf(tx, list.source),
  });
}
