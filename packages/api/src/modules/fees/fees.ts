import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import {
  addTariff,
  contractorFeeView,
  createFeePayment,
  createFeeRefund,
  feeRefundForm,
  deleteTariff,
  editTariff,
  feeImpactOf,
  feePaymentFormOf,
  feeSubject,
  feeToOptions,
  logFeeReminder,
  feeOffReportLabels,
  markFeeOff,
  markFeeOwn,
  previewFeeOff,
  mainFeeRequisite,
  startDateFacts,
  messageTemplates,
  phoneCodes,
} from '@buhuchet/db';
import {
  canAcceptFeePayment,
  feeOwed,
  feeToRemind,
  oneOffSince,
  contractorFees,
  FEE_WHATSAPP_TEMPLATE,
  feeCharge,
  feeMarkAt,
  feeMarkMonths,
  feeOwnTariffOk,
  feeReminder,
  feeWhatsAppText,
  firstMonthEditable,
  formatPhone,
  fromStartEditable,
  hasPermission,
  isFirstTariff,
  START_DATE_MIN,
  startDateProblem,
  tariffDefaults,
  tariffDeletable,
} from '@buhuchet/domain';
import {
  ContractorFees,
  FeeContractorParam,
  FeeImpactRequest,
  FeeImpactResult,
  FeeOffRequest,
  FeeOffSaved,
  FeeOwnRequest,
  FeeOwnSaved,
  FeePaymentForm,
  FeePaymentRequest,
  FeePaymentSaved,
  FeeRefundForm,
  FeeRefundRequest,
  FeeReminder,
  FeeTariffParam,
  OkResponse,
  TariffDeleteRequest,
  TariffEdited,
  TariffEditRequest,
  TariffRequest,
  TariffSaved,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { requirePermission } from '../../middleware/access';
import { scopeSqlOf, subjectOf, todayOf, translateOf } from '../contractors/common';
import { error, reportScopeOf } from '../reports/common';
import { feeFail, inFee } from './common';

/*
 * Плата за обслуживание (задача 2.21; ТЗ «Контрагенты» → «Плата за обслуживание»; прототип
 * modules/contractor-card.js — вкладка «Обслуживание», `tariffDlg`, `feePayDlg`, `feeAccOk`;
 * ui/status-scale.js — `waDlg` с `fee`). Всё — при включённой «Плате за обслуживание» и праве «Видеть
 * плату за обслуживание»; контрагент — в области группы «Контрагенты»; ставки и приём оплаты — ещё и
 * право «Менять журнал тарифов». Правила — домен, запись — слой данных (`@buhuchet/db` fees).
 * «Изменить ставку» и «Удалить ставку» — прототип v86 `tariffEditDlg` (docs/deviations.md п. О-78).
 */

const json = <S>(schema: S) => ({ 'application/json': { schema } });
const body = <S>(schema: S) => ({ required: true, content: json(schema) });

/** Оплат на вкладке — последние 24 (прототип: `fps.slice(0,24)`). */
const PAYMENTS_SHOWN = 24;

const off = '«Плата за обслуживание» выключена или нет права «Видеть плату за обслуживание»';
const notFound = { description: 'Нет такого контрагента или он вне области', content: error };
const unauthorized = { description: 'Нет входа', content: error };

function contractorNotFound(): never {
  apiFail(404, 'contractor_not_found', 'Контрагент не найден');
}

export const contractorFeesRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/fees',
  tags: ['fees'],
  summary: 'Вкладка «Обслуживание»: начисления, оплаты, долг, журнал тарифов',
  middleware: [requirePermission('fee')] as const,
  request: { params: FeeContractorParam },
  responses: {
    200: {
      description:
        'Начисления по месяцам, долг и аванс, оплаты, журнал тарифов и что можно сделать',
      content: json(ContractorFees),
    },
    401: unauthorized,
    403: { description: off, content: error },
    404: notFound,
  },
});

