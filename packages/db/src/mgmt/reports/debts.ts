import {
  addMonths,
  debtGroups,
  debtSide,
  firmDebts,
  firmMoveTextKey,
  monthOf,
  type DebtRow,
  type IsoDate,
  type ListQuery,
  type Translate,
  type Tyiyn,
} from '@buhuchet/domain';
import { and, desc, inArray, isNull } from 'drizzle-orm';
import type { Tx } from '../../client';
import { firmMoves } from '../../schema';
import {
  CONTRACTOR_EXTRA_KEYS,
  contractorExtras,
  PERSON_EXTRA_KEYS,
  personExtras,
  SUPPLIER_EXTRA_KEYS,
  supplierExtras,
  type ExtraCells,
} from '../extra-columns';
import { visibleClients } from '../money/views';
import { computedList, extraOf, type ComputedColumn } from '../money/computed-list';
import { loadFirmBook, type FirmBookOptions } from './book';
import type { EntryView, MgmtTargetView } from './calendar';
import { extraColumns } from './columns';

/*
 * «Долги» (доработки 01.01.2027, И5, О6, О7; прототип v229 modules/mgmt-main.js — `renderMaDebt`): четыре
 * карточки, таблица «кто — за что — сколько» и список просроченного. Имена сотрудников — только с «Видеть
 * зарплату всех»: без него домен отдаёт их одной суммой.
 */

type DebtOptions = Omit<FirmBookOptions, 'until'>;

function debtItem(x: DebtRow, t: Translate) {
  return {
    kind: x.kind,
    kindName: t(`mar.debt.k.${x.kind}`),
    who: x.who,
    note: x.note,
    due: x.due,
    sum: x.sum,
    late: x.late,
    target: x.ref satisfies MgmtTargetView | null,
  };
}
type DebtItem = ReturnType<typeof debtItem>;
const oldestFirst = (a: DebtRow, b: DebtRow) => b.late - a.late || b.sum - a.sum;

export async function firmDebtSummary(tx: Tx, o: DebtOptions) {
  const book = await loadFirmBook(tx, o);
  const rows = firmDebts(book, o.t);
  const card = (side: 'in' | 'out') => {
    const own = rows.filter((x) => x.side === side);
    const late = own.filter((x) => x.late > 0).sort(oldestFirst);
    const { sum, overdue } = debtSide(rows, side);
    return {
      sum,
      people: new Set(own.map((x) => x.whoKey)).size,
      overdue,
      oldest: late[0]?.late ?? 0,
      late: late.map((x) => debtItem(x, o.t)),
    };
  };
  const last = addMonths(monthOf(o.today), -1);
  const pay = book.pay.find((p) => p.month === last);
  return {
    today: o.today,
    in: card('in'),
    out: card('out'),
    payWaits: pay && !pay.approved && pay.people > 0 && !book.closed.has(last) ? last : null,
  };
}

/** «Займы»: из чего сложился остаток долга по займам (прототип `maDebts` → `maListDlg('Займы')`). */
export async function firmLoans(tx: Tx, o: { t: Translate }): Promise<EntryView[]> {
  const rows = await tx
    .select()
    .from(firmMoves)
    .where(and(inArray(firmMoves.kind, ['loan+', 'loan-']), isNull(firmMoves.deletedAt)))
    .orderBy(desc(firmMoves.movedOn), desc(firmMoves.createdAt));
  return rows.map((v) => ({
    id: v.id,
    title: o.t(firmMoveTextKey(v.kind)),
    hint: v.note,
    date: v.movedOn,
    sum: v.kind === 'loan+' ? v.amount : -v.amount,
    target: { kind: 'move', id: v.id },
  }));
}

interface DebtView {
  id: string;
  side: 'in' | 'out';
  who: string;
  kind: string;
  note: string;
  sum: Tyiyn;
  late: number;
  due: IsoDate | null;
  count: number;
  ages: { a0: Tyiyn; a1: Tyiyn; a2: Tyiyn; a3: Tyiyn };
  items: DebtItem[];
  cells: ExtraCells;
}

const AGES = ['a0', 'a1', 'a2', 'a3'] as const;
/** Скрытые столбцы (О7); сотрудника — только с «Видеть зарплату всех». */
const debtHidden = (payView: boolean): ComputedColumn<DebtView>[] =>
  extraColumns<DebtView>([
    ...CONTRACTOR_EXTRA_KEYS,
    ...SUPPLIER_EXTRA_KEYS,
    ...(payView ? PERSON_EXTRA_KEYS : []),
  ]);
