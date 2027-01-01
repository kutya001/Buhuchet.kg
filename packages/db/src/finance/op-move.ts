import {
  accruedServiceBonus,
  archivedFeeLimit,
  contractorFees,
  feePaymentForm,
  formatSomWithUnit,
  movePlan,
  RecordNotFoundError,
  type IsoDate,
  type MoveKind,
  type MovePlan,
  type Translate,
  type Tyiyn,
  type YearMonth,
} from '@buhuchet/domain';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { monthLock } from '../mgmt/closing/month-lock';
import type { Tx } from '../client';
import {
  addServicePayment,
  deleteServicePayment,
  oneOffServiceOf,
  servicePaymentOf,
  type LockedServicePayment,
} from '../contractors/one-off-services';
import { everServed } from '../contractors/service-periods';
import {
  createFeePayment,
  feeDebtTable,
  feeSubject,
  receiptFeeParts,
  receiptFeeRows,
} from '../fees/fees';
import { writeHistory } from '../history';
import {
  createReceipt,
  moneyContractor,
  MoneyRefusedError,
  receiptFormRows,
  reportLabel,
  type MoneyContractor,
} from '../money/money-tax';
import {
  addProjectPayment,
  deleteProjectPayment,
  projectPaymentOf,
  type LockedProjectPayment,
} from '../projects/project-payments';
import { projectOf } from '../projects/projects';
import {
  contractors,
  employees,
  feePayments,
  fileLinks,
  files,
  moneyOperations,
  oneOffServiceBonuses,
  oneOffServicePayments,
  oneOffServices,
  projectPayments,
  projects,
  reports,
  reportTypes,
} from '../schema';
import { bonusBalances } from './bonuses';
import { contractorFunds, deleteOperation, lockOperation, type LockedOperation } from './finance';
import {
  deleteFeePayment,
  editAccounts,
  feePaymentOf,
  holderKeyOf,
  type EditAccount,
  type LockedFeePayment,
} from './finance-edit';
import { monthClosed } from './finance-journal';

/*
 * «Перенести другому контрагенту» (версия 223, П7; прототип modules/op-move.js): поступление, оплата
 * обслуживания, разовой услуги или проекта, записанные не тому. Прежняя операция получает отметку удаления
 * со ссылкой на новую и уходит из сумм, у нового контрагента создаётся такая же — одной транзакцией.
 * Деньги нового контрагента распределяет `movePlan`: он же показывает «Куда ляжет». Права на вид
 * операции и функции организации проверяет вызывающий, области — условия `MoveScopes`.
 */

const UUID = /^[0-9a-f-]{36}$/i;

export interface MoveScopes {
  /** Где сотрудник меняет операции этого вида: условие над `contractors` для обоих контрагентов. */
  contractor: SQL | undefined;
  /** Проекты, которые сотрудник видит (`projectVisibility`): транш и проект, куда он ляжет. */
  project?: SQL;
}

/** Переносимая операция: общие поля четырёх видов. */
interface Common {
  id: string;
  contractor: { id: string; name: string; archived: boolean; responsibleEmployeeId: string | null };
  /** Сумма, которая переносится: у поступления — вся, вместе с обслуживанием. */
  amount: Tyiyn;
  date: IsoDate;
  note: string;
  deleted: boolean;
  /** Возврат: переносить нельзя. */
  back: boolean;
  movedToId: string | null;
}
export type MoveSource = Common &
  (
    | { kind: 'in'; locked: LockedOperation }
    | { kind: 'fee'; locked: LockedFeePayment }
    | { kind: 'sp'; locked: LockedServicePayment }
    | { kind: 'pt'; locked: LockedProjectPayment }
  );

const refuse = (
  code: ConstructorParameters<typeof MoneyRefusedError>[0],
  status: 400 | 409 = 409,
  field?: string,
  params: Readonly<Record<string, string>> = {},
) => new MoneyRefusedError(code, status, field, params);

/** Источник файлов операции каждого вида. */
const FILE_KIND = {
  in: 'receipt',
  fee: 'fee_payment',
  sp: 'one_off_service_payment',
  pt: 'project_payment',
} as const;

const HISTORY_ENTITY = {
  in: 'money_operation',
  fee: 'fee_payment',
  sp: 'one_off_service_payment',
  pt: 'project_payment',
} as const;