/**
 * Вкладка «Обслуживание» (прототип contractor-card.js, `st.tab==='fee'`): плашки «Текущая ставка» и
 * «Долг за обслуживание», «Начисления и оплаты», «Оплаты» (последние 24) и «Журнал тарифов».
 */
export function contractorFeesHandler(
  deps: ApiDeps,
): RouteHandler<typeof contractorFeesRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const view = await inFee(deps, c, (tx) =>
      contractorFeeView(tx, id, { today, scope: scopeSqlOf(subject) }),
    );
    if (!view) contractorNotFound();
    const { subject: cp, fees } = view;
    const tariffRight = hasPermission(subject, 'tariff');
    // «Новая ставка» — по праву и у архивного, как в прототипе (`tariffDlg`); у разового ставку не вносят.
    const canTariff = tariffRight && !cp.oneOff;
    const payments = [...view.payments].sort((a, b) =>
      a.date === b.date ? b.createdAt.getTime() - a.createdAt.getTime() : a.date < b.date ? 1 : -1,
    );
    const defaults = canTariff ? tariffDefaults(cp, today) : null;
    // «Изменить ставку» у архивного в прототипе нет (`can('tariff')&&!c.archived`).
    const canEditTariff = canTariff && !cp.archived;
    // Отметки месяца (доработки 10.12.2026, блок 3; прототип `feeOffOk`, `feeOwnOk`): не разовый, не в архиве.
    const markable = !cp.oneOff && !cp.archived;
    const canOff = markable && tariffRight && hasPermission(subject, 'cpPause');
    const canOwn = markable && tariffRight;
    const markOf = new Map(view.marks.map((m) => [m.month, m]));
    const out: ContractorFees = {
      contractor: {
        id: cp.id,
        name: cp.name,
        archived: cp.archived,
        oneOff: cp.oneOff,
        oneOffSince: oneOffSince({ kind: cp.oneOff ? 'oneoff' : 'regular', periods: cp.periods }),
        feeDay: cp.feeDay,
        startDate: cp.start,
        firstMonth: cp.firstMonth,
        createdOn: cp.createdOn,
        fromStart: cp.fromStart ?? false,
        version: cp.version,
      },
      current: view.current,
      // Поля месяца — по схеме ответа, с отметкой и досчитанным задним числом (доработки 10.12.2026).
      months: fees.months.map((m) => ({
        month: m.month,
        charge: m.charge,
        paid: m.paid,
        fromAdvance: m.fromAdvance,
        got: m.got,
        due: m.due,
        status: m.status,
        overdue: m.overdue,
        mark: m.mark,
        over: m.over,
        soon: m.soon,
        soonDue: m.soonDue,
        markInfo: ((x) =>
          x
            ? {
                by: x.by,
                at: x.at.toISOString(),
                reason: x.reason,
                rate: x.rate,
                version: x.version,
              }
            : null)(markOf.get(m.month)),
        ownOk: canOwn && m.mark !== 'off' && feeOwnTariffOk(cp, m.month),
        byRate:
          m.mark === 'own'
            ? feeCharge(
                { ...cp, marks: (cp.marks ?? []).filter((x) => x.month !== m.month) },
                m.month,
              )
            : m.charge,
      })),
      debt: fees.debt,
      soon: fees.soon,
      owed: feeOwed(fees),
      advance: fees.advance,
      payments: payments.slice(0, PAYMENTS_SHOWN).map((p) => ({
        id: p.id,
        date: p.date,
        amount: p.amount,
        back: !!p.back,
        allocation: p.allocation.map((x) => ({ month: x.month, amount: x.amount })),
        fromReceipt: p.operationId !== null,
        movedFrom: p.movedFrom,
        edited: p.edited,
        author: p.author,
      })),
      paymentsTotal: payments.length,
      tariffs: [...view.tariffs].reverse().map((x) => ({
        id: x.id,
        amount: x.amount,
        period: x.period,
        from: x.from,
        note: x.note,
        author: x.author,
        at: x.at,
        version: x.version,
        edited: x.edited && {
          by: x.edited.by,
          at: x.edited.at.toISOString(),
          reason: x.edited.reason,
        },
        first: isFirstTariff(view.tariffs, x.id),
        firstMonthEditable: firstMonthEditable(view.tariffs, x, cp.start),
        deletable: tariffDeletable(view.tariffs, x, today),
        fromStartEditable: fromStartEditable(view.tariffs, x, cp.fromStart),
      })),
      canAccept: view.canAccept && tariffRight,
      canRefund: tariffRight && fees.advance > 0,
      canTariff,
      canEditTariff,
      canRemind: feeToRemind(cp.archived, fees) > 0,
      tariffForm: defaults && { ...defaults, hasTariff: cp.tariffs.length > 0 },
      canOff,
      canOwn,
      monthMenu: markable && (tariffRight || hasPermission(subject, 'cpPause')),
      offList: canOff
        ? feeMarkMonths(cp, today)
            .reverse()
            .map((month) => {
              const mark = feeMarkAt(cp, month)?.kind;
              return { month, off: mark === 'off', own: mark === 'own' };
            })
        : null,
    };
    return c.json(out, 200);
  };
}

