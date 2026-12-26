import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  deleteFeePayment,
  editFeePayment,
  editOperation,
  editReceipt,
  feePaymentCard,
  feePaymentEditForm,
  feePaymentOf,
  holderKeyOf,
  linkedFiles,
  listSourceFiles,
  lockOperation,
  monthClosed,
  movedMarks,
  moneyContractor,
  operationEditForm,
  operationMonthClosed,
  receiptEditForm,
  type LockedFeePayment,
  type Tx,
} from '@buhuchet/db';
import {
  canSeeContractor,
  closesWithMonth,
  hasPermission,
  opLock,
  periodLabel,
  type AccessSubject,
  type Feature,
  type HistoryAction,
  type Translate,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  FeePaymentEditForm,
  FeePaymentEditRequest,
  FeePaymentIdParam,
  FeePaymentWindow,
  OkResponse,
  OperationDeleteRequest,
  OperationEditForm,
  OperationEditRequest,
  OperationEdited,
  OperationIdParam,
  ReceiptEditForm,
  ReceiptEditRequest,
} from '@buhuchet/shared';
import { or, type SQL } from 'drizzle-orm';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requireAnyPermission, requirePermission } from '../../middleware/access';
import { feeVisible, scopeSqlOf, subjectOf, todayOf, translateOf } from '../contractors/common';
import { feeFail, inFee } from '../fees/common';
import { finScopeOf, inTaxpay } from '../money/common';
import { error } from '../reports/common';
import {
  historyFilesSeen,
  lockFail,
  moneyFilesSeen,
  operationLock,
  viewOnlyLock,
  type OpLockInfo,
} from './common';
import { hiddenFeeReceipt } from './ops';

/*
 * «Изменить» операции и окно оплаты за обслуживание (задача 2.22; ТЗ «Финансовые операции по
 * контрагентам» → «Окно оплаты»: «Изменить» и «Удалить» с причиной, было → стало; прототип
 * modules/fin-op.js `opEditDlg`, `opLock`, `opWin` с `src:'fee'`, modules/contractors.js `inDlg` с
 * `edit`, modules/contractor-card.js `feePayDlg` с `edit`). Замок операции — `opLock` (право своего
 * вида, архив, закрытый месяц, часть общего поступления); правила изменения — слой данных
 * (`@buhuchet/db` finance-edit).
 */

const json = <S>(schema: S) => ({ 'application/json': { schema } });
const body = <S>(schema: S) => ({ required: true, content: json(schema) });

const unauthorized = { description: 'Нет входа', content: error };
const opNotFound = {
  description: 'Нет такой операции или её контрагент вне области',
  content: error,
};
const feeNotFound = {
  description: 'Нет такой оплаты или её контрагент вне области',
  content: error,
};

/** Замок «Изменить» операции по счёту контрагента: права, архив, закрытый месяц. */
async function editLock(
  tx: Tx,
  t: Translate,
  subject: AccessSubject,
  locked: Awaited<ReturnType<typeof lockOperation>>,
): Promise<OpLockInfo | null> {
  return operationLock(
    tx,
    t,
    subject,
    {
      kind: locked.op.kind,
      deleted: !!locked.op.cancelledAt,
      monthClosed: await operationMonthClosed(tx, locked.op),
    },
    locked.c,
    'edit',
  );
}

/**
 * Файлов у записи денег для «уже приложено N»: свои и файлы контрагента, прикреплённые ссылкой
 * (доработки 16.11.2026, блок 2; прототип v124 `inDlg`: `edit.files.length || edit.lk.length`).
 */
async function recordFileCount(
  tx: Tx,
  kind: 'receipt' | 'tax_payment' | 'money_operation' | 'fee_payment',
  id: string,
): Promise<number> {
  return (
    (await listSourceFiles(tx, kind, id)).length + (await linkedFiles(tx, { kind, id })).length
  );
}