/** Операция под блокировкой; не найдена, вне области или другого вида — `RecordNotFoundError`. */
export async function moveSource(
  tx: Tx,
  kind: MoveKind,
  id: string,
  scopes: MoveScopes,
): Promise<MoveSource> {
  if (kind === 'in') {
    const locked = await lockOperation(tx, id, scopes.contractor);
    const { op, c } = locked;
    if (op.kind !== 'in') throw refuse('op_move_kind');
    return {
      kind,
      locked,
      id,
      contractor: c,
      amount: Number(op.total ?? op.amount),
      date: op.opDate,
      note: op.note,
      deleted: !!op.cancelledAt,
      back: false,
      movedToId: op.movedToId,
    };
  }
  const common = (
    payment: {
      amount: number | string;
      paidOn: IsoDate;
      note: string;
      deletedAt: Date | null;
      back: boolean;
      movedToId: string | null;
    },
    deleted = false,
  ) => ({
    id,
    amount: Number(payment.amount),
    date: payment.paidOn,
    note: payment.note,
    deleted: deleted || !!payment.deletedAt,
    back: payment.back,
    movedToId: payment.movedToId,
  });
  if (kind === 'fee') {
    const locked = await feePaymentOf(tx, id, scopes.contractor, true);
    return { kind, locked, contractor: locked.contractor, ...common(locked.payment) };
  }
  if (kind === 'sp') {
    const locked = await servicePaymentOf(tx, id, scopes.contractor, true);
    return {
      kind,
      locked,
      contractor: locked.contractor,
      ...common(locked.payment, !!locked.service.deletedAt),
    };
  }
  const locked = await projectPaymentOf(tx, id, and(scopes.project, scopes.contractor), true);
  return { kind, locked, contractor: locked.contractor, ...common(locked.payment) };
}

/* ───────────── Почему нельзя ───────────── */

/** Операция, которая мешает переносу: окно ведёт к ней ссылкой. */
export interface MoveBlockOp {
  src: 'op' | 'fee';
  id: string;
  /** Вид: `pay`, `bonus`, `refund`, `in` или `fee_back`. */
  kind: string;
  report: string | null;
  date: IsoDate;
  amount: Tyiyn;
}
export interface MoveBlock {
  code: ConstructorParameters<typeof MoneyRefusedError>[0];
  params: Readonly<Record<string, string>>;
  ops: MoveBlockOp[];
}

/** Больше операций окно не перечисляет (прототип: `slice(0, 8)`). */
const BLOCK_OPS_MAX = 8;

const block = (
  code: MoveBlock['code'],
  params: MoveBlock['params'] = {},
  ops: MoveBlockOp[] = [],
): MoveBlock => ({ code, params, ops });

/**
 * Почему перенести нельзя (прототип `opMoveWhy`): удалена, возврат, месяц закрыт, часть общего
 * поступления, обратная запись, деньги потрачены, аванс уже возвращён, по услуге или проекту был возврат,
 * бонус за услугу списан. `bonusNames` — сотруднику видны бонусы: имя и остаток в отказе.
 */
export async function moveBlock(
  tx: Tx,
  s: MoveSource,
  ctx: { today: IsoDate; t: Translate; bonusNames: boolean },
): Promise<MoveBlock | null> {
  if (s.deleted) return block('op_deleted');
  if (s.back) return block('op_move_kind');
  if (await monthClosed(tx, s.date)) return block('op_move_month');
  const lock = await monthLock(tx);
  // Поступление переносится вместе со своей частью платы: закрыт любой из двух разделов — не переносится.
  if (
    lock.shut('fee', s.date) &&
    (s.kind !== 'in' || (await receiptFeeParts(tx, s.locked.op.id)).length)
  )
    return block('op_move_month');
  if (s.kind === 'in' && lock.shut('fin', s.date)) return block('op_move_month');
  if (s.kind === 'fee' && s.locked.payment.operationId) return receiptPart(tx, s.locked);
  if (s.kind === 'in') {
    const spent = await receiptBlock(tx, s.locked, ctx.t);
    if (spent) return spent;
  }
  if (s.kind === 'fee' || s.kind === 'in') return refundedBlock(tx, s, ctx.today);
  if (s.kind === 'sp') return serviceBlock(tx, s.locked, ctx.bonusNames);
  const [row] = await tx
    .select({
      paid: sql<number>`coalesce(sum(case when ${projectPayments.back} then -${projectPayments.amount} else ${projectPayments.amount} end), 0)`.mapWith(
        Number,
      ),
    })
    .from(projectPayments)
    .where(
      and(
        eq(projectPayments.projectId, s.locked.project.id),
        ne(projectPayments.id, s.id),
        isNull(projectPayments.deletedAt),
      ),
    );
  return row!.paid < 0 ? block('op_move_project_refunded') : null;
}