export const addTariffRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/tariffs',
  tags: ['fees'],
  summary: '«Новая ставка обслуживания»: запись в журнал тарифов',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeeContractorParam, body: body(TariffRequest) },
  responses: {
    201: { description: 'Ставка добавлена в журнал', content: json(TariffSaved) },
    400: {
      description:
        'Нет суммы или месяца; месяц раньше первого месяца начислений; нет причины для прошлого или текущего месяца либо правки ставки этого месяца',
      content: error,
    },
    401: unauthorized,
    403: { description: `${off}; нет права «Менять журнал тарифов»`, content: error },
    404: notFound,
    409: {
      description:
        'Контрагент разовый; у архивного меняется уже внесённая ставка; ставку месяца изменили после открытия окна (`record_changed`)',
      content: error,
    },
  },
});

/**
 * «Сохранить» в окне ставки (доработки 10.12.2026, блок 1, пункт 1; блок 2; прототип v202 `feeRateDlg`): с
 * любого месяца начислений, на занятый месяц — правка той ставки; прошлые начисления пересчитываются,
 * записанные оплаты не меняются. Примечание новой записи — причина, иначе из списка контрагентов —
 * «Указана в списке контрагентов».
 */
export function addTariffHandler(deps: ApiDeps): RouteHandler<typeof addTariffRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const reason = input.reason ?? '';
    const saved = await inFee(deps, c, (tx) =>
      addTariff(
        tx,
        id,
        {
          amount: input.amount,
          period: input.period,
          from: input.from,
          reason,
          note: reason || (input.list ? t('fee.tariff.note_list') : ''),
          fromStart: input.fromStart ?? false,
          version: input.version ?? null,
        },
        { today: todayOf(deps), scope: scopeSqlOf(subject) },
      ),
    );
    return c.json(saved, 201);
  };
}

export const feeOffRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/fee-off',
  tags: ['fees'],
  summary: '«Без обслуживания в этом месяце», «Вернуть обслуживание», «Месяцы без обслуживания»',
  middleware: [
    requirePermission('fee'),
    requirePermission('cpPause'),
    requirePermission('tariff'),
  ] as const,
  request: { params: FeeContractorParam, body: body(FeeOffRequest) },
  responses: {
    200: {
      description: 'Отметки записаны: сколько месяцев, отчётов, задач; как изменился долг',
      content: json(FeeOffSaved),
    },
    400: { description: 'Месяц нельзя отметить; нет причины', content: error },
    401: unauthorized,
    403: {
      description: `${off}; нет права «Приостанавливать контрагентов» или «Менять журнал тарифов»`,
      content: error,
    },
    404: notFound,
    409: { description: 'Контрагент разовый или в архиве', content: error },
  },
});

