import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  cancelPayment,
  contractorBalance,
  contractorMoneyView,
  contractorOperations,
  createReceipt,
  moneyContractor,
  orgHeldOf,
  paymentCancelClosed,
  payReport,
  receiptFeeRows,
  receiptFormRows,
  reportLabel,
  reportMoneyCard,
  reportPayments,
  reportReceipts,
  reportSchedule,
  reportScope,
  saveMoneySettings,
  type ReportCard as ReportCardData,
  type Tx,
  taxLeftOf,
} from '@buhuchet/db';
import {
  canSeeContractor,
  FILE_MESSAGES,
  formatText,
  hasPermission,
  periodLabel,
  scopeOf,
  type AccessSubject,
  type IsoDate,
  type Translate,
  isMineOf,
} from '@buhuchet/domain';
import {
  ContractorMoney,
  ContractorMoneyQuery,
  MoneyContractorParam,
  MoneySettingsRequest,
  MoneySettingsSaved,
  PaymentRequest,
  PaymentRollbackRequest,
  PaymentSaved,
  ReceiptForm,
  ReceiptRequest,
  ReceiptSaved,
  ReportIdParam,
  ReportSaved,
  type ReportCardMoney,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requireAnyPermission, requirePermission } from '../../middleware/access';
import { feeVisible, scopeSqlOf, subjectOf, todayOf } from '../contractors/common';
import { serverTexts } from '../l10n/texts';
import { error } from '../reports/common';
import { canBonus, canRefund, canTransfer } from '../finance/common';
import { finScopeOf, inTaxpay } from './common';

/*
 * Деньги по отчётам (задача 2.19; ТЗ «Отчеты для сдачи» → «Оплата налога», «Сдача после оплаты»;
 * «Контрагенты» → вкладка «Деньги», «Баланс по контрагенту»; прототип modules/contractors.js inDlg,
 * ui/status-scale.js payDlg, rollbackDlg('pay'), modules/contractor-card.js). Всё — при включённом
 * «Учёте оплаты налогов»; контрагент — в области группы «Финансовые операции»; правила и запись —
 * слой данных (`@buhuchet/db` money-tax).
 */

const json = <S>(schema: S) => ({ 'application/json': { schema } });
const body = <S>(schema: S) => ({ required: true, content: json(schema) });

/**
 * Часть за обслуживание в поступлении (прототип inDlg, `feeOk`): плата видна (функция и право «Видеть
 * плату за обслуживание»), контрагент не разовый и платит организации; строже прототипа — ещё право
 * «Менять журнал тарифов» и контрагент в области группы «Контрагенты» (docs/deviations.md п. В-19).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#В-19
async function receiptFeeAllowed(
  tx: Tx,
  c: Context<AppEnv>,
  cp: { id: string; paysTo: 'emp' | 'org'; neverServed: boolean; archived: boolean },
): Promise<boolean> {
  // Контрагент в архиве платит за обслуживание отдельно (версия 223, П1; прототип inDlg `feeOk`).
  if (cp.paysTo !== 'org' || cp.neverServed || cp.archived) return false;
  const subject = subjectOf(c);
  // Записать оплату за обслуживание — право «Менять журнал тарифов» (ТЗ «Роли и права»).
  if (!hasPermission(subject, 'tariff')) return false;
  if (!(await feeVisible(tx, orgContextOf(c).orgId, subject))) return false;
  return !!(await moneyContractor(tx, cp.id, scopeSqlOf(subject)));
}

/** Тексты словаря для подписей отчётов («НДС 09.2026»). */
async function translator(deps: ApiDeps): Promise<Translate> {
  const texts = await serverTexts(deps);
  return (key, params) => formatText(texts(key), params);
}

/** Отчёт «НДС 09.2026» по полям сверки. */
const labelOf = (
  r: {
    typeShort: string;
    period: Parameters<typeof periodLabel>[0]['period'];
    periodStart: IsoDate;
    eventDate: IsoDate | null;
  },
  t: Translate,
) => reportLabel(r, t);