/** Часть общего поступления — со ссылкой на него. */
async function receiptPart(tx: Tx, { payment }: LockedFeePayment): Promise<MoveBlock> {
  const [op] = await tx
    .select({
      id: moneyOperations.id,
      date: moneyOperations.opDate,
      total: moneyOperations.total,
      amount: moneyOperations.amount,
    })
    .from(moneyOperations)
    .where(eq(moneyOperations.id, payment.operationId!));
  return block(
    'op_move_receipt_part',
    {},
    op
      ? [
          {
            src: 'op',
            id: op.id,
            kind: 'in',
            report: null,
            date: op.date,
            amount: Number(op.total ?? op.amount),
          },
        ]
      : [],
  );
}

/** Поступление: обратная запись или потраченные деньги (прототип: `x.amount > c.avail`). */
async function receiptBlock(
  tx: Tx,
  { op, c }: LockedOperation,
  t: Translate,
): Promise<MoveBlock | null> {
  const [corr] = await tx
    .select({ id: moneyOperations.id })
    .from(moneyOperations)
    .where(
      and(
        eq(moneyOperations.refOperationId, op.id),
        eq(moneyOperations.kind, 'corr'),
        isNull(moneyOperations.cancelledAt),
      ),
    )
    .limit(1);
  if (corr) return block('op_move_correction');
  const { available } = await contractorFunds(tx, c.id);
  const amount = Number(op.amount);
  if (amount <= available) return null;
  const rows = await tx
    .select({
      id: moneyOperations.id,
      kind: moneyOperations.kind,
      date: moneyOperations.opDate,
      amount: moneyOperations.amount,
      typeShort: reportTypes.shortName,
      period: reports.period,
      periodStart: reports.periodStart,
      termDays: reports.termDays,
      eventDate: reports.eventDate,
    })
    .from(moneyOperations)
    .leftJoin(reports, eq(reports.id, moneyOperations.reportId))
    .leftJoin(reportTypes, eq(reportTypes.code, reports.reportTypeCode))
    .where(
      and(
        eq(moneyOperations.contractorId, c.id),
        inArray(moneyOperations.kind, ['pay', 'bonus', 'refund']),
        eq(moneyOperations.self, false),
        isNull(moneyOperations.cancelledAt),
      ),
    )
    .orderBy(
      desc(moneyOperations.opDate),
      desc(moneyOperations.createdAt),
      desc(moneyOperations.id),
    )
    .limit(BLOCK_OPS_MAX);
  return block(
    'op_move_spent',
    {
      free: formatSomWithUnit(Math.max(0, available)),
      amount: formatSomWithUnit(amount),
    },
    rows.map((r) => ({
      src: 'op',
      id: r.id,
      kind: r.kind,
      report:
        r.typeShort && r.period && r.periodStart
          ? reportLabel(
              {
                typeShort: r.typeShort,
                period: r.period,
                periodStart: r.periodStart,
                eventDate: r.eventDate,
                termDays: r.termDays,
              },
              t,
            )
          : null,
      date: r.date,
      amount: Number(r.amount),
    })),
  );
}

/** Аванс из этой оплаты уже вернули: без неё возврат остался бы без покрытия (`contractorFees.short`). */
async function refundedBlock(
  tx: Tx,
  s: Extract<MoveSource, { kind: 'fee' | 'in' }>,
  today: IsoDate,
): Promise<MoveBlock | null> {
  const found = await feeSubject(tx, s.contractor.id, undefined);
  if (!found) return null;
  const { subject, payments } = found;
  const backs = payments.filter((p) => p.back);
  if (!backs.length) return null;
  const rest = payments.filter((p) => (s.kind === 'in' ? p.operationId !== s.id : p.id !== s.id));
  if (rest.length === payments.length) return null;
  const short = (list: typeof payments) => contractorFees(subject, list, today).short;
  if (short(rest) <= short(payments)) return null;
  return block(
    'op_move_refunded',
    {},
    backs.slice(0, BLOCK_OPS_MAX).map((p) => ({
      src: 'fee',
      id: p.id,
      kind: 'fee_back',
      report: null,
      date: p.date,
      amount: Number(p.amount),
    })),
  );
}