/**
 * Месяц без обслуживания (доработки 10.12.2026, блок 3, пункт 1; прототип v202 `feeOffDlg`, `feeOffListDlg`):
 * нет начисления, отчётов и задач месяца, статус контрагента прежний. Тексты отчётов и задач — из словаря до
 * транзакции.
 */
export function feeOffHandler(deps: ApiDeps): RouteHandler<typeof feeOffRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const saved = await inFee(deps, c, async (tx) => {
      const { reportIds, deletedIds, ...r } = await (input.preview ? previewFeeOff : markFeeOff)(
        tx,
        id,
        {
          months: input.months,
          reason: input.reason ?? '',
          reports: input.reports,
          drop: input.drop,
        },
        {
          today: todayOf(deps),
          scope: scopeSqlOf(subject),
          texts: {
            reportOff: t('fee.off.report_off'),
            reportBack: t('fee.off.report_back'),
            taskOff: t('fee.off.task_off'),
          },
        },
      );
      // Названия отчётов — только тем, кто их видит (право и область отчётов, как п. О-73); число — всем.
      const reportsSeen = hasPermission(subject, 'repView') ? reportScopeOf(subject) : false;
      return {
        ...r,
        reports: await feeOffReportLabels(tx, reportIds, t, reportsSeen),
        deleted: deletedIds.length,
        // Названия удаляемых — только до «Сохранить»: точка сохранения откатилась, строки снова есть.
        deletedReports: input.preview
          ? await feeOffReportLabels(tx, deletedIds, t, reportsSeen)
          : [],
      };
    });
    return c.json(saved, 200);
  };
}

export const feeOwnRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/fee-own',
  tags: ['fees'],
  summary: '«Своя сумма за этот месяц» и «Вернуть сумму по ставке»',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeeContractorParam, body: body(FeeOwnRequest) },
  responses: {
    200: { description: 'Сумма месяца записана; как изменился долг', content: json(FeeOwnSaved) },
    400: {
      description: 'Месяц без ставки «в месяц» или без обслуживания; нет суммы или причины',
      content: error,
    },
    401: unauthorized,
    403: { description: `${off}; нет права «Менять журнал тарифов»`, content: error },
    404: notFound,
    409: {
      description:
        'Контрагент разовый или в архиве; свою сумму месяца изменили после открытия окна (`record_changed`)',
      content: error,
    },
  },
});

/** Своя сумма за месяц (доработки 10.12.2026, блок 3, пункт 2; прототип v202 `feeOwnDlg`). */
export function feeOwnHandler(deps: ApiDeps): RouteHandler<typeof feeOwnRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const saved = await inFee(deps, c, (tx) =>
      markFeeOwn(
        tx,
        id,
        {
          month: input.month,
          amount: input.amount,
          reason: input.reason ?? '',
          version: input.version ?? null,
        },
        { today: todayOf(deps), scope: scopeSqlOf(subject) },
      ),
    );
    return c.json(saved, 200);
  };
}

export const feeImpactRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/fee-impact',
  tags: ['fees'],
  summary: '«Что изменится»: начисления, долг и аванс до и после правки платы за обслуживание',
  middleware: [requirePermission('fee')] as const,
  request: { params: FeeContractorParam, body: body(FeeImpactRequest) },
  responses: {
    200: {
      description: 'По месяцам «было → станет», долг и аванс до и после, срок добавленных сумм',
      content: json(FeeImpactResult),
    },
    400: { description: 'Неверная правка', content: error },
    401: unauthorized,
    403: {
      description: `${off}; нет права «Менять журнал тарифов» (у новой даты начала — «Создавать и изменять контрагентов»)`,
      content: error,
    },
    404: notFound,
  },
});

/**
 * «Что изменится» (доработки 10.12.2026, блок 2, пункт 2; блок 3; прототип v202 `feeImpactHtml`): расчёт
 * домена `feeImpact` по сохранённым данным контрагента в области; ничего не записывает. Суммы — только тому,
 * у кого есть права «Видеть плату» и «Менять журнал тарифов» (блок 4, пункт 3), у новой даты начала — «Видеть
 * плату» и «Создавать и изменять контрагентов».
 */