/** Месяц `YYYY-MM` со сдвигом. */
function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Последний день месяца `YYYY-MM`. */
function monthEnd(month: string): IsoDate {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function notFound(): never {
  apiFail(404, 'contractor_not_found', 'Контрагент не найден');
}

export const contractorMoneyRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/money',
  tags: ['money'],
  summary: 'Вкладка «Деньги» и «Баланс по контрагенту»',
  middleware: [requireAnyPermission('finView', 'money')] as const,
  request: { params: MoneyContractorParam, query: ContractorMoneyQuery },
  responses: {
    200: {
      description: 'Сверка по сроку оплаты до конца месяца, что нужно оплатить, операции и баланс',
      content: json(ContractorMoney),
    },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Нет права «Видеть финансовые операции» или «Учёт денег», или «Учёт оплаты налогов» выключен',
      content: error,
    },
    404: { description: 'Нет такого контрагента или он вне области', content: error },
  },
});

/**
 * Вкладка «Деньги» (прототип contractor-card.js, `money`): месяц — два прошлых, текущий и следующий;
 * сверка по сроку оплаты до конца месяца; операции без отменённых, от новых к старым.
 */
export function contractorMoneyHandler(
  deps: ApiDeps,
): RouteHandler<typeof contractorMoneyRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const today = todayOf(deps);
    const current = today.slice(0, 7);
    const months = [-2, -1, 0, 1].map((n) => addMonths(current, n));
    const month = c.req.valid('query').month ?? current;
    if (!months.includes(month)) {
      apiFail(400, 'validation_failed', 'Месяц сверки — два прошлых, текущий или следующий', {
        field: 'month',
      });
    }
    const subject = subjectOf(c);
    const t = await translator(deps);
    const out = await inTaxpay(deps, c, async (tx, settings) => {
      const cp = await moneyContractor(tx, id, finScopeOf(subject));
      if (!cp) return null;
      const [view, ops, balance, fee, held] = await Promise.all([
        contractorMoneyView(tx, id, monthEnd(month)),
        contractorOperations(tx, id, t),
        contractorBalance(tx, id),
        feeVisible(tx, orgContextOf(c).orgId, subject),
        orgHeldOf(tx, id),
      ]);
      // Кнопки остатка (задача 2.20; прототип contractor-card.js, вкладка «Деньги»).
      const actions = {
        bonus: canBonus(subject, cp, settings.features.accounts),
        refund: canRefund(subject, cp),
        xfer: canTransfer(subject, cp, scopeOf(subject, 'fin') === 'all', held),
      };
      // Плата видна по контрагенту ещё и в области группы «Контрагенты» (как `receiptFeeAllowed`).
      return { cp, view, ops, balance, actions, fee: fee && canSeeContractor(subject, 'cps', cp) };
    });
    if (!out) notFound();
    const { cp, view, ops, balance, fee, actions } = out;
    const byId = new Map(view.reports.map((r) => [r.id, r]));
    const item = (rid: string, amount: (r: (typeof view.reports)[number]) => number) => {
      const r = byId.get(rid)!;
      return { reportId: r.id, label: labelOf(r, t), payDue: r.payDue, amount: amount(r) };
    };
    const { reconciliation: rec } = view;
    const body: ContractorMoney = {
      contractor: {
        id: cp.id,
        name: cp.name,
        paysTo: cp.paysTo,
        holder: cp.responsibleName,
        archived: cp.archived,
        needReceiptFile: cp.needReceiptFile,
        needPayFile: cp.needPayFile,
        version: cp.version,
      },
      month,
      months,
      balance,
      free: view.money.free,
      taxOwed: view.reports.reduce((sum, r) => sum + taxLeftOf(r), 0),
      owe: [...view.money.reports.values()].reduce(
        (sum, r) => sum + (r.funds && r.funds.state !== 'paid' ? r.funds.need : 0),
        0,
      ),
      need: rec.due.map((rid) => item(rid, (r) => r.sum! - r.paid)),
      needSum: rec.dueSum,
      later: rec.later.map((rid) => item(rid, (r) => view.money.reports.get(r.id)?.reserved ?? 0)),
      laterSum: rec.laterSum,
      verdict: {
        state: rec.verdict.state,
        amount: 'amount' in rec.verdict ? rec.verdict.amount : 0,
      },
      // ОТКЛОНЕНИЕ: docs/deviations.md#В-19
      // Часть за обслуживание (общая сумма больше части на налоги) — только тому, кто видит плату:
      // остальным общая сумма равна части на налоги, а поступление только за обслуживание не видно.
      operations: ops
        .filter((o) => fee || !(o.kind === 'in' && o.amount === 0))
        .map((o) => ({
          id: o.id,
          kind: o.kind,
          self: o.self,
          date: o.date,
          amount: o.amount,
          total: fee || o.total === null ? o.total : o.amount,
          reports: o.reports,
          author: o.actorName,
          note: o.note,
          holder: o.holderName,
          receiptDate: o.receiptDate,
          revision: o.revision,
          edited: o.edited,
        })),
      // У архивного — пока есть неоплаченные налоги (версия 223, П1; прототип `cpInOk`).
      canReceive:
        hasPermission(subject, 'money') &&
        (!cp.archived || view.reports.some((r) => taxLeftOf(r) > 0)),
      actions,
    };
    return c.json(body, 200);
  };
}

