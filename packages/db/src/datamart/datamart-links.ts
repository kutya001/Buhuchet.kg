import type { ListQuery, ListSort } from '@buhuchet/domain';
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import {
  selectListExport,
  selectListPage,
  selectListValues,
  type ListColumns,
  type ListFrom,
} from '../list';

/*
 * Список «Витрина данных» → «Ссылки» (доработки 11.12.2026: дашборды в Витрине данных и просмотр по
 * ссылке, блок 5, пункт 1; блок 6, пункт 3; этап 1; прототип v207 `renderDmLinks`): строки считает API
 * (`dmLinkList` + подписи), отбор, порядок, значения фильтров и «В Excel» — общий слой списков, как у
 * «API Токенов».
 */

/** Строка списка ссылок: значения и подписи, как на экране. */
export interface DmLinkGridRow {
  id: string;
  name: string;
  notify: boolean;
  tplName: string;
  /** «Все контрагенты» или название закреплённого. */
  cpText: string;
  pinned: boolean;
  state: string;
  stateText: string;
  stateRank: number;
  till: string;
  lastAt: string | null;
  lastName: string | null;
  n30: number;
  byName: string;
  createdAt: string;
  /** Организация — столбец «Организация» вкладки Админки (блок 6, пункт 3). */
  orgName: string;
}

const field = (key: string) => sql.raw(`"r"."${key}"`);

const LINK_DEFS = [
  'id uuid',
  'name text',
  'notify boolean',
  'tpl_name text',
  'cp_text text',
  'pinned boolean',
  'state text',
  'state_text text',
  'state_rank integer',
  'till date',
  'last_at timestamptz',
  'last_name text',
  'n30 integer',
  'by_name text',
  'created_at timestamptz',
  'org_name text',
].join(', ');

function linkRecordset(rows: readonly DmLinkGridRow[]): SQL {
  const json = rows.map((r) => ({
    id: r.id,
    name: r.name,
    notify: r.notify,
    tpl_name: r.tplName,
    cp_text: r.cpText,
    pinned: r.pinned,
    state: r.state,
    state_text: r.stateText,
    state_rank: r.stateRank,
    till: r.till,
    last_at: r.lastAt,
    last_name: r.lastName,
    n30: r.n30,
    by_name: r.byName,
    created_at: r.createdAt,
    org_name: r.orgName,
  }));
  return sql`jsonb_to_recordset(${JSON.stringify(json)}::jsonb) as r(${sql.raw(LINK_DEFS)})`;
}

/** Столбцы списка «Ссылки» (прототип grid `dm-links`): ключи — как у столбцов экрана. */
export const DM_LINK_COLUMNS: ListColumns = {
  name: { type: 'text', label: 'dm.lnk.col.name', value: field('name') },
  tpl: { type: 'enum', label: 'dm.lnk.col.tpl', value: field('tpl_name') },
  cp: { type: 'text', label: 'dm.lnk.col.cp', value: field('cp_text') },
  st: {
    type: 'enum',
    label: 'dm.lnk.col.st',
    value: field('state'),
    display: field('state_text'),
    sort: { value: field('state_rank'), text: false },
  },
  till: { type: 'date', label: 'dm.lnk.col.till', value: field('till') },
  last: {
    type: 'datetime',
    label: 'dm.lnk.col.last',
    value: field('last_at'),
    searchDisplay: sql`concat_ws(' ', to_char(${field('last_at')} at time zone 'Asia/Bishkek', 'DD.MM.YYYY HH24:MI'), ${field('last_name')})`,
  },
  n30: { type: 'int', label: 'dm.lnk.col.n30', value: field('n30') },
  by: { type: 'text', label: 'dm.lnk.col.by', value: field('by_name') },
  at: { type: 'datetime', label: 'dm.lnk.col.at', value: field('created_at') },
};

/** Вкладка «Ссылки» Админки: тот же список и «Организация» (прототип `adm&&{key:'org'}`). */
export const DM_ADMIN_LINK_COLUMNS: ListColumns = {
  ...DM_LINK_COLUMNS,
  org: { type: 'enum', label: 'dm.lnk.col.org', value: field('org_name') },
};

const columnsOf = (admin: boolean) => (admin ? DM_ADMIN_LINK_COLUMNS : DM_LINK_COLUMNS);

/** Сначала новые (прототип `sort: {key: 'at', dir: -1}`). */
const LINK_SORT: ListSort = { key: 'at', dir: 'desc' };
const LINK_NATURAL = [field('name')];

const fromOf =
  (tx: Tx, source: SQL): ListFrom =>
  (fields) =>
    tx.select(fields).from(source).$dynamic();

const mustDate = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
const asDate = (v: unknown): Date | null => (v === null || v === undefined ? null : mustDate(v));

export interface DmLinkPageRow {
  id: string;
  name: string;
  notify: boolean;
  tplName: string;
  cpText: string;
  pinned: boolean;
  state: string;
  till: string;
  lastAt: Date | null;
  lastName: string | null;
  n30: number;
  byName: string;
  createdAt: Date;
}

/** Страница списка ссылок (`admin` — со столбцом «Организация»). */
export function listDmLinksPage(
  tx: Tx,
  rows: readonly DmLinkGridRow[],
  query: ListQuery,
  admin = false,
) {
  const source = linkRecordset(rows);
  return selectListPage({
    query,
    columns: columnsOf(admin),
    natural: LINK_NATURAL,
    defaultSort: LINK_SORT,
    scope: undefined,
    select: ({ window, where, orderBy, limit, offset }) =>
      tx
        .select({
          id: sql<string>`${field('id')}`,
          name: sql<string>`${field('name')}`,
          notify: sql<boolean>`${field('notify')}`,
          tplName: sql<string>`${field('tpl_name')}`,
          cpText: sql<string>`${field('cp_text')}`,
          pinned: sql<boolean>`${field('pinned')}`,
          state: sql<string>`${field('state')}`,
          till: sql<string>`${field('till')}::text`,
          lastAt: sql<Date | null>`${field('last_at')}`.mapWith((v) => asDate(v)),
          lastName: sql<string | null>`${field('last_name')}`,
          n30: sql<number>`${field('n30')}`,
          byName: sql<string>`${field('by_name')}`,
          createdAt: sql<Date>`${field('created_at')}`.mapWith((v) => mustDate(v)),
          ...window,
        })
        .from(source)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    from: fromOf(tx, source),
  });
}

export function listDmLinkValues(
  tx: Tx,
  rows: readonly DmLinkGridRow[],
  key: string,
  q?: string,
  admin = false,
) {
  return selectListValues({
    columns: columnsOf(admin),
    key,
    scope: undefined,
    from: fromOf(tx, linkRecordset(rows)),
    q,
  });
}

export function exportDmLinks(
  tx: Tx,
  rows: readonly DmLinkGridRow[],
  query: ListQuery,
  keys: readonly string[],
) {
  return selectListExport({
    query,
    columns: DM_LINK_COLUMNS,
    keys,
    natural: LINK_NATURAL,
    defaultSort: LINK_SORT,
    scope: undefined,
    from: fromOf(tx, linkRecordset(rows)),
  });
}