/** Услуга: из этих денег был возврат или бонус за неё уже списан. */
async function serviceBlock(
  tx: Tx,
  { payment, service }: LockedServicePayment,
  names: boolean,
): Promise<MoveBlock | null> {
  const rows = await tx
    .select({
      id: oneOffServicePayments.id,
      amount: oneOffServicePayments.amount,
      date: oneOffServicePayments.paidOn,
      back: oneOffServicePayments.back,
    })
    .from(oneOffServicePayments)
    .where(
      and(eq(oneOffServicePayments.serviceId, service.id), isNull(oneOffServicePayments.deletedAt)),
    )
    .orderBy(asc(oneOffServicePayments.paidOn), asc(oneOffServicePayments.createdAt));
  const pays = rows.map((r) => ({ ...r, amount: Number(r.amount), deleted: false }));
  const rest = pays.filter((p) => p.id !== payment.id);
  if (rest.reduce((a, p) => a + (p.back ? -p.amount : p.amount), 0) < 0)
    return block('op_move_service_refunded');
  const lines = await tx
    .select({
      employeeId: oneOffServiceBonuses.employeeId,
      amount: oneOffServiceBonuses.amount,
      name: employees.shortName,
    })
    .from(oneOffServiceBonuses)
    .innerJoin(employees, eq(employees.id, oneOffServiceBonuses.employeeId))
    .where(eq(oneOffServiceBonuses.serviceId, service.id))
    .orderBy(asc(employees.shortName));
  if (!lines.length) return null;
  const cost = Number(service.amount);
  const balances = await bonusBalances(
    tx,
    lines.map((l) => l.employeeId),
  );
  for (const l of lines) {
    const bonus = Number(l.amount);
    const lost = accruedServiceBonus(bonus, cost, pays) - accruedServiceBonus(bonus, cost, rest);
    const balance = balances.get(l.employeeId)?.bal ?? 0;
    if (lost > 0 && balance < lost)
      return block(
        'op_move_bonus',
        names ? { variant: 'who', name: l.name, amount: formatSomWithUnit(balance) } : {},
      );
  }
  return null;
}

/* ───────────── Кому и куда ───────────── */

/** Услуга или проект нового контрагента, куда помещается вся сумма; `left` null — без стоимости. */
export interface MoveTarget {
  id: string;
  contractorId: string;
  name: string;
  left: Tyiyn | null;
}

/** Прототип `moveTargets`: услуги с остатком и не отменённые проекты, куда помещается вся сумма. */
async function moveTargets(
  tx: Tx,
  s: MoveSource,
  scopes: MoveScopes,
  contractorId?: string,
): Promise<MoveTarget[]> {
  const signed = (table: typeof oneOffServicePayments | typeof projectPayments) =>
    sql`coalesce(sum(case when ${table.back} then -${table.amount} else ${table.amount} end), 0)`;
  if (s.kind === 'sp') {
    const left = sql<number>`${oneOffServices.amount} - (select ${signed(oneOffServicePayments)} from ${oneOffServicePayments} where ${oneOffServicePayments.serviceId} = ${oneOffServices.id} and ${oneOffServicePayments.deletedAt} is null)`;
    return tx
      .select({
        id: oneOffServices.id,
        contractorId: oneOffServices.contractorId,
        name: oneOffServices.name,
        left: left.mapWith(Number),
      })
      .from(oneOffServices)
      .innerJoin(contractors, eq(contractors.id, oneOffServices.contractorId))
      .where(
        and(
          isNull(oneOffServices.deletedAt),
          contractorId
            ? eq(oneOffServices.contractorId, contractorId)
            : ne(oneOffServices.contractorId, s.contractor.id),
          sql`${left} >= ${s.amount}`,
          scopes.contractor,
        ),
      )
      .orderBy(desc(oneOffServices.serviceDate), asc(oneOffServices.id));
  }
  if (s.kind !== 'pt') return [];
  // Стоимость не задана (пусто или 0) — предела нет, как у «Записать оплату».
  const left = sql<
    number | null
  >`nullif(${projects.plan}, 0) - (select ${signed(projectPayments)} from ${projectPayments} where ${projectPayments.projectId} = ${projects.id} and ${projectPayments.deletedAt} is null)`;
  const rows = await tx
    .select({
      id: projects.id,
      contractorId: projects.contractorId,
      name: projects.name,
      left: sql<string | null>`${left}`,
    })
    .from(projects)
    .innerJoin(contractors, eq(contractors.id, projects.contractorId))
    .where(
      and(
        ne(projects.status, 'cancelled'),
        contractorId
          ? eq(projects.contractorId, contractorId)
          : ne(projects.contractorId, s.contractor.id),
        sql`coalesce(${left} >= ${s.amount}, true)`,
        scopes.project,
        scopes.contractor,
      ),
    )
    .orderBy(asc(projects.name), asc(projects.id));
  return rows.map((r) => ({ ...r, left: r.left === null ? null : Number(r.left) }));
}

export interface MoveContractor {
  id: string;
  name: string;
  inn: string;
  archived: boolean;
}

/**
 * «Новый контрагент» (прототип `moveCps`): все контрагенты области, кроме прежнего; за обслуживание — не
 * те, кто на нём никогда не был; из архива — только с долгом, который эта операция может закрыть.
 */