export function feeImpactHandler(deps: ApiDeps): RouteHandler<typeof feeImpactRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { changes } = c.req.valid('json');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    // Новая дата начала в «Изменить контрагента» (блок 2, пункт 7; прототип v202 `sImp` — по «Видеть плату»):
    // право на дату, а не на журнал тарифов; правки ставки и месяцев — «Менять журнал тарифов».
    const start = changes.find((x) => x.type === 'start');
    const startOnly = changes.every((x) => x.type === 'start');
    if (!hasPermission(subject, startOnly ? 'createCp' : 'tariff')) {
      apiFail(403, 'forbidden', 'Нет права на это действие');
    }
    // Дата, которую «Сохранить» не примет, расчёта не получает (прототип прячет блок при `cpStartWhy`).
    if (start && start.date > today) {
      apiFail(400, 'start_future', 'Дата не может быть позже сегодняшней', { field: 'date' });
    }
    if (start && start.date < START_DATE_MIN) {
      apiFail(400, 'start_year', 'Проверьте год', { field: 'date' });
    }
    const t = start ? await translateOf(deps) : null;
    const impact = await inFee(deps, c, async (tx) => {
      const view = await feeImpactOf(tx, id, changes, { today, scope: scopeSqlOf(subject) });
      if (view && start) {
        const facts = await startDateFacts(tx, id, start.date, today, t!);
        if (startDateProblem(start.date, facts)) {
          apiFail(400, 'start_refused', 'Эту дату начала сохранить нельзя', { field: 'date' });
        }
      }
      return view;
    });
    if (!impact) contractorNotFound();
    const out: FeeImpactResult = {
      rows: impact.rows.map((r) => ({
        month: r.month,
        before: r.before,
        after: r.after,
        paid: r.paid,
        late: r.late,
      })),
      debtBefore: impact.debtBefore,
      debtAfter: impact.debtAfter,
      advanceBefore: impact.advanceBefore,
      advanceAfter: impact.advanceAfter,
      lateDue: impact.lateDue,
      span: impact.span && {
        from: impact.span.from,
        to: impact.span.to,
        next: impact.span.next && {
          amount: impact.span.next.amount,
          period: impact.span.next.period,
          from: impact.span.next.from,
        },
      },
      kept: impact.kept.map((k) => ({ month: k.month, kind: k.kind })),
    };
    return c.json(out, 200);
  };
}

const tariffNotFound = {
  description: 'Нет такого контрагента, он вне области или у него нет такой ставки',
  content: error,
};

export const editTariffRoute = createRoute({
  method: 'put',
  path: '/contractors/{id}/tariffs/{tariffId}',
  tags: ['fees'],
  summary: '«Изменить ставку обслуживания»: правка записи журнала тарифов с причиной',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeeTariffParam, body: body(TariffEditRequest) },
  responses: {
    200: {
      description: 'Ставка изменена (или изменений нет) и на сколько изменился долг',
      content: json(TariffEdited),
    },
    400: {
      description:
        'Нет суммы, месяца или причины; месяц занят другой ставкой или раньше начала обслуживания',
      content: error,
    },
    401: unauthorized,
    403: { description: `${off}; нет права «Менять журнал тарифов»`, content: error },
    404: tariffNotFound,
    409: {
      description: 'Контрагент разовый или в архиве; ставку уже изменил другой пользователь',
      content: error,
    },
  },
});

/**
 * «Сохранить» в окне «Изменить ставку» (прототип v86 `tariffEditDlg`): начисления считаются из журнала
 * и пересчитываются сами, оплаты не меняются; правка — в журнале (ярлык «изменена») и в истории
 * контрагента.
 */