export const operationEditFormRoute = createRoute({
  method: 'get',
  path: '/money-operations/{id}/edit-form',
  tags: ['finance'],
  summary: 'Окно «Изменить: …» операции',
  middleware: [requireAnyPermission('money', 'bonus', 'archiveRest')] as const,
  request: { params: OperationIdParam },
  responses: {
    200: {
      description: 'Поля, как их вводили, предел суммы и счета',
      content: json(OperationEditForm),
    },
    401: unauthorized,
    403: { description: 'Нет права на операции этого вида', content: error },
    404: opNotFound,
    409: {
      description: 'Операция удалена, создана системой, контрагент в архиве или месяц закрыт',
      content: error,
    },
  },
});

/** Окно «Изменить: …» (прототип opEditDlg): поступление изменяет своё окно (`receipt-form`). */
export function operationEditFormHandler(
  deps: ApiDeps,
): RouteHandler<typeof operationEditFormRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const out = await inTaxpay(deps, c, async (tx, settings) => {
      const locked = await lockOperation(tx, id, finScopeOf(subject));
      if (locked.op.kind === 'in') apiFail(404, 'not_found', 'Операция не найдена');
      const lock = await editLock(tx, t, subject, locked);
      if (lock) lockFail(lock);
      // «Добавить файлы» — как блок «Файлы» окна операции: у оплаты налога — её источник.
      const files = settings.features.files
        ? await recordFileCount(
            tx,
            locked.op.kind === 'pay' ? 'tax_payment' : 'money_operation',
            id,
          )
        : null;
      return { locked, form: await operationEditForm(tx, locked), files };
    });
    const { op, c: cp } = out.locked;
    const amount = Number(op.amount);
    const res: OperationEditForm = {
      id: op.id,
      version: op.version,
      kind: op.kind,
      self: op.self,
      contractor: { id: cp.id, name: cp.name },
      sign: op.kind === 'corr' ? (amount < 0 ? '-' : '+') : null,
      amount: Math.abs(amount),
      date: op.opDate,
      holder: holderKeyOf(op),
      note: op.note,
      accounts: out.form.accounts,
      max: out.form.max,
      available: out.form.available,
      files: out.files,
      today: todayOf(deps),
    };
    c.header('Cache-Control', 'no-store');
    return c.json(res, 200);
  };
}

export const operationEditRoute = createRoute({
  method: 'put',
  path: '/money-operations/{id}',
  tags: ['finance'],
  summary: '«Сохранить» в окне «Изменить: …»',
  middleware: [requireAnyPermission('money', 'bonus', 'archiveRest')] as const,
  request: { params: OperationIdParam, body: body(OperationEditRequest) },
  responses: {
    200: { description: 'Сохранено (или без изменений)', content: json(OperationEdited) },
    400: {
      description:
        'Сумма больше предела, оплата станет частичной при выключенной «Частичной оплате налога», дата позже сегодня или в закрытом месяце, нет причины, не тот счёт',
      content: error,
    },
    401: unauthorized,
    403: { description: 'Нет права на операции этого вида', content: error },
    404: opNotFound,
    409: {
      description:
        'Операция удалена, создана системой, контрагент в архиве, месяц закрыт или запись изменена другим пользователем',
      content: error,
    },
  },
});

/** «Сохранить» (прототип opEditDlg): было → стало в истории с причиной. */
export function operationEditHandler(
  deps: ApiDeps,
): RouteHandler<typeof operationEditRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const out = await inTaxpay(deps, c, async (tx, settings) => {
      const locked = await lockOperation(tx, id, finScopeOf(subject));
      if (locked.op.kind === 'in') apiFail(404, 'not_found', 'Операция не найдена');
      const lock = await editLock(tx, t, subject, locked);
      if (lock) lockFail(lock);
      return editOperation(
        tx,
        locked,
        {
          version: input.version,
          amount: input.amount,
          sign: input.sign,
          date: input.date,
          holder: input.holder,
          note: input.note ?? '',
          reason: input.reason ?? '',
        },
        { today: todayOf(deps), t, partPay: settings.partPay },
      );
    });
    return c.json(out, 200);
  };
}