export async function moveContractors(
  tx: Tx,
  s: MoveSource,
  scopes: MoveScopes,
  today: IsoDate,
): Promise<MoveContractor[]> {
  let owes: SQL;
  if (s.kind === 'in') {
    owes = sql`exists (select 1 from ${reports} where ${reports.contractorId} = ${contractors.id} and ${reports.act} <> 'sub' and ${reports.amount} > ${reports.paid} and ${reports.status} <> 'not_required' and not ${reports.superseded})`;
  } else if (s.kind === 'fee') {
    owes = sql`exists (select 1 from ${await feeDebtTable(tx, today)} where fd.id = ${contractors.id} and fd.owed > 0)`;
  } else {
    const ids = [...new Set((await moveTargets(tx, s, scopes)).map((x) => x.contractorId))];
    owes = ids.length ? inArray(contractors.id, ids) : sql`false`;
  }
  return tx
    .select({
      id: contractors.id,
      name: contractors.name,
      inn: contractors.inn,
      archived: sql<boolean>`${contractors.serviceStatus} = 'archived'`,
    })
    .from(contractors)
    .where(
      and(
        ne(contractors.id, s.contractor.id),
        scopes.contractor,
        s.kind === 'fee' ? everServed() : undefined,
        or(ne(contractors.serviceStatus, 'archived'), owes),
      ),
    )
    .orderBy(asc(contractors.name), asc(contractors.id));
}

/** Строка «Куда ляжет». */
export type MoveLine =
  | { kind: 'report'; label: string; amount: Tyiyn }
  | { kind: 'month'; month: YearMonth; amount: Tyiyn }
  | { kind: 'target'; label: string; amount: Tyiyn }
  | { kind: 'advance'; amount: Tyiyn };

export interface MoveView {
  contractor: MoneyContractor;
  /** Поступление: «Счёт», когда новый контрагент получает деньги не туда, где они лежат; иначе null. */
  account: { current: string; wanted: string; value: string; options: EditAccount[] } | null;
  /** Услуги или проекты, куда помещается вся сумма; у поступления и обслуживания — null. */
  targets: MoveTarget[] | null;
  /** Выбранная услуга или проект; единственная выбрана сразу. */
  target: string | null;
  plan: MovePlan;
  lines: MoveLine[];
  /** Почему сохранить нельзя; поле — `contractor`, `account` или `target`. */
  problem: { code: MoveBlock['code']; field: string; params: Record<string, string> } | null;
}

export interface MoveChoice {
  contractorId: string;
  /** Счёт поступления: `org` или сотрудник; не прислан — тот, куда контрагент переводит деньги. */
  account?: string | null;
  /** Услуга или проект. */
  target?: string | null;
}

/** Обслуживание в поступлении доступно: функция, право «Видеть плату» и область нового контрагента. */
export type MoveFeeAllowed = (contractor: MoneyContractor) => boolean;

/** «Куда ляжет» у выбранного контрагента (прототип `opMovePlan`). */
export async function moveView(
  tx: Tx,
  s: MoveSource,
  choice: MoveChoice,
  scopes: MoveScopes,
  ctx: { today: IsoDate; t: Translate; fee: MoveFeeAllowed },
): Promise<MoveView> {
  const c =
    choice.contractorId === s.contractor.id || !UUID.test(choice.contractorId)
      ? null
      : await moneyContractor(tx, choice.contractorId, scopes.contractor);
  if (!c) throw refuse('op_move_contractor', 400, 'contractor');
  const view: MoveView = {
    contractor: c,
    account: null,
    targets: null,
    target: null,
    plan: { rows: [], fee: [], rest: 0 },
    lines: [],
    problem: null,
  };
  if (s.kind === 'sp' || s.kind === 'pt') return targetView(tx, s, choice, scopes, view);
  if (s.kind === 'fee') {
    const found = c.neverServed ? null : await feeSubject(tx, c.id, undefined);
    if (!found) throw refuse('op_move_contractor', 400, 'contractor');
    const fees = contractorFees(found.subject, found.payments, ctx.today);
    const form = feePaymentForm(found.subject, found.payments, fees.debt, ctx.today);
    view.plan = movePlan(s.amount, [], form.months);
    const limit = archivedFeeLimit(c.archived, fees);
    if (limit !== null && s.amount > limit)
      view.plan = { ...view.plan, rest: Math.max(view.plan.rest, s.amount - limit) };
  } else {
    const current = holderKeyOf(s.locked.op);
    const wanted = c.paysTo === 'org' || !c.responsibleEmployeeId ? 'org' : c.responsibleEmployeeId;
    let account = current;
    if (wanted !== current) {
      const options = await editAccounts(tx, c, current, true);
      account = choice.account ?? wanted;
      view.account = { current, wanted, value: account, options };
      if (!options.some((o) => o.key === account))
        view.problem = { code: 'op_move_account', field: 'account', params: {} };
    }
    const { rows } = await receiptFormRows(tx, c.id);
    // Обслуживание — только деньгами на счёте организации и тому, кто видит плату (как у поступления).
    const months =
      ctx.fee(c) && !c.archived && account === 'org' && c.paysTo === 'org' && !c.neverServed
        ? await receiptFeeRows(tx, c.id, ctx.today)
        : [];
    view.plan = movePlan(s.amount, rows, months);
    const labels = new Map(rows.map((r) => [r.reportId, reportLabel(r, ctx.t)]));
    view.lines.push(
      ...view.plan.rows.map((r) => ({
        kind: 'report' as const,
        label: labels.get(r.reportId)!,
        amount: r.amount,
      })),
    );
  }
  view.lines.push(...view.plan.fee.map((m) => ({ kind: 'month' as const, ...m })));
  if (view.plan.rest > 0) {
    if (c.archived)
      view.problem = {
        code: 'op_move_archived_over',
        field: 'contractor',
        params: { amount: formatSomWithUnit(s.amount - view.plan.rest) },
      };
    else view.lines.push({ kind: 'advance', amount: view.plan.rest });
  }
  return view;
}