export const receiptFormRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/receipt-form',
  tags: ['money'],
  summary: 'Окно «Поступление от контрагента»: неоплаченные отчёты',
  middleware: [requirePermission('money')] as const,
  request: { params: MoneyContractorParam },
  responses: {
    200: { description: 'Отчёты для детализации по сроку оплаты', content: json(ReceiptForm) },
    401: { description: 'Нет входа', content: error },
    403: {
      description: 'Нет права «Учёт денег» или «Учёт оплаты налогов» выключен',
      content: error,
    },
    404: { description: 'Нет такого контрагента или он вне области', content: error },
  },
});

export function receiptFormHandler(deps: ApiDeps): RouteHandler<typeof receiptFormRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const t = await translator(deps);
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const out = await inTaxpay(deps, c, async (tx) => {
      const cp = await moneyContractor(tx, id, finScopeOf(subject));
      if (!cp) return null;
      const { rows, unpaid } = await receiptFormRows(tx, id);
      const fee = (await receiptFeeAllowed(tx, c, cp)) ? await receiptFeeRows(tx, id, today) : null;
      return { cp, rows, unpaid, fee };
    });
    if (!out) notFound();
    const body: ReceiptForm = {
      contractor: {
        id: out.cp.id,
        name: out.cp.name,
        paysTo: out.cp.paysTo,
        holder: out.cp.responsibleName,
        needReceiptFile: out.cp.needReceiptFile,
        archived: out.cp.archived,
        // «Платит одной суммой» — только тому, кто видит плату (как переключатель на «Основном»).
        oneSum: !!out.fee && out.cp.oneSum,
      },
      rows: out.rows.map((r) => ({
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
      unpaid: out.unpaid,
      fee: out.fee ? { months: out.fee } : null,
      today,
    };
    return c.json(body, 200);
  };
}

export const createReceiptRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/receipts',
  tags: ['money'],
  summary: '«Записать поступление» от контрагента',
  middleware: [requirePermission('money')] as const,
  request: { params: MoneyContractorParam, body: body(ReceiptRequest) },
  responses: {
    201: {
      description: 'Поступление записано: к нему загружаются файлы (источник «Поступление»)',
      content: json(ReceiptSaved),
    },
    400: {
      description:
        'Неверные данные: сумма, дата позже сегодня, строка детализации больше нужного или не того контрагента, нет файла',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Нет права «Учёт денег», «Учёт оплаты налогов» выключен или файлы к поступлению загружать нельзя',
      content: error,
    },
    404: { description: 'Нет такого контрагента или он вне области', content: error },
    409: { description: 'Контрагент в архиве', content: error },
  },
});