export function editTariffHandler(deps: ApiDeps): RouteHandler<typeof editTariffRoute, AppEnv> {
  return async (c) => {
    const { id, tariffId } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const saved = await inFee(deps, c, (tx) =>
      editTariff(tx, id, tariffId, input, { today: todayOf(deps), scope: scopeSqlOf(subject) }),
    );
    return c.json(saved, 200);
  };
}

export const deleteTariffRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/tariffs/{tariffId}/delete',
  tags: ['fees'],
  summary: '«Удалить ставку»: ставка, которая ещё не начала действовать, с причиной',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeeTariffParam, body: body(TariffDeleteRequest) },
  responses: {
    200: { description: 'Ставка удалена из журнала', content: json(OkResponse) },
    400: { description: 'Нет причины', content: error },
    401: unauthorized,
    403: { description: `${off}; нет права «Менять журнал тарифов»`, content: error },
    404: tariffNotFound,
    409: {
      description:
        'Ставка уже действует или единственная; контрагент разовый или в архиве; ставку изменил другой пользователь',
      content: error,
    },
  },
});

/** «Удалить ставку» (прототип v86 `te-del`): удаление — в истории контрагента. */
export function deleteTariffHandler(deps: ApiDeps): RouteHandler<typeof deleteTariffRoute, AppEnv> {
  return async (c) => {
    const { id, tariffId } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    await inFee(deps, c, (tx) =>
      deleteTariff(tx, id, tariffId, input, { today: todayOf(deps), scope: scopeSqlOf(subject) }),
    );
    return c.json({ ok: true as const }, 200);
  };
}

export const feePaymentFormRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/fee-payment-form',
  tags: ['fees'],
  summary: 'Окно «Принять оплату за обслуживание»',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeeContractorParam },
  responses: {
    200: {
      description: 'Неоплаченные месяцы, сумма и распределение по умолчанию, куда поступили деньги',
      content: json(FeePaymentForm),
    },
    401: unauthorized,
    403: { description: `${off}; нет права «Менять журнал тарифов»`, content: error },
    404: notFound,
    409: {
      description: 'У контрагента нет начислений (разовый), или он в архиве без долга',
      content: error,
    },
  },
});

/** Окно «Принять оплату за обслуживание» (прототип `feePayDlg`): сумма по умолчанию — долг. */
export function feePaymentFormHandler(
  deps: ApiDeps,
): RouteHandler<typeof feePaymentFormRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const out = await inFee(deps, c, async (tx) => {
      const found = await feePaymentFormOf(tx, id, {
        today: todayOf(deps),
        scope: scopeSqlOf(subject),
      });
      if (!found) return null;
      if (!canAcceptFeePayment(found.subject.archived, found.fees))
        feeFail(409, 'fee_not_accepted');
      return { ...found, to: await feeToOptions(tx, t) };
    });
    if (!out) contractorNotFound();
    const { subject: cp, fees, form, to } = out;
    const body: FeePaymentForm = {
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
      to,
    };
    return c.json(body, 200);
  };
}

export const createFeePaymentRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/fee-payments',
  tags: ['fees'],
  summary: '«Принять оплату» за обслуживание',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeeContractorParam, body: body(FeePaymentRequest) },
  responses: {
    201: {
      description:
        'Оплата принята: начисления получили «Оплачено» или «Оплачено частично»; к оплате загружаются файлы',
      content: json(FeePaymentSaved),
    },
    400: {
      description:
        'Неверные данные: сумма, дата позже сегодня, месяц не из неоплаченных, строка больше долга, распределено больше суммы, куда поступили деньги',
      content: error,
    },
    401: unauthorized,
    403: {
      description: `${off}; нет права «Менять журнал тарифов»; файлы к оплате загружать нельзя`,
      content: error,
    },
    404: notFound,
    409: {
      description: 'У контрагента нет начислений (разовый), или он в архиве без долга',
      content: error,
    },
  },
});

/**
 * «Принять оплату» (прототип `feePayDlg`): сумма распределяется по неоплаченным месяцам, излишек —
 * аванс; деньги — только организации. Файлы окно загружает к оплате после ответа.
 */