/**
 * Часть за обслуживание в окне изменения поступления — как при записи (docs/deviations.md п. В-19):
 * плата видна, право «Менять журнал тарифов», контрагент в области «Контрагенты».
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#В-19
async function receiptFeeEditable(
  tx: Tx,
  c: Context<AppEnv>,
  cp: { id: string; paysTo: 'emp' | 'org'; neverServed: boolean },
): Promise<boolean> {
  if (cp.paysTo !== 'org' || cp.neverServed) return false;
  const subject = subjectOf(c);
  if (!hasPermission(subject, 'tariff')) return false;
  if (!(await feeVisible(tx, orgContextOf(c).orgId, subject))) return false;
  return !!(await moneyContractor(tx, cp.id, scopeSqlOf(subject)));
}

export const receiptEditFormRoute = createRoute({
  method: 'get',
  path: '/money-operations/{id}/receipt-form',
  tags: ['finance'],
  summary: 'Окно «Изменить поступление»',
  middleware: [requirePermission('money')] as const,
  request: { params: OperationIdParam },
  responses: {
    200: {
      description:
        'Форма поступления с его детализацией, частью за обслуживание (тому, кто видит плату) и потраченным на налоги',
      content: json(ReceiptEditForm),
    },
    401: unauthorized,
    403: { description: 'Нет права «Учёт денег»', content: error },
    404: opNotFound,
    409: { description: 'Поступление удалено или контрагент в архиве', content: error },
  },
});

export function receiptEditFormHandler(
  deps: ApiDeps,
): RouteHandler<typeof receiptEditFormRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const today = todayOf(deps);
    const out = await inTaxpay(deps, c, async (tx, settings) => {
      const locked = await lockOperation(tx, id, finScopeOf(subject));
      if (locked.op.kind !== 'in' || (await hiddenFeeReceipt(tx, c, locked)))
        apiFail(404, 'not_found', 'Поступление не найдено');
      const lock = await editLock(tx, t, subject, locked);
      if (lock) lockFail(lock);
      const fee = await receiptFeeEditable(tx, c, locked.c);
      const form = await receiptEditForm(tx, locked, { today, fee, t });
      const files = settings.features.files ? await recordFileCount(tx, 'receipt', id) : 0;
      return { locked, form, fee, files };
    });
    const { op, c: cp } = out.locked;
    const { form } = out;
    const tax = Number(op.amount);
    const res: ReceiptEditForm = {
      contractor: {
        id: cp.id,
        name: cp.name,
        paysTo: cp.paysTo,
        holder: cp.responsibleName,
        needReceiptFile: cp.needReceiptFile,
        oneSum: false,
        archived: cp.archived,
      },
      rows: form.rows.rows.map((r) => ({
        reportId: r.reportId,
        typeShort: r.typeShort,
        periodLabel: periodLabel(
          { period: r.period, start: r.periodStart, event: r.eventDate, days: r.termDays },
          t,
        ),
        payDue: r.payDue,
        sum: r.sum,
        already: r.already,
        left: r.left,
      })),
      unpaid: form.rows.unpaid,
      fee: form.fee ? { months: form.fee.months } : null,
      today,
      edit: {
        id: op.id,
        version: op.version,
        // Без права на плату — только часть на налоги (ТЗ: плата скрыта везде).
        total: out.fee ? Number(op.total ?? tax) : tax,
        date: op.opDate,
        rows: form.allocations,
        fee: form.fee ? [...form.fee.parts] : null,
        holder: holderKeyOf(op),
        accounts: form.accounts,
        spent: form.spent && {
          min: form.spent.min,
          payments: form.spent.payments.map((p) => ({
            id: p.id,
            report: p.report,
            date: p.date,
            amount: p.amount,
          })),
        },
        files: out.files,
      },
    };
    c.header('Cache-Control', 'no-store');
    return c.json(res, 200);
  };
}

export const receiptEditRoute = createRoute({
  method: 'put',
  path: '/money-operations/{id}/receipt',
  tags: ['finance'],
  summary: '«Сохранить» в окне «Изменить поступление»',
  middleware: [requirePermission('money')] as const,
  request: { params: OperationIdParam, body: body(ReceiptEditRequest) },
  responses: {
    200: { description: 'Сохранено (или без изменений)', content: json(OperationEdited) },
    400: {
      description:
        'Меньше потраченного на налоги, детализация больше общей суммы или «Осталось», дата позже сегодня, нет причины',
      content: error,
    },
    401: unauthorized,
    403: { description: 'Нет права «Учёт денег»', content: error },
    404: opNotFound,
    409: {
      description:
        'Поступление удалено, контрагент в архиве или запись изменена другим пользователем',
      content: error,
    },
  },
});

export function receiptEditHandler(deps: ApiDeps): RouteHandler<typeof receiptEditRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const out = await inTaxpay(deps, c, async (tx) => {
      const locked = await lockOperation(tx, id, finScopeOf(subject));
      if (locked.op.kind !== 'in' || (await hiddenFeeReceipt(tx, c, locked)))
        apiFail(404, 'not_found', 'Поступление не найдено');
      const lock = await editLock(tx, t, subject, locked);
      if (lock) lockFail(lock);
      const fee = await receiptFeeEditable(tx, c, locked.c);
      return editReceipt(
        tx,
        locked,
        {
          version: input.version,
          total: input.total,
          date: input.date,
          rows: input.rows ?? [],
          fee: fee ? (input.fee ?? []) : undefined,
          holder: input.holder,
          reason: input.reason ?? '',
        },
        { today: todayOf(deps), fee, t },
      );
    });
    return c.json(out, 200);
  };
}

/* ───────────── Окно оплаты за обслуживание ───────────── */