/** Услуга или проект нового контрагента: вся сумма — в остаток одной записи. */
async function targetView(
  tx: Tx,
  s: Extract<MoveSource, { kind: 'sp' | 'pt' }>,
  choice: MoveChoice,
  scopes: MoveScopes,
  view: MoveView,
): Promise<MoveView> {
  const service = s.kind === 'sp';
  const targets = await moveTargets(tx, s, scopes, view.contractor.id);
  view.targets = targets;
  if (!targets.length) {
    view.problem = {
      code: service ? 'op_move_service_none' : 'op_move_project_none',
      field: 'contractor',
      params: { amount: formatSomWithUnit(s.amount) },
    };
    return view;
  }
  const id = choice.target ?? (targets.length === 1 ? targets[0]!.id : null);
  const target = targets.find((x) => x.id === id);
  if (target) {
    view.target = target.id;
    view.lines.push({ kind: 'target', label: target.name, amount: s.amount });
  } else
    view.problem = {
      code: service ? 'op_move_service' : 'op_move_project',
      field: 'target',
      params: {},
    };
  return view;
}

/* ───────────── Перенос ───────────── */

/**
 * Блокировка обоих контрагентов в одном порядке: два встречных переноса не ждут друг друга. Прежнего
 * берут по самой операции — область проверит `moveSource`.
 */
async function lockBoth(tx: Tx, kind: MoveKind, id: string, target: string): Promise<void> {
  if (!UUID.test(id)) throw new RecordNotFoundError(HISTORY_ENTITY[kind], id);
  if (!UUID.test(target)) throw refuse('op_move_contractor', 400, 'contractor');
  const source = {
    in: sql`select ${moneyOperations.contractorId} from ${moneyOperations} where ${moneyOperations.id} = ${id}`,
    fee: sql`select ${feePayments.contractorId} from ${feePayments} where ${feePayments.id} = ${id}`,
    sp: sql`select ${oneOffServices.contractorId} from ${oneOffServices} join ${oneOffServicePayments} on ${oneOffServicePayments.serviceId} = ${oneOffServices.id} where ${oneOffServicePayments.id} = ${id}`,
    pt: sql`select ${projects.contractorId} from ${projects} join ${projectPayments} on ${projectPayments.projectId} = ${projects.id} where ${projectPayments.id} = ${id}`,
  }[kind];
  await tx
    .select({ id: contractors.id })
    .from(contractors)
    .where(or(eq(contractors.id, target), sql`${contractors.id} in (${source})`))
    .orderBy(asc(contractors.id))
    .for('no key update');
}

/**
 * «Перенести» (прототип `opMoveDo`): прежняя операция — с отметкой «Перенесена», у нового контрагента —
 * такая же той же датой, с тем же примечанием и файлами. Клиентам ничего не отправляется. Повтор
 * того же переноса (второе нажатие, потерянный ответ) возвращает уже созданную операцию.
 */
