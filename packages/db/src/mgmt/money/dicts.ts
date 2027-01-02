import {
  categoryIcon,
  firmAccountMonth,
  firmBalance,
  firmExpenseLeft,
  firmExpenseOverdue,
  firmNameKey,
  firmSupplierAdvance,
  firmSupplierDebt,
  monthOf,
  type IsoDate,
  type Tyiyn,
} from '@buhuchet/domain';
import { and, asc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../client';
import { updateWithHistory, writeHistory } from '../../history';
import type { ListTexts } from '../../list';
import { contractors, firmCategories, firmPlan, firmRecurring, firmSuppliers } from '../../schema';
import { firmAccounts, type FirmAccountInfo } from './accounts';
import { ensureFirmBooks, firmOpenings } from './books';
import {
  auditColumns,
  auditOut,
  checkVersion,
  FIRM_ENTITIES,
  firmExpenseFacts,
  isUuid,
  lockFirmBooks,
  me,
  type FirmAudit,
  type FirmExpenseFacts,
} from './common';
import { computedList, extraOf, type ComputedColumn } from './computed-list';
import { FirmRefusedError } from './errors';
import { lastReconciliations, ledger } from './ledger';

/*
 * Справочники учёта (ТЗ «Доработки 01.01.2027», П3, П4, К2; прототип modules/mgmt-dict.js): поставщики,
 * статьи расходов, счета и касса. Дополнительные столбцы (О2, О7) сначала скрыты.
 */

const maxDate = (dates: readonly IsoDate[]): IsoDate | null =>
  dates.reduce<IsoDate | null>((a, d) => (!a || d > a ? d : a), null);

/* ───────────── Поставщики ───────────── */

export interface FirmSupplierData {
  id: string;
  version: number;
  name: string;
  inn: string;
  phone: string;
  requisites: string;
  note: string;
  debt: Tyiyn;
  advance: Tyiyn;
  overdue: Tyiyn;
  used: boolean;
  expenses: FirmExpenseFacts[];
  categories: string[];
  isContractor: boolean;
  audit: FirmAudit;
}

export async function firmSupplierRows(
  tx: Tx,
  today: IsoDate,
  id?: string,
  clients?: SQL | null,
): Promise<FirmSupplierData[]> {
  await ensureFirmBooks(tx, today);
  const rows = await tx
    .select({
      id: firmSuppliers.id,
      version: firmSuppliers.version,
      name: firmSuppliers.name,
      inn: firmSuppliers.inn,
      phone: firmSuppliers.phone,
      requisites: firmSuppliers.requisites,
      note: firmSuppliers.note,
      isContractor:
        clients === null
          ? sql<boolean>`false`
          : sql<boolean>`firm_suppliers.inn <> '' and exists (select 1 from contractors where contractors.inn = firm_suppliers.inn and ${clients ?? sql`true`})`,
      recurring: sql<boolean>`exists (select 1 from ${firmRecurring} r where r.supplier_id = firm_suppliers.id and r.deleted_at is null)`,
      // Удалённый расход тоже держит поставщика: в его истории остаётся, кому платили.
      used: sql<boolean>`exists (select 1 from firm_expenses e where e.supplier_id = firm_suppliers.id)`,
      ...auditColumns(firmSuppliers),
    })
    .from(firmSuppliers)
    .where(and(isNull(firmSuppliers.deletedAt), id ? eq(firmSuppliers.id, id) : undefined))
    .orderBy(asc(firmSuppliers.createdAt), asc(firmSuppliers.id));
  const [expenses, categories] = [
    await firmExpenseFacts(tx, id ? { supplierId: id } : {}),
    await tx.select({ id: firmCategories.id, name: firmCategories.name }).from(firmCategories),
  ];
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const bySupplier = new Map<string, FirmExpenseFacts[]>();
  for (const e of expenses)
    if (e.supplierId) bySupplier.set(e.supplierId, [...(bySupplier.get(e.supplierId) ?? []), e]);
  return rows.map((r) => {
    const list = bySupplier.get(r.id) ?? [];
    return {
      id: r.id,
      version: r.version,
      name: r.name,
      inn: r.inn,
      phone: r.phone,
      requisites: r.requisites,
      note: r.note,
      debt: firmSupplierDebt(list),
      advance: Math.max(0, firmSupplierAdvance(list)),
      overdue: firmSupplierDebt(list.filter((e) => firmExpenseOverdue(e, today))),
      used: r.used || r.recurring,
      expenses: list,
      categories: [...new Set(list.map((e) => categoryName.get(e.categoryId) ?? ''))],
      isContractor: r.isContractor,
      audit: auditOut(r),
    };
  });
}

/** Оплаты деньгами: зачёт аванса деньгами не был. */
const cashPays = (s: FirmSupplierData) =>
  s.expenses.flatMap((e) => e.payments.filter((p) => !p.fromAdvance));

const supplierExtra = (t: ListTexts): ComputedColumn<FirmSupplierData>[] => [
  {
    key: 'due',
    type: 'date',
    label: 'ma.sup.col.due',
    val: (s) =>
      s.expenses
        .filter((e) => e.dueOn && firmExpenseLeft(e) > 0)
        .map((e) => e.dueOn!)
        .sort()[0] ?? null,
  },
  {
    key: 'late',
    type: 'money',
    label: 'ma.sup.col.late',
    val: (s) => s.overdue,
    total: true,
  },
  {
    key: 'paid',
    type: 'money',
    label: 'ma.sup.col.paid',
    val: (s) => cashPays(s).reduce((a, p) => a + p.amount, 0),
    total: true,
  },
  {
    key: 'last',
    type: 'date',
    label: 'ma.sup.col.last',
    val: (s) => maxDate(cashPays(s).map((p) => p.date)),
  },
  { key: 'cnt', type: 'int', label: 'ma.sup.col.cnt', val: (s) => s.expenses.length },
  { key: 'cats', type: 'text', label: 'ma.sup.col.cats', val: (s) => s.categories.join(', ') },
  {
    key: 'iscp',
    type: 'enum',
    label: 'ma.sup.col.iscp',
    val: (s) => (s.isContractor ? 'yes' : 'no'),
    text: (s) => t(s.isContractor ? 'ma.yes' : 'ma.no'),
  },
];

/** «Поставщики»: по названию; дополнительные столбцы скрыты. */
export async function firmSupplierList(
  tx: Tx,
  today: IsoDate,
  t: ListTexts,
  /** Каких контрагентов видит сотрудник («Ещё и контрагент»): null — никаких. */
  clients?: SQL | null,
) {
  const rows = await firmSupplierRows(tx, today, undefined, clients);
  const extra = supplierExtra(t);
  return {
    list: computedList<FirmSupplierData>(
      rows,
      [
        { key: 'name', type: 'text', label: 'ma.sup.col.name', val: (s) => s.name },
        { key: 'inn', type: 'text', label: 'ma.sup.inn', val: (s) => s.inn },
        { key: 'phone', type: 'text', label: 'ma.sup.phone', val: (s) => s.phone },
        { key: 'rq', type: 'text', label: 'ma.sup.rq', val: (s) => s.requisites },
        { key: 'debt', type: 'money', label: 'ma.sup.col.debt', val: (s) => s.debt, total: true },
        {
          key: 'adv',
          type: 'money',
          label: 'ma.sup.col.adv',
          val: (s) => s.advance,
          total: true,
        },
        { key: 'note', type: 'text', label: 'ma.f.note', val: (s) => s.note },
        ...extra,
      ],
      { key: 'name', dir: 'asc' },
    ),
    extra: (s: FirmSupplierData) => extraOf(s, extra),
  };
}

export interface FirmSupplierInput {
  name: string;
  inn: string;
  phone: string;
  requisites: string;
  note: string;
}

async function checkSupplierName(tx: Tx, name: string, self?: string): Promise<void> {
  const all = await tx
    .select({ id: firmSuppliers.id, name: firmSuppliers.name })
    .from(firmSuppliers)
    .where(isNull(firmSuppliers.deletedAt));
  if (all.some((s) => s.id !== self && firmNameKey(s.name) === firmNameKey(name)))
    throw new FirmRefusedError('firm_supplier_exists', 409, 'name');
}

export async function createFirmSupplier(
  tx: Tx,
  input: FirmSupplierInput,
): Promise<{ id: string }> {
  await lockFirmBooks(tx);
  await checkSupplierName(tx, input.name);
  const [row] = await tx
    .insert(firmSuppliers)
    .values({ ...input, createdBy: me, updatedBy: me })
    .returning({ id: firmSuppliers.id });
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.supplier,
    entityId: row!.id,
    action: 'create',
    changes: [{ field: 'name', to: input.name }],
  });
  return { id: row!.id };
}

