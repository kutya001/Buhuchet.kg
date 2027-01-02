import {
  categoryIcon,
  addMonths,
  bishkekDate,
  FIRM_NO_ACCOUNT,
  firmAccountMonth,
  firmAccountMonths,
  firmBalance,
  firmBalanceLine,
  firmClientMoney,
  firmExpenseLeft,
  firmIncomeExpense,
  firmOpKind,
  firmOpRows,
  firmOpTotals,
  firmReconcileDiff,
  holidayName,
  isWorkingDay,
  monthLabel,
  monthOf,
  productionCalendar,
  recurWeekday,
  type FirmOpKind,
  type IsoDate,
  type ListQuery,
  type Tyiyn,
  type YearMonth,
  type LedgerKind,
  type LedgerRow,
} from '@buhuchet/domain';
import { and, count, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../client';
import { writeHistory } from '../../history';
import type { ListTexts } from '../../list';
import { productionCalendarEntries } from '../../platform-dicts/platform-dicts';
import { createdByMe, replayed, requestBody } from '../../request-key';
import {
  contractors,
  employees,
  files,
  firmReconciliations,
  moneyOperations,
  oneOffServicePayments,
  oneOffServices,
  projectPayments,
  projects,
} from '../../schema';
import {
  firmAccountColumns,
  firmAccountName,
  firmAccounts,
  type FirmAccountInfo,
} from './accounts';
import { checkFirmDate, ensureFirmBooks, firmOpenings } from './books';
import { FIRM_ENTITIES, firmExpenseFacts, lockFirmBooks, me } from './common';
import {
  CONTRACTOR_EXTRA_KEYS,
  contractorExtras,
  extraColumnDefs,
  PERSON_EXTRA_KEYS,
  personExtras,
  SUPPLIER_EXTRA_KEYS,
  supplierExtras,
  type ExtraCells,
  type ExtraKey,
} from '../extra-columns';
import { computedList, extraOf, type ComputedColumn } from './computed-list';
import { FirmRefusedError } from './errors';
import { lastReconciliations, ledger, needsAccount } from './ledger';
import { assertOpsOpen } from './lock';

/*
 * «Операции», «Главное», окно счёта и сверка (ТЗ «Доработки 01.01.2027», П2, И1, И2; прототип
 * modules/mgmt-main.js — `renderMaMain`, `renderMaOps`, `maAccDlg`; modules/mgmt-money.js — `maRecDlg`,
 * `maNoAccDlg`).
 */

interface Ctx {
  today?: IsoDate;
  payView: boolean;
  /** Чьи данные контрагентов можно показать в столбцах: null — никаких, не задано — всех. */
  clients?: SQL | null;
  t: ListTexts;
}
const todayOf = (o: { today?: IsoDate }) => o.today ?? bishkekDate(new Date());

/* ───────────── Операции ───────────── */

/** Строка «Операций» на экране. */
export interface FirmOpRow {
  id: string;
  date: IsoDate;
  kind: FirmOpKind;
  group: string;
  icon: string;
  title: string;
  /** Счёт или «откуда → куда». */
  account: string;
  accountKey: string;
  sum: Tyiyn;
  target: { kind: LedgerKind; id: string | null; contractorId: string | null };
}

const opIcon = (x: LedgerRow) =>
  x.group.startsWith('exp:') ? categoryIcon({ code: x.categoryCode, name: x.groupName }) : x.group;
export const firmOpOut = (x: LedgerRow): FirmOpRow => ({
  id: x.id,
  date: x.date,
  kind: firmOpKind(x),
  group: x.groupName,
  icon: opIcon(x),
  title: x.title,
  // В окне счёта видна и половина перевода «пришло»: направление всё равно «откуда → куда».
  account:
    x.otherAccountName === null
      ? x.accountName
      : x.sum > 0
        ? `${x.otherAccountName} → ${x.accountName}`
        : `${x.accountName} → ${x.otherAccountName}`,
  accountKey: x.account,
  sum: x.sum,
  target: { kind: x.ref.kind, id: x.ref.id, contractorId: x.ref.contractorId },
});

interface OpExtraRow extends LedgerRow {
  expense: { amount: Tyiyn; left: Tyiyn } | null;
  by: string;
  files: number | null;
}

const OP_CONTRACTOR_KEYS = CONTRACTOR_EXTRA_KEYS.filter((k) => k !== 'c_cont' && k !== 'c_from');
const OP_SUPPLIER_KEYS = SUPPLIER_EXTRA_KEYS.filter((k) => k !== 's_adv');

/** Контрагенты, чьи ИНН, телефон и договор видит сотрудник: имя в операции — деньги фирмы, его видят все. */
export async function visibleClients(
  tx: Tx,
  ids: readonly (string | null)[],
  where: SQL | null | undefined,
): Promise<(string | null)[]> {
  if (where === null) return [];
  if (!where) return [...ids];
  const list = [...new Set(ids.filter((id) => id !== null))];
  if (!list.length) return [];
  const rows = await tx
    .select({ id: contractors.id })
    .from(contractors)
    .where(and(inArray(contractors.id, list), where));
  return rows.map((r) => r.id);
}

/** Общие дополнительные столбцы: контрагент, поставщик и — только с `payView` — сотрудник. */
async function sharedExtras(
  tx: Tx,
  rows: readonly LedgerRow[],
  o: Ctx,
): Promise<ComputedColumn<LedgerRow>[]> {
  const contractorsOf = await contractorExtras(
    tx,
    await visibleClients(
      tx,
      rows.map((x) => x.ref.contractorId),
      o.clients,
    ),
    o.t,
  );
  const suppliersOf = await supplierExtras(
    tx,
    rows.map((x) => x.ref.supplierId),
  );
  const people: Map<string, ExtraCells> = o.payView
    ? await personExtras(
        tx,
        rows.map((x) => x.ref.personId),
        todayOf(o),
        o.t,
      )
    : new Map<string, ExtraCells>();
  const columns = (
    keys: readonly ExtraKey[],
    from: Map<string, ExtraCells>,
    id: (x: LedgerRow) => string | null,
  ) =>
    Object.entries(extraColumnDefs(keys)).map(([key, d]): ComputedColumn<LedgerRow> => ({
      key,
      type: d.type,
      label: d.label,
      val: (x) => from.get(id(x) ?? '')?.[key as ExtraKey],
    }));
  return [
    ...columns(OP_CONTRACTOR_KEYS, contractorsOf, (x) => x.ref.contractorId),
    ...columns(OP_SUPPLIER_KEYS, suppliersOf, (x) => x.ref.supplierId),
    ...(o.payView ? columns(PERSON_EXTRA_KEYS, people, (x) => x.ref.personId) : []),
  ];
}

/** Сколько чеков и счетов прикреплено к расходам. */
async function expenseFileCounts(tx: Tx, ids: readonly string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const rows = await tx
    .select({ id: files.sourceId, n: count() })
    .from(files)
    .where(
      and(
        eq(files.sourceKind, 'firm_expense'),
        eq(files.state, 'ready'),
        inArray(files.sourceId, [...ids]),
      ),
    )
    .groupBy(files.sourceId);
  return new Map(rows.flatMap((r) => (r.id ? [[r.id, r.n] as const] : [])));
}

export async function firmOpList(
  tx: Tx,
  o: Ctx & {
    from?: IsoDate;
    to?: IsoDate;
    /** «Движение денег»: без переводов между своими счетами и без оплат, у которых счёт не указан. */
    flowOnly?: boolean;
    /** Подвкладка «Операций»: приходы, расходы или переводы. */
    kind?: FirmOpKind;
  },
) {
  const { t } = o;
  const all = firmOpRows(await ledger(tx, o));
  const rows = all.filter(
    (x) =>
      (!o.flowOnly || (x.group !== 'tr' && x.account !== FIRM_NO_ACCOUNT)) &&
      (!o.kind || firmOpKind(x) === o.kind),
  );
  // «Движение денег»: день недели и рабочий он или нет — по производственному календарю (Ц1).
  const calendar = o.flowOnly ? productionCalendar(await productionCalendarEntries(tx)) : null;
  const dayKind = (d: IsoDate) =>
    !calendar || isWorkingDay(calendar, d) ? 'work' : holidayName(calendar, d) ? 'holiday' : 'off';
  const expenses = new Map(
    (
      await firmExpenseFacts(tx, {
        ids: [
          ...new Set(rows.flatMap((x) => (x.ref.kind === 'expense' && x.ref.id ? [x.ref.id] : []))),
        ],
      })
    ).map((e) => [e.id, { amount: e.amount, left: firmExpenseLeft(e) }]),
  );
  const attached = await expenseFileCounts(tx, [...expenses.keys()]);
  const users = [...new Set(rows.flatMap((x) => (x.createdBy ? [x.createdBy] : [])))];
  const names = new Map(
    users.length
      ? (
          await tx
            .select({ userId: employees.userId, name: employees.shortName })
            .from(employees)
            .where(inArray(employees.userId, users))
        ).map((e) => [e.userId, e.name])
      : [],
  );
  const full = rows.map((x): OpExtraRow => ({
    ...x,
    expense: x.ref.id ? (expenses.get(x.ref.id) ?? null) : null,
    by: (x.createdBy && names.get(x.createdBy)) || '',
    files: (x.ref.kind === 'expense' && x.ref.id && attached.get(x.ref.id)) || null,
  }));
  const extra: ComputedColumn<OpExtraRow>[] = [
    { key: 'who', type: 'text', label: 'ma.op.col.who', val: (x) => x.party },
    {
      key: 'mon',
      type: 'text',
      label: 'ma.op.col.mon',
      val: (x) => x.month,
      text: (x) => (x.month ? monthLabel(x.month) : ''),
    },
    {
      key: 'e_sum',
      type: 'money',
      label: 'ma.op.col.e_sum',
      val: (x) => x.expense?.amount ?? null,
    },
    {
      key: 'e_left',
      type: 'money',
      label: 'ma.op.col.e_left',
      val: (x) => x.expense?.left ?? null,
    },
    { key: 'files', type: 'int', label: 'ma.op.col.files', val: (x) => x.files },
    { key: 'by', type: 'enum', label: 'ma.op.col.by', val: (x) => x.by },
    {
      key: 'at',
      type: 'date',
      label: 'ma.op.col.at',
      val: (x) => bishkekDate(new Date(x.createdAt)),
    },
    ...(calendar
      ? ([
          {
            key: 'wd',
            type: 'enum',
            label: 'mar.day.weekday',
            val: (x) => t(`mar.day.wd.${recurWeekday(x.date)}`),
          },
          {
            key: 'wk',
            type: 'enum',
            label: 'mar.day.kind',
            val: (x) => t(`mar.day.kind.${dayKind(x.date)}`),
          },
        ] satisfies ComputedColumn<OpExtraRow>[])
      : []),
    ...(await sharedExtras(tx, rows, o)),
  ];
  const list = computedList<OpExtraRow>(
    full,
    [
      { key: 'd', type: 'date', label: 'ma.op.col.date', val: (x) => x.date },
      {
        key: 'k',
        type: 'enum',
        label: 'ma.op.col.kind',
        val: firmOpKind,
        text: (x) => t(`ma.op.${firmOpKind(x)}`),
      },
      { key: 'g', type: 'enum', label: 'ma.op.col.group', val: (x) => x.groupName },
      { key: 't', type: 'text', label: 'ma.op.col.title', val: (x) => x.title },
      { key: 'acc', type: 'enum', label: 'ma.op.col.account', val: (x) => firmOpOut(x).account },
      { key: 'sum', type: 'money', label: 'ma.op.col.sum', val: (x) => x.sum },
      ...extra,
    ],
    { key: 'd', dir: 'desc' },
  );
  return {
    list,
    out: (x: OpExtraRow) => ({ ...firmOpOut(x), extra: extraOf(x, extra) }),
    stats: async (query: Pick<ListQuery, 'filters' | 'search'>) => {
      const found = await list.filtered(tx, query);
      return {
        ...firmOpTotals(found),
        groups: o.kind && o.kind !== 'tr' ? topGroups(found) : [],
      };
    },
  };
}

/** До трёх самых больших «За что» — карточки подвкладок «Приходы» и «Расходы» (Х3). */
function topGroups(rows: readonly LedgerRow[]) {
  const groups = new Map<string, { name: string; icon: string; sum: Tyiyn }>();
  for (const x of rows) {
    const g = groups.get(x.group) ?? { name: x.groupName, icon: opIcon(x), sum: 0 };
    groups.set(x.group, { ...g, sum: g.sum + Math.abs(x.sum) });
  }
  return [...groups.values()].sort((a, b) => b.sum - a.sum).slice(0, 3);
}

/* ───────────── Деньги клиентов ───────────── */

/** Деньги клиентов на налоги: на счёте организации и на руках у сотрудников. */
export async function firmClients(tx: Tx): Promise<{ org: Tyiyn; staff: Tyiyn }> {
  const rows = await tx
    .select({
      kind: moneyOperations.holderKind,
      employeeId: moneyOperations.holderEmployeeId,
      sum: sql<string>`sum(case when ${moneyOperations.kind} in ('in', 'back', 'corr', 'xfer') then ${moneyOperations.amount} else -${moneyOperations.amount} end)`,
    })
    .from(moneyOperations)
    .where(and(isNull(moneyOperations.cancelledAt), ne(moneyOperations.holderKind, 'client')))
    .groupBy(moneyOperations.holderKind, moneyOperations.holderEmployeeId);
  return firmClientMoney(
    rows.filter((r) => r.kind === 'org').reduce((a, r) => a + Number(r.sum), 0),
    rows.filter((r) => r.kind === 'employee').map((r) => Number(r.sum)),
  );
}

/* ───────────── «Главное» ───────────── */

const RECENT = 7;
/** Последние месяцы, не раньше начала учёта, по порядку. */
const lastMonths = (today: IsoDate, startsOn: IsoDate, n: number): YearMonth[] =>
  Array.from({ length: n }, (_, i) => addMonths(monthOf(today), i - n + 1)).filter(
    (m) => m >= monthOf(startsOn),
  );

export async function firmMain(tx: Tx, o: Ctx & { months: number }) {
  const today = todayOf(o);
  const books = await ensureFirmBooks(tx, today);
  const rows = await ledger(tx, o);
  const accounts = await firmAccounts(tx, o.t);
  const openings = await firmOpenings(tx);
  const month = monthOf(today);
  const list = accounts.map((a) => ({
    ...a,
    balance: firmBalance(openings.get(a.key) ?? 0, rows, a.key),
    ...firmAccountMonth(rows, a.key, month),
    line: firmBalanceLine(openings.get(a.key) ?? 0, rows, a.key, {
      today,
      startsOn: books.startsOn,
    }),
  }));
  const free = rows.filter(needsAccount);
  return {
    today,
    startsOn: books.startsOn,
    money: list.reduce((a, x) => a + x.balance, 0),
    change: rows.reduce((a, x) => (monthOf(x.date) === month ? a + x.sum : a), 0),
    clients: await firmClients(tx),
    accounts: list,
    noAccount: { count: free.length, sum: free.reduce((a, x) => a + x.sum, 0) },
    months: firmIncomeExpense(rows, lastMonths(today, books.startsOn, o.months)),
    recent: firmOpRows(rows).slice(0, RECENT).map(firmOpOut),
    steps: books.steps,
  };
}

/* ───────────── Счёт и сверка ───────────── */

const ACCOUNT_MONTHS = 12;
const ACCOUNT_OPS = 30;
const RECONCILE_OPS = 60;

function accountOf(accounts: readonly FirmAccountInfo[], key: string): FirmAccountInfo {
  const a = accounts.find((x) => x.key === key);
  if (!a) throw new FirmRefusedError('firm_account_invalid', 400, 'account');
  return a;
}

/** Окно счёта: остаток, 12 месяцев, последние операции, последняя сверка. */
export async function firmAccountCard(tx: Tx, key: string, o: Ctx) {
  const today = todayOf(o);
  const books = await ensureFirmBooks(tx, today);
  const account = accountOf(await firmAccounts(tx, o.t), key);
  const rows = (await ledger(tx, o)).filter((x) => x.account === key);
  const opening = (await firmOpenings(tx)).get(key) ?? 0;
  return {
    ...account,
    balance: firmBalance(opening, rows, key),
    months: firmAccountMonths(
      opening,
      rows,
      key,
      lastMonths(today, books.startsOn, ACCOUNT_MONTHS),
    ),
    ops: rows.slice(0, ACCOUNT_OPS).map(firmOpOut),
    opsTotal: rows.length,
    lastCheck: (await lastReconciliations(tx)).get(key) ?? null,
  };
}

/** Деньги фирмы и клиентов на счёте на дату. */
async function bookOn(tx: Tx, account: FirmAccountInfo, date: IsoDate, o: Ctx) {
  const rows = (await ledger(tx, { ...o, to: date })).filter((x) => x.account === account.key);
  const opening = (await firmOpenings(tx)).get(account.key) ?? 0;
  return {
    rows,
    book: firmBalance(opening, rows, account.key, date),
    clients: account.mainTax ? (await firmClients(tx)).org : 0,
  };
}

/** «Сверить»: сколько должно быть на счёте и операции с прошлой сверки. */
export async function firmReconcileInfo(tx: Tx, key: string, date: IsoDate, o: Ctx) {
  await ensureFirmBooks(tx, todayOf(o));
  const account = accountOf(await firmAccounts(tx, o.t), key);
  const last = (await lastReconciliations(tx)).get(key) ?? null;
  const { rows, book, clients } = await bookOn(tx, account, date, o);
  return {
    book,
    clients,
    last: last?.date ?? null,
    ops: rows
      .filter((x) => !last || x.date > last.date)
      .slice(0, RECONCILE_OPS)
      .map(firmOpOut),
  };
}

export async function saveFirmReconciliation(
  tx: Tx,
  key: string,
  input: { date: IsoDate; bank: Tyiyn; requestKey?: string },
  o: Ctx,
): Promise<{ id: string; diff: Tyiyn }> {
  const today = todayOf(o);
  const books = await lockFirmBooks(tx, today);
  const accounts = await firmAccounts(tx, o.t);
  const account = accountOf(accounts, key);
  const columns = firmAccountColumns(accounts, key);
  if (input.requestKey) {
    const [found] = await tx
      .select({
        id: firmReconciliations.id,
        mine: createdByMe(firmReconciliations.createdBy),
        kind: firmReconciliations.accountKind,
        accountId: firmReconciliations.accountId,
        date: firmReconciliations.onDate,
        bank: firmReconciliations.bankBalance,
        diff: firmReconciliations.difference,
      })
      .from(firmReconciliations)
      .where(eq(firmReconciliations.requestKey, input.requestKey));
    const again = replayed(
      found && {
        id: found.id,
        mine: found.mine,
        body: requestBody([found.kind, found.accountId, found.date, Number(found.bank)]),
      },
      requestBody([columns.accountKind, columns.accountId, input.date, input.bank]),
    );
    if (again) return { id: again.id, diff: Number(found!.diff) };
  }
  checkFirmDate(input.date, { today, startsOn: books.startsOn });
  await assertOpsOpen(tx, [input.date]);
  const { book, clients } = await bookOn(tx, account, input.date, o);
  const diff = firmReconcileDiff(input.bank, book, clients);
  const [row] = await tx
    .insert(firmReconciliations)
    .values({
      ...columns,
      onDate: input.date,
      bankBalance: input.bank,
      difference: diff,
      requestKey: input.requestKey ?? null,
      createdBy: me,
      updatedBy: me,
    })
    .returning({ id: firmReconciliations.id });
  await writeHistory(tx, {
    entity: FIRM_ENTITIES.reconciliation,
    entityId: row!.id,
    action: 'create',
    changes: [
      { field: 'account', to: account.name },
      { field: 'date', to: input.date },
      { field: 'bank', to: input.bank },
      { field: 'difference', to: diff },
    ],
  });
  return { id: row!.id, diff };
}

/* ───────────── «Без счёта» ───────────── */

/** Оплаты услуг и проектов с начала учёта, у которых не указано, куда поступили деньги. */
export async function firmNoAccount(tx: Tx, o: Ctx) {
  const rows = await ledger(tx, o);
  return rows.filter(needsAccount).map((x) => ({
    kind: x.ref.kind as 'svc' | 'proj',
    id: x.ref.id!,
    date: x.date,
    title: x.title,
    sum: x.sum,
  }));
}

/** Записать, куда поступили деньги: у многих оплат сразу или исправить у одной. */
export async function assignFirmAccount(
  tx: Tx,
  input: { account: string; items: readonly { kind: 'svc' | 'proj'; id: string }[] },
  o: Ctx,
): Promise<number> {
  const books = await lockFirmBooks(tx, todayOf(o));
  const accounts = await firmAccounts(tx, o.t);
  const to = firmAccountColumns(accounts, input.account);
  const ids = (kind: 'svc' | 'proj') => [
    ...new Set(input.items.filter((x) => x.kind === kind).map((x) => x.id)),
  ];
  const [svc, proj] = [ids('svc'), ids('proj')];
  const services = svc.length
    ? await tx
        .select({
          id: oneOffServicePayments.id,
          ownerId: oneOffServices.id,
          contractorId: contractors.id,
          date: oneOffServicePayments.paidOn,
          amount: oneOffServicePayments.amount,
          kind: oneOffServicePayments.accountKind,
          accountId: oneOffServicePayments.accountId,
          label: oneOffServicePayments.accountLabel,
        })
        .from(oneOffServicePayments)
        .innerJoin(oneOffServices, eq(oneOffServices.id, oneOffServicePayments.serviceId))
        .innerJoin(contractors, eq(contractors.id, oneOffServices.contractorId))
        .where(and(inArray(oneOffServicePayments.id, svc), isNull(oneOffServicePayments.deletedAt)))
        .for('update', { of: oneOffServicePayments })
    : [];
  const projectRows = proj.length
    ? await tx
        .select({
          id: projectPayments.id,
          ownerId: projects.id,
          contractorId: contractors.id,
          date: projectPayments.paidOn,
          amount: projectPayments.amount,
          kind: projectPayments.accountKind,
          accountId: projectPayments.accountId,
          label: projectPayments.accountLabel,
        })
        .from(projectPayments)
        .innerJoin(projects, eq(projects.id, projectPayments.projectId))
        .innerJoin(contractors, eq(contractors.id, projects.contractorId))
        .where(and(inArray(projectPayments.id, proj), isNull(projectPayments.deletedAt)))
        .for('update', { of: projectPayments })
    : [];
  // Чужая или удалённая оплата в выбранном — отказ целиком: итог «указан у N» не должен врать.
  if (services.length !== svc.length || projectRows.length !== proj.length)
    throw new FirmRefusedError('firm_deleted', 409);
  const rows = [
    ...services.map((r) => ({ ...r, entity: 'one_off_service' as const })),
    ...projectRows.map((r) => ({ ...r, entity: 'project' as const })),
  ].filter((r) => r.kind !== to.accountKind || r.accountId !== to.accountId);
  if (rows.some((r) => r.date < books.startsOn))
    checkFirmDate(rows.map((r) => r.date).sort()[0]!, {
      today: todayOf(o),
      startsOn: books.startsOn,
    });
  await assertOpsOpen(
    tx,
    rows.map((r) => r.date),
  );
  for (const [table, kind] of [
    [oneOffServicePayments, 'one_off_service'],
    [projectPayments, 'project'],
  ] as const) {
    const list = rows.filter((r) => r.entity === kind).map((r) => r.id);
    if (list.length) await tx.update(table).set(to).where(inArray(table.id, list));
  }
  const name = firmAccountName(accounts, input.account, '', o.t);
  await writeHistory(
    tx,
    ...rows.map((r) => ({
      entity: r.entity,
      entityId: r.ownerId,
      action: 'update' as const,
      contractorId: r.contractorId,
      changes: [
        {
          field: 'paymentAccount',
          from: r.kind
            ? firmAccountName(
                accounts,
                r.kind === 'account' ? (r.accountId ?? '') : r.kind,
                r.label,
                o.t,
              )
            : null,
          to: name,
        },
        { field: 'paymentAmount', to: Number(r.amount) },
      ],
    })),
  );
  return rows.length;
}