/**
 * Оплата за обслуживание видна на вкладке «Обслуживание» карточки (область «Контрагенты») и в
 * «Финансовых операциях» (область группы «Финансовые операции» — когда модуль включён и есть право
 * его просматривать): окно — в любой из них. Изменить и удалить — только в области «Контрагенты»:
 * «Менять журнал тарифов» — право этой группы (защита строже прототипа, как п. В-27).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#В-30
function feeScopeOf(subject: AccessSubject, features: Record<Feature, boolean>): SQL | undefined {
  const cps = scopeSqlOf(subject);
  if (!features.finops || !hasPermission(subject, 'finView')) return cps;
  const fin = finScopeOf(subject);
  return fin && cps ? or(fin, cps) : undefined;
}

/**
 * Замок оплаты за обслуживание (прототип `opLock` для `fee`): право «Менять журнал тарифов» с
 * контрагентом в области «Контрагенты».
 */
async function feeLock(
  tx: Tx,
  t: Translate,
  subject: AccessSubject,
  p: LockedFeePayment['payment'],
  contractor: { archived: boolean; responsibleEmployeeId: string | null },
  act: 'edit' | 'del',
): Promise<OpLockInfo | null> {
  const code = opLock(
    {
      kind: 'fee',
      deleted: !!p.deletedAt,
      back: p.back,
      canKind: hasPermission(subject, 'tariff') && canSeeContractor(subject, 'cps', contractor),
      canArchiveRest: false,
      canMoney: hasPermission(subject, 'money'),
      archived: contractor.archived,
      monthClosed: closesWithMonth('fee', p.back) && (await monthClosed(tx, p.paidOn)),
      receiptPart: !!p.operationId,
    },
    act,
  );
  if (!code) return null;
  if (code === 'op_view_only') return viewOnlyLock(tx, t, 'tariff');
  return { code, text: t(`err.${code}` as UiTextKey) };
}