export async function moveOperation(
  tx: Tx,
  kind: MoveKind,
  id: string,
  input: MoveChoice & { reason: string },
  scopes: MoveScopes,
  ctx: {
    today: IsoDate;
    t: Translate;
    fee: MoveFeeAllowed;
    bonusNames: boolean;
    /** Проверка прав на найденную операцию — до отказов с суммами. */
    check: (s: MoveSource) => Promise<void>;
  },
): Promise<{ id: string; contractor: { id: string; name: string } }> {
  await lockBoth(tx, kind, id, input.contractorId);
  const s = await moveSource(tx, kind, id, scopes);
  await ctx.check(s);
  if (s.movedToId) {
    const done = await movedTo(tx, s, input.contractorId, scopes);
    if (done) return done;
  }
  const why = input.reason.trim();
  if (!why) throw refuse('op_reason_required', 400, 'reason');
  const bad = await moveBlock(tx, s, ctx);
  if (bad) throw refuse(bad.code, 409, undefined, bad.params);
  const view = await moveView(tx, s, input, scopes, ctx);
  if (view.problem) throw refuse(view.problem.code, 400, view.problem.field, view.problem.params);
  const c = view.contractor;
  // Прежнюю — первой: её деньги уходят из сумм до того, как появится новая.
  const newId = await replace(tx, s, view, why, scopes, ctx);
  await linkMoved(tx, s, newId);
  await moveFiles(tx, FILE_KIND[kind], id, newId, c.id);
  await writeHistory(tx, {
    entity: HISTORY_ENTITY[kind],
    entityId: newId,
    action: 'update',
    changes: [{ field: 'movedFrom', to: s.contractor.name }],
    reason: why,
    contractorId: c.id,
  });
  return { id: newId, contractor: { id: c.id, name: c.name } };
}

/** Уже перенесена этому же контрагенту: повтор отвечает новой операцией. */
async function movedTo(
  tx: Tx,
  s: MoveSource,
  contractorId: string,
  scopes: MoveScopes,
): Promise<{ id: string; contractor: { id: string; name: string } } | null> {
  const next = await moveSource(tx, s.kind, s.movedToId!, scopes).catch((e: unknown) => {
    if (e instanceof RecordNotFoundError) return null;
    throw e;
  });
  return next && next.contractor.id === contractorId
    ? { id: next.id, contractor: { id: next.contractor.id, name: next.contractor.name } }
    : null;
}

/** Убрать прежнюю операцию из сумм и записать такую же новому контрагенту обычным путём. */
async function replace(
  tx: Tx,
  s: MoveSource,
  view: MoveView,
  why: string,
  scopes: MoveScopes,
  ctx: { today: IsoDate; t: Translate },
): Promise<string> {
  const { today, t } = ctx;
  const c = view.contractor;
  const scope = scopes.contractor;
  if (s.kind === 'in') {
    await deleteOperation(tx, s.locked, why, { scope: undefined, t, today, movedTo: c.name });
    const holder = view.account?.value ?? holderKeyOf(s.locked.op);
    const made = await createReceipt(
      tx,
      c.id,
      { total: s.amount, date: s.date, rows: view.plan.rows, fee: view.plan.fee, files: 0 },
      // Файлы переносятся сами: «Файл при поступлении обязателен» перенос не останавливает.
      {
        today,
        scope,
        filesOn: false,
        t,
        fee: view.plan.fee.length > 0,
        moved: {
          movedFromId: s.id,
          note: s.note,
          ...(holder === 'org'
            ? { holderKind: 'org', holderEmployeeId: null }
            : { holderKind: 'employee', holderEmployeeId: holder }),
        },
      },
    );
    return made.id;
  }
  if (s.kind === 'fee') {
    const { payment } = s.locked;
    await deleteFeePayment(tx, s.locked, why, today, c.name);
    const made = await createFeePayment(
      tx,
      c.id,
      { amount: s.amount, date: s.date, to: '', allocation: view.plan.fee, note: s.note },
      { today, scope, t, moved: payment },
    );
    return made.id;
  }
  // Деньги пришли на тот же счёт: «Куда поступили» переходит вместе с оплатой.
  const was = s.locked.payment;
  const account = was.accountKind
    ? { accountKind: was.accountKind, accountId: was.accountId, accountLabel: was.accountLabel }
    : undefined;
  const input = { amount: s.amount, date: s.date, note: s.note, account };
  if (s.kind === 'sp') {
    await deleteServicePayment(tx, s.locked, why, c.name);
    const service = await oneOffServiceOf(tx, view.target!, scope, true);
    return (await addServicePayment(tx, service, input, { today, movedFromId: s.id })).id;
  }
  await deleteProjectPayment(tx, s.locked, why, c.name);
  const project = await projectOf(tx, view.target!, and(scopes.project, scope), true);
  return (await addProjectPayment(tx, project, input, { today, movedFromId: s.id })).id;
}