export function createFeePaymentHandler(
  deps: ApiDeps,
): RouteHandler<typeof createFeePaymentRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const saved = await inFee(deps, c, (tx, settings) => {
      // Файлы к оплате окно загрузит после сохранения — значит, загружать их должно быть можно.
      if (
        (input.files ?? 0) > 0 &&
        !(settings.features.files && hasPermission(subject, 'filesUpload'))
      )
        apiFail(403, 'forbidden', 'Нет права на это действие');
      return createFeePayment(
        tx,
        id,
        {
          amount: input.amount,
          date: input.date,
          to: input.to,
          allocation: input.allocation ?? [],
          note: input.note ?? '',
          requestKey: input.requestKey ?? null,
        },
        { today: todayOf(deps), scope: scopeSqlOf(subject), t },
      );
    });
    return c.json(saved, 201);
  };
}

export const feeRefundFormRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/fee-refund-form',
  tags: ['fees'],
  summary: 'Окно «Вернуть аванс» за обслуживание',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeeContractorParam },
  responses: {
    200: {
      description: 'Аванс, счета и счёт последней оплаты контрагента',
      content: json(FeeRefundForm),
    },
    401: unauthorized,
    403: { description: `${off}; нет права «Менять журнал тарифов»`, content: error },
    404: notFound,
    409: { description: 'Аванса нет', content: error },
  },
});

/** Окно «Вернуть аванс» (версия 223, П8; прототип fee-refund.js `feeBackDlg`): и у контрагента в архиве. */
export function feeRefundFormHandler(
  deps: ApiDeps,
): RouteHandler<typeof feeRefundFormRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const today = todayOf(deps);
    const form = await inFee(deps, c, (tx) =>
      feeRefundForm(tx, id, { today, scope: scopeSqlOf(subject), t }),
    );
    if (!form) contractorNotFound();
    if (form.advance <= 0) feeFail(409, 'fee_refund_none');
    c.header('Cache-Control', 'no-store');
    const body: FeeRefundForm = {
      contractor: { id: form.subject.id, name: form.subject.name },
      advance: form.advance,
      // Остаток счёта — деньги всех контрагентов: его называет только отказ «не хватает денег», как в прототипе.
      from: form.accounts.map((a) => ({ key: a.key, label: a.label })),
      current: form.current,
      today,
    };
    return c.json(body, 200);
  };
}

export const createFeeRefundRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/fee-refunds',
  tags: ['fees'],
  summary: '«Вернуть аванс» за обслуживание',
  middleware: [requirePermission('fee'), requirePermission('tariff')] as const,
  request: { params: FeeContractorParam, body: body(FeeRefundRequest) },
  responses: {
    201: {
      description: 'Возврат записан: аванс меньше; к записи загружаются файлы',
      content: json(FeePaymentSaved),
    },
    400: {
      description:
        'Сумма не больше нуля или больше аванса; дата позже сегодня или в закрытом месяце; на счёте не хватает денег; нет причины',
      content: error,
    },
    401: unauthorized,
    403: {
      description: `${off}; нет права «Менять журнал тарифов»; файлы загружать нельзя`,
      content: error,
    },
    404: notFound,
    409: { description: 'Аванса нет', content: error },
  },
});

export function createFeeRefundHandler(
  deps: ApiDeps,
): RouteHandler<typeof createFeeRefundRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const subject = subjectOf(c);
    const t = await translateOf(deps);
    const saved = await inFee(deps, c, (tx, settings) => {
      if (input.files > 0 && !(settings.features.files && hasPermission(subject, 'filesUpload')))
        apiFail(403, 'forbidden', 'Нет права на это действие');
      return createFeeRefund(
        tx,
        id,
        {
          amount: input.amount,
          date: input.date,
          from: input.from,
          reason: input.reason,
          requestKey: input.requestKey ?? null,
        },
        { today: todayOf(deps), scope: scopeSqlOf(subject), t },
      );
    });
    return c.json(saved, 201);
  };
}