export const feePaymentWindowRoute = createRoute({
  method: 'get',
  path: '/fee-payments/{id}',
  tags: ['finance'],
  summary: 'Окно оплаты за обслуживание',
  middleware: [requirePermission('fee')] as const,
  request: { params: FeePaymentIdParam },
  responses: {
    200: {
      description: 'Сумма, месяцы, куда поступили, кто внёс, что можно сделать, история',
      content: json(FeePaymentWindow),
    },
    401: unauthorized,
    403: {
      description: '«Плата за обслуживание» выключена или нет права «Видеть плату»',
      content: error,
    },
    404: feeNotFound,
  },
});

export function feePaymentWindowHandler(
  deps: ApiDeps,
): RouteHandler<typeof feePaymentWindowRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const out = await inFee(deps, c, async (tx, settings) => {
      const card = await feePaymentCard(tx, id, feeScopeOf(subject, settings.features));
      if (!card) return null;
      const [edit, del] = await Promise.all([
        feeLock(tx, t, subject, card.payment, card.contractor, 'edit'),
        feeLock(tx, t, subject, card.payment, card.contractor, 'del'),
      ]);
      const moved = await movedMarks(
        tx,
        'fee',
        card.payment,
        feeScopeOf(subject, settings.features),
      );
      return { card, edit, del, moved, files: settings.features.files };
    });
    if (!out) apiFail(404, 'not_found', 'Оплата не найдена');
    const { card } = out;
    const p = card.payment;
    // Файлы и записи о них в истории — тому, кто видит файлы контрагента (как модуль файлов).
    const filesSeen = moneyFilesSeen(subject, out.files, card.contractor);
    const res: FeePaymentWindow = {
      id: p.id,
      version: p.version,
      contractor: card.contractor,
      date: p.paidOn,
      amount: Number(p.amount),
      back: p.back,
      allocation: [...card.allocation],
      to: p.toLabel,
      toOwner: p.toKind === 'owner',
      note: p.note,
      edited: p.edited,
      receipt: card.receipt,
      created: { name: card.createdName, at: p.createdAt.toISOString() },
      updated: {
        name: card.updatedName ?? card.createdName,
        at: (p.updatedAt ?? p.createdAt).toISOString(),
      },
      deleted: p.deletedAt
        ? { name: card.deletedName, at: p.deletedAt.toISOString(), reason: p.deleteReason ?? '' }
        : null,
      locks: { edit: out.edit, del: out.del },
      moved: out.moved,
      // «Изменить» у части поступления — окно поступления (прототип opEditDlg: `x.op ? inDlg(…)`).
      editReceipt: !!p.operationId && !out.edit,
      files: filesSeen && !p.operationId,
      history: historyFilesSeen(card.history, filesSeen).map((h) => ({
        id: h.id,
        at: h.at.toISOString(),
        actor: h.actorName,
        action: h.action as HistoryAction,
        changes: h.changes as { field: string; from?: unknown; to?: unknown }[],
        reason: h.reason,
      })),
    };
    c.header('Cache-Control', 'no-store');
    return c.json(res, 200);
  };
}

export const feePaymentEditFormRoute = createRoute({
  method: 'get',
  path: '/fee-payments/{id}/edit-form',
  tags: ['finance'],
  summary: 'Окно «Изменить оплату за обслуживание»',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeePaymentIdParam },
  responses: {
    200: { description: 'Месяцы окна и что было введено', content: json(FeePaymentEditForm) },
    401: unauthorized,
    403: { description: 'Нет права «Менять журнал тарифов»', content: error },
    404: feeNotFound,
    409: {
      description: 'Оплата удалена, часть общего поступления или контрагент в архиве',
      content: error,
    },
  },
});