/** Прежняя операция ссылается на новую: «Перенесена контрагенту …». */
async function linkMoved(tx: Tx, s: MoveSource, newId: string): Promise<void> {
  if (s.kind === 'in') {
    await tx.update(moneyOperations).set({ movedToId: newId }).where(eq(moneyOperations.id, s.id));
    return;
  }
  const table = { fee: feePayments, sp: oneOffServicePayments, pt: projectPayments }[s.kind];
  await tx.update(table).set({ movedToId: newId }).where(eq(table.id, s.id));
}

/**
 * Файлы операции — новой записи и новому контрагенту: чек остаётся одним файлом. На страницу нового
 * контрагента они не попадают: на чеке — имя и счёт того, кто платил. Файл, прикреплённый ссылкой, уходит вместе
 * с операцией, если больше нигде не прикреплён; из карточки и присланный клиентом остаётся файлом прежнего
 * контрагента — к новой операции ведёт ссылка (кто прислал файл, не переписывается).
 */
async function moveFiles(
  tx: Tx,
  kind: (typeof FILE_KIND)[MoveKind],
  from: string,
  to: string,
  contractorId: string,
): Promise<void> {
  await tx
    .update(files)
    .set({ sourceId: to, contractorId, pageHidden: true })
    .where(and(eq(files.sourceKind, kind), eq(files.sourceId, from), ne(files.state, 'deleted')));
  // Ссылку заново ставит тот, кто переносит (`file_links` не изменяют, только добавляют и убирают).
  const linked = await tx
    .delete(fileLinks)
    .where(and(eq(fileLinks.sourceKind, kind), eq(fileLinks.sourceId, from)))
    .returning({ fileId: fileLinks.fileId });
  if (!linked.length) return;
  await tx
    .insert(fileLinks)
    .values(linked.map((l) => ({ fileId: l.fileId, sourceKind: kind, sourceId: to })));
  await tx
    .update(files)
    .set({ contractorId, pageHidden: true })
    .where(
      and(
        inArray(
          files.id,
          linked.map((l) => l.fileId),
        ),
        isNull(files.sourceId),
        notInArray(files.sourceKind, ['contractor', 'sent_file']),
        sql`(select count(*) from ${fileLinks} where ${fileLinks.fileId} = ${files.id}) = 1`,
      ),
    );
}

/* ───────────── Отметки в окне операции ───────────── */

/** «Перенесена контрагенту …» и «Перенесена от контрагента …»: `id` — только если вторая операция видна. */
export interface MovedMarks {
  to: { id: string | null; contractor: string } | null;
  from: { id: string | null; contractor: string; reason: string } | null;
}

export async function movedMarks(
  tx: Tx,
  kind: MoveKind,
  op: { movedToId: string | null; movedFromId: string | null },
  seen: SQL | undefined,
): Promise<MovedMarks> {
  const ids = [op.movedToId, op.movedFromId].filter((x) => x !== null);
  if (!ids.length) return { to: null, from: null };
  const fields = {
    contractor: contractors.name,
    seen: sql<boolean>`coalesce(${seen ?? sql`true`}, false)`,
  };
  const rows =
    kind === 'in'
      ? await tx
          .select({ ...fields, id: moneyOperations.id, reason: moneyOperations.cancelReason })
          .from(moneyOperations)
          .innerJoin(contractors, eq(contractors.id, moneyOperations.contractorId))
          .where(inArray(moneyOperations.id, ids))
      : kind === 'fee'
        ? await tx
            .select({ ...fields, id: feePayments.id, reason: feePayments.deleteReason })
            .from(feePayments)
            .innerJoin(contractors, eq(contractors.id, feePayments.contractorId))
            .where(inArray(feePayments.id, ids))
        : kind === 'sp'
          ? await tx
              .select({
                ...fields,
                id: oneOffServicePayments.id,
                reason: oneOffServicePayments.deleteReason,
              })
              .from(oneOffServicePayments)
              .innerJoin(oneOffServices, eq(oneOffServices.id, oneOffServicePayments.serviceId))
              .innerJoin(contractors, eq(contractors.id, oneOffServices.contractorId))
              .where(inArray(oneOffServicePayments.id, ids))
          : await tx
              .select({ ...fields, id: projectPayments.id, reason: projectPayments.deleteReason })
              .from(projectPayments)
              .innerJoin(projects, eq(projects.id, projectPayments.projectId))
              .innerJoin(contractors, eq(contractors.id, projects.contractorId))
              .where(inArray(projectPayments.id, ids));
  const of = (id: string | null) => rows.find((r) => r.id === id);
  const to = of(op.movedToId);
  const from = of(op.movedFromId);
  return {
    to: to ? { id: to.seen ? to.id : null, contractor: to.contractor } : null,
    from: from
      ? { id: from.seen ? from.id : null, contractor: from.contractor, reason: from.reason ?? '' }
      : null,
  };
}