/**
 * «Записать поступление» (прототип inDlg): общая сумма, дата и детализация по неоплаченным отчётам;
 * излишек — аванс. Файлы окно загружает к поступлению после ответа.
 */
export function createReceiptHandler(
  deps: ApiDeps,
): RouteHandler<typeof createReceiptRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const t = await translator(deps);
    const subject = subjectOf(c);
    const saved = await inTaxpay(deps, c, async (tx, settings) => {
      // Файлы к поступлению окно загрузит после сохранения — значит, загружать их должно быть можно.
      if (input.files > 0 && !(settings.features.files && hasPermission(subject, 'filesUpload')))
        apiFail(403, 'forbidden', 'Нет права на это действие');
      const cp = await moneyContractor(tx, id, finScopeOf(subject));
      return createReceipt(tx, id, input, {
        today: todayOf(deps),
        scope: finScopeOf(subject),
        filesOn: settings.features.files,
        t,
        fee: !!cp && (await receiptFeeAllowed(tx, c, cp)),
      });
    });
    return c.json(saved, 201);
  };
}

/** Область над отчётом для денежного действия: отчёт виден в «Отчётах для сдачи». */
const reportScopeOfSubject = (subject: AccessSubject) =>
  reportScope(scopeOf(subject, 'reports') === 'own' ? subject.employeeId : null);

export const payReportRoute = createRoute({
  method: 'post',
  path: '/reports/{id}/payments',
  tags: ['money'],
  summary: '«Отметить оплаченным»: оплата налога в бюджет',
  middleware: [requirePermission('repView'), requirePermission('money')] as const,
  request: { params: ReportIdParam, body: body(PaymentRequest) },
  responses: {
    200: {
      description:
        'Оплата записана: новая версия отчёта и операция — к ней загружается платёжное поручение',
      content: json(PaymentSaved),
    },
    400: {
      description:
        'Неверная сумма, сумма меньше остатка при выключенной «Частичной оплате налога», дата позже сегодня или нет файла у контрагента с «Файл при оплате налога: обязательно требовать»',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Нет права «Просматривать отчёты» или «Учёт денег»; «Учёт оплаты налогов» выключен; файлы к оплате загружать нельзя',
      content: error,
    },
    404: { description: 'Нет такого отчёта или он вне области', content: error },
    409: {
      description:
        'Отчёт изменён другим пользователем, не ждёт оплаты или денег контрагента не хватает',
      content: error,
    },
  },
});