export function feePaymentEditFormHandler(
  deps: ApiDeps,
): RouteHandler<typeof feePaymentEditFormRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const out = await inFee(deps, c, async (tx, settings) => {
      const locked = await feePaymentOf(tx, id, scopeSqlOf(subject), false);
      const lock = await feeLock(tx, t, subject, locked.payment, locked.contractor, 'edit');
      if (lock) lockFail(lock);
      if (locked.payment.operationId) feeFail(409, 'fee_payment_receipt_part');
      const form = await feePaymentEditForm(tx, locked, { today: todayOf(deps), t });
      const files = settings.features.files ? await recordFileCount(tx, 'fee_payment', id) : 0;
      return { locked, form, files };
    });
    const { payment } = out.locked;
    const { subject: cp, fees, form, to, current, refund } = out.form;
    const res: FeePaymentEditForm = {
      contractor: { id: cp.id, name: cp.name, archived: cp.archived },
      debt: fees.debt,
      advance: fees.advance,
      unpaid: form.unpaid,
      amount: form.amount,
      months: form.months.map((m) => ({
        month: m.month,
        charge: m.charge,
        got: m.got,
        left: m.left,
        overdue: m.overdue,
      })),
      order: form.order,
      allocation: form.allocation.map((x) => ({ month: x.month, amount: x.amount })),
      to: to.map((x) => ({ key: x.key, label: x.label, main: x.main })),
      edit: {
        id: payment.id,
        version: payment.version,
        date: payment.paidOn,
        to: current,
        note: payment.note,
        files: out.files,
      },
      refundMax: refund?.max ?? null,
    };
    c.header('Cache-Control', 'no-store');
    return c.json(res, 200);
  };
}

export const feePaymentEditRoute = createRoute({
  method: 'put',
  path: '/fee-payments/{id}',
  tags: ['finance'],
  summary: '«Сохранить» в окне «Изменить оплату за обслуживание»',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeePaymentIdParam, body: body(FeePaymentEditRequest) },
  responses: {
    200: { description: 'Сохранено (или без изменений)', content: json(OperationEdited) },
    400: {
      description:
        'Сумма, дата позже сегодня, месяц не из окна, строка больше долга, распределено больше суммы, нет причины',
      content: error,
    },
    401: unauthorized,
    403: { description: 'Нет права «Менять журнал тарифов»', content: error },
    404: feeNotFound,
    409: {
      description:
        'Оплата удалена, часть общего поступления, контрагент в архиве или запись изменена другим пользователем',
      content: error,
    },
  },
});

export function feePaymentEditHandler(
  deps: ApiDeps,
): RouteHandler<typeof feePaymentEditRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const out = await inFee(deps, c, async (tx) => {
      const locked = await feePaymentOf(tx, id, scopeSqlOf(subject), true);
      const lock = await feeLock(tx, t, subject, locked.payment, locked.contractor, 'edit');
      if (lock) lockFail(lock);
      return editFeePayment(
        tx,
        locked,
        {
          version: input.version,
          amount: input.amount,
          date: input.date,
          to: input.to,
          allocation: input.allocation ?? [],
          note: input.note ?? '',
          reason: input.reason ?? '',
        },
        { today: todayOf(deps), t },
      );
    });
    return c.json(out, 200);
  };
}

export const feePaymentDeleteRoute = createRoute({
  method: 'post',
  path: '/fee-payments/{id}/delete',
  tags: ['finance'],
  summary: '«Удалить» оплату за обслуживание',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeePaymentIdParam, body: body(OperationDeleteRequest) },
  responses: {
    200: { description: 'Оплата удалена с причиной', content: json(OkResponse) },
    400: { description: 'Нет причины', content: error },
    401: unauthorized,
    403: { description: 'Нет права «Менять журнал тарифов»', content: error },
    404: feeNotFound,
    409: {
      description: 'Оплата уже удалена, часть общего поступления или контрагент в архиве',
      content: error,
    },
  },
});

export function feePaymentDeleteHandler(
  deps: ApiDeps,
): RouteHandler<typeof feePaymentDeleteRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { reason } = c.req.valid('json');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    await inFee(deps, c, async (tx) => {
      const locked = await feePaymentOf(tx, id, scopeSqlOf(subject), true);
      const lock = await feeLock(tx, t, subject, locked.payment, locked.contractor, 'del');
      if (lock) lockFail(lock);
      await deleteFeePayment(tx, locked, reason, todayOf(deps));
    });
    return c.json({ ok: true as const }, 200);
  };
}