const debtColumns = (
  o: DebtOptions & { side: 'in' | 'out' | 'all' },
): ComputedColumn<DebtView>[] => [
  ...(o.side === 'all'
    ? [
        {
          key: 'side',
          type: 'enum',
          label: 'mar.debt.col.side',
          val: (x) => x.side,
          text: (x) => o.t(x.side === 'in' ? 'mar.debt.in' : 'mar.debt.out'),
        } satisfies ComputedColumn<DebtView>,
      ]
    : []),
  { key: 'who', type: 'text', label: 'mar.col.who', val: (x) => x.who },
  { key: 'kind', type: 'enum', label: 'mar.debt.col.kind', val: (x) => x.kind },
  // «Всего» складывает только одну сторону: «вам» и «вы» вместе ничего не значат.
  {
    key: 'sum',
    type: 'money',
    label: 'mar.debt.col.sum',
    val: (x) => x.sum,
    total: o.side !== 'all',
  },
  { key: 'late', type: 'int', label: 'mar.debt.col.late', val: (x) => x.late },
  ...AGES.map((k): ComputedColumn<DebtView> => ({
    key: k,
    type: 'money',
    label: `mar.debt.${k}`,
    val: (x) => x.ages[k],
    total: o.side !== 'all',
  })),
  { key: 'due', type: 'date', label: 'mar.debt.col.due', val: (x) => x.due },
  { key: 'count', type: 'int', label: 'mar.debt.col.count', val: (x) => x.count },
  ...debtHidden(o.payView),
];

export interface DebtListOptions extends DebtOptions {
  side: 'in' | 'out' | 'all';
}

async function debtList(tx: Tx, o: DebtListOptions) {
  const book = await loadFirmBook(tx, o);
  const groups = debtGroups(
    firmDebts(book, o.t).filter((x) => o.side === 'all' || x.side === o.side),
  );
  /** Кто: «c:» — контрагент, «s:» — поставщик, «e:» — сотрудник. */
  const idOf = (key: string, kind: string) =>
    key.startsWith(`${kind}:`) ? key.slice(2) || null : null;
  const keys = groups.map((g) => g.items[0]!.whoKey);
  const contractors = await contractorExtras(
    tx,
    await visibleClients(
      tx,
      keys.map((k) => idOf(k, 'c')),
      o.clients,
    ),
    o.t,
  );
  const suppliers = await supplierExtras(
    tx,
    keys.map((k) => idOf(k, 's')),
  );
  const people = o.payView
    ? await personExtras(
        tx,
        keys.map((k) => idOf(k, 'e')),
        o.today,
        o.t,
      )
    : new Map<string, ExtraCells>();
  return computedList(
    groups.map((g, i): DebtView => {
      const id = keys[i]!.slice(2);
      const items = [...g.items].sort(oldestFirst);
      return {
        id: g.id,
        side: g.side,
        who: g.who,
        kind: o.t(`mar.debt.k.${g.kind}`),
        note:
          items.length === 1
            ? items[0]!.note
            : o.t('mar.debt.records', { count: String(items.length) }),
        sum: g.sum,
        late: g.late,
        due: items.reduce<IsoDate | null>((a, x) => (x.due && (!a || x.due < a) ? x.due : a), null),
        count: items.length,
        ages: g.ages,
        items: items.map((x) => debtItem(x, o.t)),
        cells: {
          ...(contractors.get(id) ?? {}),
          ...(suppliers.get(id) ?? {}),
          ...(people.get(id) ?? {}),
        },
      };
    }),
    debtColumns(o),
    { key: 'late', dir: 'desc' },
  );
}

export async function listFirmDebts(tx: Tx, o: DebtListOptions, query: ListQuery) {
  const page = await (await debtList(tx, o)).page(tx, query);
  const hidden = debtHidden(o.payView);
  return { ...page, rows: page.rows.map((x) => ({ ...x, extra: extraOf(x, hidden) })) };
}
export const firmDebtValues = async (tx: Tx, o: DebtListOptions, key: string, q?: string) =>
  (await debtList(tx, o)).values(tx, key, q);
export const exportFirmDebts = async (
  tx: Tx,
  o: DebtListOptions,
  query: ListQuery,
  keys: readonly string[],
) => (await debtList(tx, o)).export(tx, query, keys);