/**
 * «Отметить оплаченным» (прототип payDlg): без «Оплатил контрагент сам» — только деньгами этого
 * контрагента (сверка «Достаточно» и сумма не больше денег на счетах). У контрагента с «Файл при оплате
 * налога: обязательно требовать» без файла оплата не сохраняется, и «Оплатил контрагент сам» тоже
 * (доработки 05.12.2026, П6): окно сообщает, сколько файлов загрузит и привяжет после ответа.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-146
export function payReportHandler(deps: ApiDeps): RouteHandler<typeof payReportRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, ...input } = c.req.valid('json');
    const subject = subjectOf(c);
    const { report, operationId } = await inTaxpay(deps, c, (tx, settings) => {
      // Платёжное поручение окно загрузит или привяжет после сохранения — значит, это должно быть можно.
      if (input.files > 0 && !(settings.features.files && hasPermission(subject, 'filesUpload')))
        apiFail(403, 'forbidden', 'Нет права на это действие');
      return payReport(
        tx,
        id,
        { ...input, version },
        {
          today: todayOf(deps),
          scope: reportScopeOfSubject(subject),
          finScope: finScopeOf(subject),
          filesOn: settings.features.files,
          partPay: settings.partPay,
        },
      );
    });
    return c.json({ id: report.id, version: report.version, operationId }, 200);
  };
}

export const cancelPaymentRoute = createRoute({
  method: 'post',
  path: '/reports/{id}/payments/rollback',
  tags: ['money'],
  summary: 'Откат шкалы оплаты: отмена последней оплаты',
  middleware: [
    requirePermission('repView'),
    requirePermission('money'),
    requirePermission('rollback'),
  ] as const,
  request: { params: ReportIdParam, body: body(PaymentRollbackRequest) },
  responses: {
    200: { description: 'Оплата отменена: новая версия отчёта', content: json(ReportSaved) },
    400: { description: 'Нет причины', content: error },
    401: { description: 'Нет входа', content: error },
    403: {
      description: 'Нет права «Учёт денег» или «Откат статусов»; «Учёт оплаты налогов» выключен',
      content: error,
    },
    404: { description: 'Нет такого отчёта или он вне области', content: error },
    409: {
      description:
        'Отчёт изменён другим пользователем, оплат нет, это прежняя версия или после оплаты остаток списан в бонус',
      content: error,
    },
  },
});

export function cancelPaymentHandler(
  deps: ApiDeps,
): RouteHandler<typeof cancelPaymentRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const r = await inTaxpay(deps, c, (tx) =>
      cancelPayment(tx, id, input, {
        scope: reportScopeOfSubject(subject),
        finScope: finScopeOf(subject),
      }),
    );
    return c.json({ id: r.id, version: r.version }, 200);
  };
}

export const moneySettingsRoute = createRoute({
  method: 'patch',
  path: '/contractors/{id}/money-settings',
  tags: ['money'],
  summary: '«Файл при поступлении» и «Деньги на налоги переводит»',
  middleware: [requirePermission('createCp')] as const,
  request: { params: MoneyContractorParam, body: body(MoneySettingsRequest) },
  responses: {
    200: { description: 'Сохранено: новая версия контрагента', content: json(MoneySettingsSaved) },
    400: { description: 'Нечего менять', content: error },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Нет права «Создавать и изменять контрагентов»; «Учёт оплаты налогов» выключен; «Файл при оплате налога» без «Файлов в карточках»',
      content: error,
    },
    404: { description: 'Нет такого контрагента или он вне области', content: error },
    409: { description: 'Контрагент изменён другим пользователем или он в архиве', content: error },
  },
});

/**
 * «Файл при поступлении», «Файл при оплате налога» и «Деньги на налоги переводит» на «Основном»
 * (прототип contractor-card.js, `cp-needf`, `cp-needpf`, `cp-pays`): смена счёта переносит на него деньги
 * контрагента (операции, кроме «Оплатил сам»); в истории контрагента — было → стало. «Файл при оплате
 * налога» — только при «Файлах в карточках» (прототип показывает строку при `feat('files')`), иначе 403
 * `files_off`.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-146
export function moneySettingsHandler(
  deps: ApiDeps,
): RouteHandler<typeof moneySettingsRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { version, ...patch } = c.req.valid('json');
    const subject = subjectOf(c);
    // Область — группы «Контрагенты», как у «Изменить» карточки: переключатели на «Основном» (прототип).
    const saved = await inTaxpay(deps, c, async (tx, settings) => {
      // «Платит одной суммой» видит и меняет только тот, кто видит плату (прототип: переключатель
      // показан при feat('fee') && can('fee')).
      if (patch.oneSum !== undefined && !(await feeVisible(tx, orgContextOf(c).orgId, subject)))
        apiFail(403, 'forbidden', 'Нет права на это действие');
      // «Файл при оплате налога» — только при «Файлах в карточках» (прототип: строка при feat('files')).
      if (patch.needPayFile !== undefined && !settings.features.files)
        apiFail(403, 'files_off', FILE_MESSAGES.files_off);
      return saveMoneySettings(tx, id, { version, ...patch }, scopeSqlOf(subject));
    });
    return c.json(saved, 200);
  };
}

/**
 * Деньги отчёта для карточки (прототип report-card.js): график, оплаты для «Истории статусов» оплаты,
 * что можно сделать. Деньги контрагента на счетах — только тому, кто может оплатить или принять. Без
 * «Учёта оплаты налогов» — только график оплаты (прототип показывает его у вида с долями всегда).
 */