export const feeReminderRoute = createRoute({
  method: 'get',
  path: '/contractors/{id}/fee-reminder',
  tags: ['fees'],
  summary: 'Окно «Напомнить в WhatsApp» о долге за обслуживание',
  middleware: [requirePermission('fee')] as const,
  request: { params: FeeContractorParam },
  responses: {
    200: {
      description: 'Номер, текст по шаблону и основной счёт организации для обслуживания',
      content: json(FeeReminder),
    },
    401: unauthorized,
    403: { description: off, content: error },
    404: notFound,
    409: { description: 'Долга за обслуживание нет', content: error },
  },
});

/**
 * Сообщение о долге (прототип `waDlg({cp, fee:true})`): шаблон waFee справочника платформы, месяцы
 * долга, сумма, «оплатить до» и основной счёт для обслуживания.
 */
export function feeReminderHandler(deps: ApiDeps): RouteHandler<typeof feeReminderRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const t = await translateOf(deps);
    const out = await inFee(deps, c, async (tx) => {
      const found = await feeSubject(tx, id, scopeSqlOf(subject));
      if (!found) return null;
      const fees = contractorFees(found.subject, found.payments, today);
      if (feeToRemind(found.subject.archived, fees) <= 0) feeFail(409, 'fee_no_debt');
      const [templates, requisite, codes] = await Promise.all([
        messageTemplates(tx),
        mainFeeRequisite(tx, t),
        phoneCodes(tx),
      ]);
      return { cp: found.subject, fees, template: templates.waFee, requisite, codes };
    });
    if (!out) contractorNotFound();
    const { cp, fees, requisite } = out;
    const r = feeReminder(fees, cp.feeDay, today, cp.archived);
    const body: FeeReminder = {
      contractor: { id: cp.id, name: cp.name },
      phone: cp.phone || null,
      phoneText: cp.phone ? formatPhone(cp.phone, out.codes) : '',
      text: feeWhatsAppText(
        out.template ?? FEE_WHATSAPP_TEMPLATE,
        {
          contractor: cp.name,
          months: r.months,
          amount: r.amount,
          payBy: r.payBy,
          requisite: requisite?.text ?? null,
        },
        (req) => t('fee.wa.requisites', { req }),
      ),
      requisite: requisite && {
        bank: requisite.bank,
        number: requisite.number,
        phone: requisite.phone,
        holder: requisite.holder,
      },
    };
    return c.json(body, 200);
  };
}

export const feeReminderSentRoute = createRoute({
  method: 'post',
  path: '/contractors/{id}/fee-reminder',
  tags: ['fees'],
  summary: '«Открыть WhatsApp» с напоминанием о долге: запись в историю',
  middleware: [requirePermission('fee')] as const,
  request: { params: FeeContractorParam },
  responses: {
    200: { description: 'Записано в историю контрагента', content: json(OkResponse) },
    401: unauthorized,
    403: { description: off, content: error },
    404: notFound,
    409: {
      description: 'Долга за обслуживание нет или у контрагента нет телефона',
      content: error,
    },
  },
});

/** Нажатие «Открыть WhatsApp» (прототип: «Напоминание в WhatsApp о долге за обслуживание»). */
export function feeReminderSentHandler(
  deps: ApiDeps,
): RouteHandler<typeof feeReminderSentRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const today = todayOf(deps);
    const found = await inFee(deps, c, async (tx) => {
      const found = await feeSubject(tx, id, scopeSqlOf(subject));
      if (!found) return false;
      const fees = contractorFees(found.subject, found.payments, today);
      if (feeToRemind(found.subject.archived, fees) <= 0) feeFail(409, 'fee_no_debt');
      if (!found.subject.phone) feeFail(409, 'fee_no_phone');
      await logFeeReminder(tx, id);
      return true;
    });
    if (!found) contractorNotFound();
    return c.json({ ok: true as const }, 200);
  };
}