export async function updateFirmSupplier(
  tx: Tx,
  id: string,
  input: FirmSupplierInput & { version: number },
): Promise<{ id: string }> {
  await lockFirmBooks(tx);
  await checkSupplierName(tx, input.name, id);
  const { version, ...patch } = input;
  await updateWithHistory(tx, {
    table: firmSuppliers,
    entity: FIRM_ENTITIES.supplier,
    id,
    version,
    patch: {
      name: patch.name,
      inn: patch.inn,
      phone: patch.phone,
      requisites: patch.requisites,
      note: patch.note,
    },
    where: isNull(firmSuppliers.deletedAt),
  });
  return { id };
}

export async function deleteFirmSupplier(tx: Tx, id: string, version: number): Promise<void> {
  await lockFirmBooks(tx);
  const [row] = isUuid(id)
    ? await tx.select().from(firmSuppliers).where(eq(firmSuppliers.id, id)).for('update')
    : [];
  checkVersion(FIRM_ENTITIES.supplier, id, row, version);
  const [facts] = await firmSupplierRows(tx, '9999-12-31', id);
  if (facts?.used) throw new FirmRefusedError('firm_supplier_used', 409);
  await tx
    .update(firmSuppliers)
    .set({
      deletedAt: sql`now()`,
      deletedBy: me,
      deleteReason: '',
      version: sql`${firmSuppliers.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: me,
    })
    .where(eq(firmSuppliers.id, id));
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.supplier,
    entityId: id,
    action: 'delete',
    changes: [{ field: 'name', from: row!.name }],
  });
}

/** Контрагент с ИНН поставщика: он и клиент, и поставщик. */
export async function supplierContractor(tx: Tx, inn: string) {
  if (!inn) return null;
  const [c] = await tx
    .select({ id: contractors.id, name: contractors.name })
    .from(contractors)
    .where(eq(contractors.inn, inn))
    .limit(1);
  return c ?? null;
}

/* ───────────── Статьи расходов ───────────── */

export interface FirmCategoryData {
  id: string;
  version: number;
  name: string;
  /** Значок вида: `exp:<код готовой статьи>`. */
  icon: string;
  /** Заполняется сама: вручную не выбирается, не переименовывается и не скрывается. */
  system: boolean;
  /** Сюда пишется комиссия за перевод: удалить нельзя. */
  bank: boolean;
  hidden: boolean;
  used: boolean;
  sum: Tyiyn;
  year: Tyiyn;
  month: Tyiyn;
  plan: Tyiyn;
  count: number;
  last: IsoDate | null;
  suppliers: string[];
}

const isBank = (code: string | null) => code === 'bank';

export async function firmCategoryRows(
  tx: Tx,
  o: { today: IsoDate; t: ListTexts },
): Promise<FirmCategoryData[]> {
  const rows = await ledger(tx, { payView: false, t: o.t });
  const categories = await tx
    .select({
      id: firmCategories.id,
      version: firmCategories.version,
      name: firmCategories.name,
      code: sql<string | null>`${firmCategories.code}`,
      hidden: firmCategories.hidden,
      used: sql<boolean>`exists (select 1 from firm_expenses e where e.category_id = firm_categories.id) or exists (select 1 from firm_recurring r where r.category_id = firm_categories.id) or exists (select 1 from firm_plan p where p.category_id = firm_categories.id and p.amount > 0)`,
      plan: sql<string>`coalesce((select p.amount from firm_plan p where p.category_id = firm_categories.id and p.month = ${`${monthOf(o.today)}-01`}::date), 0)`,
      suppliers: sql<
        string[]
      >`array(select distinct s.name from firm_expenses e join firm_suppliers s on s.id = e.supplier_id where e.category_id = firm_categories.id and e.deleted_at is null order by s.name)`,
    })
    .from(firmCategories)
    .orderBy(asc(firmCategories.sortOrder), asc(firmCategories.createdAt), asc(firmCategories.id));
  return categories.map((c) => {
    const ops = rows.filter((x) => x.group === `exp:${c.id}`);
    const sum = (list: typeof ops) => -list.reduce((a, x) => a + x.sum, 0) || 0;
    const system = !!c.code && !isBank(c.code);
    return {
      id: c.id,
      version: c.version,
      name: c.name,
      icon: categoryIcon(c),
      system,
      bank: isBank(c.code),
      hidden: c.hidden,
      used: system || isBank(c.code) || c.used,
      sum: sum(ops),
      year: sum(ops.filter((x) => x.date.slice(0, 4) === o.today.slice(0, 4))),
      month: sum(ops.filter((x) => monthOf(x.date) === monthOf(o.today))),
      plan: Number(c.plan),
      count: ops.length,
      last: maxDate(ops.map((x) => x.date)),
      suppliers: c.suppliers,
    };
  });
}

const CATEGORY_EXTRA: ComputedColumn<FirmCategoryData>[] = [
  { key: 'yr', type: 'money', label: 'ma.cat.col.yr', val: (c) => c.year, total: true },
  { key: 'mn', type: 'money', label: 'ma.cat.col.mn', val: (c) => c.month, total: true },
  { key: 'plan', type: 'money', label: 'ma.cat.col.plan', val: (c) => c.plan, total: true },
  { key: 'n', type: 'int', label: 'ma.cat.col.n', val: (c) => c.count },
  { key: 'last', type: 'date', label: 'ma.cat.col.last', val: (c) => c.last },
  { key: 'sups', type: 'text', label: 'ma.cat.col.sups', val: (c) => c.suppliers.join(', ') },
];

export async function firmCategoryList(tx: Tx, o: { today: IsoDate; t: ListTexts }) {
  const { t } = o;
  return {
    list: computedList<FirmCategoryData>(
      await firmCategoryRows(tx, o),
      [
        { key: 'name', type: 'text', label: 'ma.cat.col.name', val: (c) => c.name },
        {
          key: 'k',
          type: 'enum',
          label: 'ma.cat.col.kind',
          val: (c) => (c.system ? 'sys' : 'own'),
          text: (c) => t(`ma.cat.k.${c.system ? 'sys' : 'own'}`),
        },
        {
          key: 'st',
          type: 'enum',
          label: 'ma.cat.col.state',
          val: (c) => (c.hidden ? 'off' : 'on'),
          text: (c) => t(`ma.cat.s.${c.hidden ? 'off' : 'on'}`),
        },
        { key: 'sum', type: 'money', label: 'ma.cat.col.sum', val: (c) => c.sum, total: true },
        ...CATEGORY_EXTRA,
      ],
      { key: 'name', dir: 'asc' },
    ),
    extra: (c: FirmCategoryData) => extraOf(c, CATEGORY_EXTRA),
  };
}

async function checkCategoryName(tx: Tx, name: string, self?: string): Promise<void> {
  const all = await tx
    .select({ id: firmCategories.id, name: firmCategories.name })
    .from(firmCategories);
  if (all.some((c) => c.id !== self && firmNameKey(c.name) === firmNameKey(name)))
    throw new FirmRefusedError('firm_category_exists', 409, 'name');
}

export async function createFirmCategory(tx: Tx, name: string): Promise<{ id: string }> {
  await lockFirmBooks(tx);
  await checkCategoryName(tx, name);
  const [row] = await tx
    .insert(firmCategories)
    .values({
      name,
      sortOrder: sql`(select coalesce(max(c.sort_order), 0) + 1 from firm_categories c)`,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: firmCategories.id });
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.category,
    entityId: row!.id,
    action: 'create',
    changes: [{ field: 'name', to: name }],
  });
  return { id: row!.id };
}

async function lockCategory(tx: Tx, id: string, version: number) {
  await lockFirmBooks(tx);
  const [row] = isUuid(id)
    ? await tx.select().from(firmCategories).where(eq(firmCategories.id, id)).for('update')
    : [];
  checkVersion(FIRM_ENTITIES.category, id, row, version);
  const code = row!.code as string | null;
  if (code && !isBank(code)) throw new FirmRefusedError('firm_category_system', 409);
  return { ...row!, code };
}

/** Переименовать, скрыть или показать. */
export async function updateFirmCategory(
  tx: Tx,
  id: string,
  input: { version: number; name?: string; hidden?: boolean },
): Promise<{ id: string }> {
  const row = await lockCategory(tx, id, input.version);
  if (input.name !== undefined) await checkCategoryName(tx, input.name, id);
  await updateWithHistory(tx, {
    table: firmCategories,
    entity: FIRM_ENTITIES.category,
    id,
    version: input.version,
    patch: { name: input.name ?? row.name, hidden: input.hidden ?? row.hidden },
  });
  return { id };
}

export async function deleteFirmCategory(
  tx: Tx,
  id: string,
  version: number,
  o: { today: IsoDate; t: ListTexts },
): Promise<void> {
  const row = await lockCategory(tx, id, version);
  const facts = (await firmCategoryRows(tx, o)).find((c) => c.id === id);
  if (facts?.used) throw new FirmRefusedError('firm_category_used', 409);
  await tx.delete(firmPlan).where(eq(firmPlan.categoryId, id));
  await tx.delete(firmCategories).where(eq(firmCategories.id, id));
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.category,
    entityId: id,
    action: 'delete',
    changes: [{ field: 'name', from: row.name }],
  });
}

/* ───────────── Счета и касса ───────────── */

export interface FirmAccountData extends FirmAccountInfo {
  /** Ключ счёта — ключ строки списка. */
  id: string;
  opening: Tyiyn;
  balance: Tyiyn;
  in: Tyiyn;
  out: Tyiyn;
  last: IsoDate | null;
  count: number;
  checked: { date: IsoDate; diff: Tyiyn } | null;
}

export async function firmAccountRows(
  tx: Tx,
  o: { today: IsoDate; t: ListTexts },
): Promise<FirmAccountData[]> {
  const rows = await ledger(tx, { payView: false, t: o.t });
  const accounts = await firmAccounts(tx, o.t);
  const openings = await firmOpenings(tx);
  const checks = await lastReconciliations(tx);
  return accounts.map((a) => {
    const own = rows.filter((x) => x.account === a.key);
    const opening = openings.get(a.key) ?? 0;
    return {
      ...a,
      id: a.key,
      opening,
      balance: firmBalance(opening, own, a.key),
      ...firmAccountMonth(own, a.key, monthOf(o.today)),
      last: maxDate(own.map((x) => x.date)),
      count: own.length,
      checked: checks.get(a.key) ?? null,
    };
  });
}

export async function firmAccountList(tx: Tx, o: { today: IsoDate; t: ListTexts }) {
  const { t } = o;
  const extra: ComputedColumn<FirmAccountData>[] = [
    {
      key: 'kind',
      type: 'enum',
      label: 'ma.accs.col.kind',
      val: (a) => a.kind,
      text: (a) => t(`ma.accs.k.${a.kind}`),
    },
    { key: 'in', type: 'money', label: 'ma.accs.col.in', val: (a) => a.in, total: true },
    { key: 'out', type: 'money', label: 'ma.accs.col.out', val: (a) => a.out, total: true },
    { key: 'last', type: 'date', label: 'ma.accs.col.last', val: (a) => a.last },
    { key: 'n', type: 'int', label: 'ma.accs.col.n', val: (a) => a.count },
    { key: 'rec', type: 'date', label: 'ma.accs.col.rec', val: (a) => a.checked?.date ?? null },
    { key: 'diff', type: 'money', label: 'ma.accs.col.diff', val: (a) => a.checked?.diff ?? null },
  ];
  return {
    list: computedList<FirmAccountData>(
      await firmAccountRows(tx, o),
      [
        { key: 'name', type: 'text', label: 'ma.accs.col.name', val: (a) => a.name },
        { key: 'sub', type: 'text', label: 'ma.accs.col.sub', val: (a) => a.sub },
        {
          key: 'a0',
          type: 'money',
          label: 'ma.accs.col.opening',
          val: (a) => a.opening,
          total: true,
        },
        {
          key: 'b',
          type: 'money',
          label: 'ma.accs.col.balance',
          val: (a) => a.balance,
          total: true,
        },
        ...extra,
      ],
      null,
    ),
    extra: (a: FirmAccountData) => extraOf(a, extra),
  };
}

/** Данные окон «Расход», «Перевод», «Оплачено». */
export async function firmFormData(tx: Tx, o: { today: IsoDate; t: ListTexts }) {
  const books = await ensureFirmBooks(tx, o.today);
  const rows = await ledger(tx, { payView: false, t: o.t });
  const accounts = await firmAccounts(tx, o.t);
  const openings = await firmOpenings(tx);
  const categories = await tx
    .select({
      id: firmCategories.id,
      name: firmCategories.name,
      code: sql<string | null>`${firmCategories.code}`,
      hidden: firmCategories.hidden,
    })
    .from(firmCategories)
    .orderBy(asc(firmCategories.sortOrder), asc(firmCategories.createdAt));
  const suppliers = await firmSupplierRows(tx, o.today);
  return {
    today: o.today,
    startsOn: books.startsOn,
    accounts: accounts.map((a) => ({
      ...a,
      balance: firmBalance(openings.get(a.key) ?? 0, rows, a.key),
    })),
    categories: categories
      .filter((c) => !c.code || isBank(c.code))
      .map(({ id, name, hidden }) => ({ id, name, hidden })),
    suppliers: suppliers
      .map((s) => ({ id: s.id, name: s.name, advance: s.advance }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
  };
}