export async function reportCardMoney(
  tx: Tx,
  card: ReportCardData,
  subject: AccessSubject,
  contractor: { responsibleEmployeeId: string | null; archived: boolean } | undefined,
  filesVisible: boolean,
  taxpay: boolean,
  /** «Файлы в карточках» в учётной политике. */
  filesOn: boolean,
  /**
   * Видит ли сотрудник плату за обслуживание контрагента (`feeSeenFor`): без неё в файлах оплат нет
   * файлов, прикреплённых ещё и к оплате за обслуживание.
   */
  feeSeen: boolean,
): Promise<ReportCardMoney | null> {
  if (card.act === 'sub') return null;
  if (!taxpay) {
    const schedule = await reportSchedule(tx, {
      ...card,
      reportTypeCode: card.type.code,
    });
    return {
      available: null,
      free: null,
      accounts: [],
      overSelf: 0,
      schedule,
      payments: [],
      receipts: [],
      opsOpen: false,
      canPay: false,
      canReceive: false,
      canCancel: false,
      needPayFile: false,
      cancelClosed: null,
    };
  }
  // Окно оплаты и поступления по ссылке (доработки 05.12.2026, П1, П7): права и область — как у
  // `GET /api/money-operations/{id}`. Без них ссылок нет, а поступления под отчёт и чей счёт у оплаты
  // (данные «Финансовых операций») не отдаются (docs/deviations.md п. О-149).
  const opsOpen =
    !!contractor &&
    (hasPermission(subject, 'finView') || hasPermission(subject, 'money')) &&
    (scopeOf(subject, 'fin') === 'all' || isMineOf(subject, contractor.responsibleEmployeeId));
  const [m, payments, receipts] = await Promise.all([
    reportMoneyCard(tx, {
      ...card,
      contractorId: card.contractor.id,
      reportTypeCode: card.type.code,
      placeId: card.place?.id ?? null,
      closedPay: card.closedPay ?? false,
    }),
    reportPayments(tx, card.id, { feeFiles: feeSeen }),
    opsOpen ? reportReceipts(tx, card.id) : [],
  ]);
  const fin =
    !!contractor && hasPermission(subject, 'money') && canSeeContractor(subject, 'fin', contractor);
  const sum = card.amount ?? 0;
  const waits = !card.superseded && card.status !== 'not_required' && sum > 0 && card.paid < sum;
  const canPay = fin && waits;
  // У архивного — пока под отчёт получено не всё (версия 223, П1; прототип `canRecv`).
  const canReceive = canPay && (!contractor!.archived || sum > Math.max(card.paid, m.received));
  const live = payments.filter((p) => !p.cancelled);
  const mayCancel =
    fin && hasPermission(subject, 'rollback') && !card.superseded && live.length > 0;
  const cancelClosed = mayCancel ? await paymentCancelClosed(tx, card.id) : null;
  return {
    available: canPay || canReceive ? m.available : null,
    // Окно оплаты (аудит 06.12, Н-2 и Н-81): свободный остаток и счета — только тому, кто может оплатить.
    free: canPay ? m.free : null,
    accounts: canPay ? m.accounts : [],
    overSelf: m.overSelf,
    schedule: m.schedule,
    payments: payments.map((p) => ({
      id: p.id,
      at: p.at.toISOString(),
      amount: p.amount,
      self: p.self,
      date: p.date,
      actor: p.actorName,
      file: filesVisible && p.fileId && p.fileName ? { id: p.fileId, name: p.fileName } : null,
      holder: opsOpen ? p.holder : { kind: p.holder.kind, name: null },
      files: filesVisible ? p.fileNames : [],
      cancelled: p.cancelled
        ? {
            at: p.cancelled.at.toISOString(),
            actor: p.cancelled.actorName,
            reason: p.cancelled.reason,
          }
        : null,
    })),
    receipts,
    opsOpen,
    canPay,
    canReceive,
    canCancel: mayCancel && !cancelClosed,
    // Без «Файлов в карточках» файл не требуется (прототип payDlg: `c.needPayFile && feat('files')`).
    needPayFile: filesOn && m.needPayFile,
    cancelClosed,
  };
}
